import { createEffect, createSignal, createStore, flush } from 'solid-js'
import type { Session, Set, AccessorySet } from '../types/domain'
import type { AssistanceSlot } from '../lib/assistance'
import { ACCESSORY_SETS } from '../lib/calc'
import type { AddedSet } from '../lib/workout-compose'

export type RestType = 'normal' | 'fail'

export interface ActiveAccessory {
  exerciseId: number
  exerciseName: string
  tm: number
  calculatedWeight: number
  loggedSets: Partial<AccessorySet>[]
  // Which assistance slot this fills. Absent (legacy/extra) accessories append
  // freely; the three fixed slots hold one exercise each.
  slot?: AssistanceSlot
  /** A set was added beyond the plan and is still to be logged. */
  adding?: boolean
  // Free-text note for this exercise within this session. Optional rather than
  // defaulted to '' so accessories rehydrated from a pre-feature localStorage
  // snapshot (see PERSISTED_VALIDATORS) don't need a shape migration.
  notes?: string
}

/** What it takes to tell one logged set from another, wherever it is kept. */
type LoggedSet = Partial<Pick<Set, 'type' | 'liftId'> & Pick<AccessorySet, 'exerciseId' | 'setNumber'>>
const nameOf = ({ type, liftId, exerciseId, setNumber }: LoggedSet) => [type, liftId ?? exerciseId, setNumber].join(' ')

interface Rest {
  startedAt: number
  type: RestType
  /** The set it follows, by name. */
  of: string | null
}

interface WorkoutState {
  activeSession: Session | null
  loggedSets: Set[]
  // Cross-lift supplemental sets live apart from loggedSets so they can be
  // logged independently (any block, any time) without disturbing the linear
  // currentSetIndex/loggedSets positional model the own-lift sets rely on.
  loggedCrossSets: Set[]
  currentSetIndex: number
  isResting: boolean
  restStartedAt: number | null
  restType: RestType
  restOf: Rest['of']
  /**
   * The rests before this one, up to the last SKIP. Taking a set back takes its rest with it,
   * and the one before runs on: LOG is easily tapped by accident in the middle of a rest.
   */
  earlierRests: Rest[]
  activeAccessories: ActiveAccessory[]
  notes: string
  /**
   * Planned set indices the user skipped rather than performed. Warmups only.
   *
   * The cursor used to stand in for "what happened": a set before it was
   * completed, a set after it was not. Moving it past a warmup nobody did
   * therefore recorded a set nobody did — into the section counts, the session
   * bar and the early-finish prompt. Skipping is its own fact, so it says so.
   */
  skippedSets: number[]
  /**
   * Sets added to the plan and still to be logged, at most one of each kind.
   *
   * They used to be only in the list on screen, which is rebuilt from the logged sets.
   * A cross-lift set, a warmup taken back or a look at another screen dropped them, and
   * LOG went on to the set after.
   */
  addedSets: AddedSet[]
}

const STORAGE_KEY = 'workout-store'
const STORAGE_VERSION = 1

// Allowlist of keys persisted to localStorage. Anything else is discarded on
// rehydrate — defense in depth so a corrupted/tampered entry can't graft
// extra fields onto the reactive store.
const PERSISTED_KEYS = [
  'activeSession',
  'loggedSets',
  'loggedCrossSets',
  'currentSetIndex',
  'isResting',
  'restStartedAt',
  'restType',
  'restOf',
  'earlierRests',
  'activeAccessories',
  'notes',
  'skippedSets',
  'addedSets',
] as const satisfies readonly (keyof WorkoutState)[]

const isPlainObject = (v: unknown): boolean =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// Per-key shape checks for rehydrate. A wrong-typed value under an allowlisted
// key must be dropped, not grafted — a string where loggedSets belongs crashes
// every `.filter()`/`.map()` consumer on the next render.
const PERSISTED_VALIDATORS: Record<(typeof PERSISTED_KEYS)[number], (v: unknown) => boolean> = {
  activeSession: v => v === null || isPlainObject(v),
  loggedSets: Array.isArray,
  loggedCrossSets: Array.isArray,
  currentSetIndex: v => Number.isInteger(v) && (v as number) >= 0,
  isResting: v => typeof v === 'boolean',
  restStartedAt: v => v === null || typeof v === 'number',
  // Dropping a persisted pre-checkpoint `transition` value falls back to
  // `normal`, so an in-progress successful rest resumes with both bells.
  restType: v => v === 'normal' || v === 'fail',
  restOf: v => v === null || typeof v === 'string',
  earlierRests: v => Array.isArray(v) && v.every(rest => isPlainObject(rest) && typeof (rest as Rest).startedAt === 'number'),
  activeAccessories: Array.isArray,
  notes: v => typeof v === 'string',
  skippedSets: v => Array.isArray(v) && v.every(i => Number.isInteger(i) && (i as number) >= 0),
  addedSets: v => Array.isArray(v) && v.every(kind => kind === 'joker' || kind === 'supplemental'),
}

function loadFromStorage(): Partial<WorkoutState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as { v?: number; state?: unknown }
    if (parsed.v !== STORAGE_VERSION) return {}
    const state = parsed.state
    if (state == null || typeof state !== 'object' || Array.isArray(state)) return {}
    const src = state as Record<string, unknown>
    const out: Partial<WorkoutState> = {}
    for (const k of PERSISTED_KEYS) {
      if (k in src && PERSISTED_VALIDATORS[k](src[k])) (out as Record<string, unknown>)[k] = src[k]
    }
    return out
  } catch {
    return {}
  }
}

// Factories, not shared constants: the mutators below edit arrays in
// place, so each reset needs fresh array instances.
const noRest = () => ({
  isResting: false,
  restStartedAt: null,
  restType: 'normal' as const,
  restOf: null,
  earlierRests: [],
})
const emptyState = (): WorkoutState => ({
  activeSession: null,
  loggedSets: [],
  loggedCrossSets: [],
  currentSetIndex: 0,
  ...noRest(),
  activeAccessories: [],
  notes: '',
  skippedSets: [],
  addedSets: [],
})

const [workout, setWorkout] = createStore<WorkoutState>({
  ...emptyState(),
  ...loadFromStorage(),
})
export { workout }

/**
 * Edit the store and settle it before returning.
 *
 * Solid 2 holds a write back until the next microtask, so a plain setter leaves
 * `workout` reading as it did before the call. The callers are sequences — log a
 * set, take its index, advance the cursor, rebuild the plan from the result —
 * and each step reads what the one before it wrote.
 */
function mutate(edit: (state: WorkoutState) => void): void {
  setWorkout((state) => { edit(state) })
  flush()
}

// Whether the in-progress session is still being mirrored to localStorage.
// Non-null means it is not, and names why.
const [persistenceError, setPersistenceError] = createSignal<string | null>(null)
export { persistenceError }

// Must be called inside a reactive root (e.g. `render(() => { setupWorkoutPersistence(); ... })`).
// Registers a createEffect that mirrors workout state into localStorage on every change.
export function setupWorkoutPersistence() {
  createEffect(serializeSnapshot, (snapshot) => {
    // Wrapped, because a quota or write failure here throws inside a reactive
    // effect on the render path — with no catch anywhere above it. Recovery for
    // the active workout then stops silently: logged sets are safe in the
    // database, but the cursor, the accessory work and the session notes live
    // only in this store until COMPLETE, so a reload after this point loses
    // them with nothing having said so (F12).
    try {
      localStorage.setItem(STORAGE_KEY, snapshot)
      setPersistenceError(null)
    } catch (err) {
      setPersistenceError(err instanceof Error ? err.message : 'unknown error')
    }
  })
}

// The effect's tracked half: serializing reads every field, at any depth, so any
// change to the session re-runs it.
function serializeSnapshot(): string {
  return JSON.stringify({
    v: STORAGE_VERSION,
    state: {
      activeSession:     workout.activeSession,
      loggedSets:        workout.loggedSets,
      loggedCrossSets:   workout.loggedCrossSets,
      currentSetIndex:   workout.currentSetIndex,
      isResting:         workout.isResting,
      restStartedAt:     workout.restStartedAt,
      restType:          workout.restType,
      restOf:            workout.restOf,
      earlierRests:      workout.earlierRests,
      activeAccessories: workout.activeAccessories,
      notes:             workout.notes,
      // Listed here as well as in PERSISTED_KEYS. This serializer does not
      // iterate that allowlist, so a key added to it alone is validated on read
      // and never written — a skip would survive until the first reload and
      // then silently vanish. Same trap as `pendingSeed` in pt-store.
      skippedSets:       workout.skippedSets,
      addedSets:         workout.addedSets,
    },
  })
}

/** Test helper — clears the degraded-persistence state. */
export function resetPersistenceError(): void {
  setPersistenceError(null)
  flush()
}

export function startSession(session: Session) {
  mutate((s) => { Object.assign(s, emptyState(), { activeSession: session }) })
}

// Resuming is not starting. `startSession` resets to empty, which is right for a
// fresh session and wrong for a pending one that already has rows in the
// database — Workout derives every bit of its progress from these arrays, so an
// empty one made a half-finished session look untouched and the next LOG
// inserted a duplicate of a set already saved (F18).
export function resumeSession(
  session: Session,
  state: { loggedSets: Set[]; loggedCrossSets: Set[]; currentSetIndex: number; notes: string },
) {
  mutate((s) => {
    Object.assign(s, emptyState(), {
      activeSession: session,
      loggedSets: state.loggedSets,
      loggedCrossSets: state.loggedCrossSets,
      currentSetIndex: state.currentSetIndex,
      notes: state.notes,
    })
  })
}

const addTo = (s: WorkoutState, kind: AddedSet) => {
  if (!s.addedSets.includes(kind)) s.addedSets.push(kind)
}

const takeFrom = (s: WorkoutState, kind: AddedSet) => {
  s.addedSets = s.addedSets.filter(k => k !== kind)
}

/** Add a set to the plan. It waits there until it is logged or removed. */
export function addSet(kind: AddedSet) {
  mutate((s) => { addTo(s, kind) })
}

/** Take an added set off the plan again. Once it is logged, this does nothing: an undo does. */
export function removeSet(kind: AddedSet) {
  mutate((s) => { takeFrom(s, kind) })
}

/** Log a set. `added` says that it is the one that was added, so that no longer waits. */
export function logSet(set: Set, added?: AddedSet) {
  mutate((s) => {
    s.loggedSets.push(set)
    if (added) takeFrom(s, added)
  })
}

export function editSet(index: number, updates: Partial<Set>) {
  mutate((s) => { if (s.loggedSets[index]) Object.assign(s.loggedSets[index], updates) })
}

/**
 * Put the cursor on a set of the plan. The caller has the plan, so it says which:
 * counting on or back from here is only right while no set has been skipped.
 */
export function moveToSet(index: number) {
  mutate((s) => { s.currentSetIndex = index })
}

/**
 * Record that these planned sets were not performed. Idempotent. The caller never
 * passes one that is already logged: skipping is about work that did not happen.
 */
export function skipSets(indices: number[]) {
  mutate((s) => {
    for (const i of indices) if (!s.skippedSets.includes(i)) s.skippedSets.push(i)
    s.skippedSets.sort((a, b) => a - b)
  })
}

/** Take a skipped set back, and put the cursor on it. */
export function unskipSet(index: number) {
  mutate((s) => {
    s.skippedSets = s.skippedSets.filter(i => i !== index)
    s.currentSetIndex = index
  })
}

/**
 * Take back the set logged last. `added` says that it was an added one that could not be
 * saved, so it waits again. An undo leaves it out, and the set leaves the plan.
 *
 * An added joker goes with the AMRAP or the joker it builds on.
 */
export function deleteLastSet(added?: AddedSet) {
  mutate((s) => {
    const last = s.loggedSets.pop()
    if (last) endRestOf(s, last)
    if (last?.type === 'main' || last?.type === 'joker') takeFrom(s, 'joker')
    if (added) addTo(s, added)
  })
}

// Cross-lift supplemental sets are tracked separately from the linear loggedSets
// so each block can be logged out of order, like accessories. No shared cursor:
// a block's "next set" is derived from how many of its sets are already logged.
export function logCrossSet(set: Set) {
  mutate((s) => { s.loggedCrossSets.push(set) })
}

export function editCrossSet(index: number, updates: Partial<Set>) {
  mutate((s) => { if (s.loggedCrossSets[index]) Object.assign(s.loggedCrossSets[index], updates) })
}

export function deleteLastCrossSetFor(liftId: number) {
  mutate((s) => {
    for (let i = s.loggedCrossSets.length - 1; i >= 0; i--) {
      if (s.loggedCrossSets[i].liftId === liftId) {
        endRestOf(s, s.loggedCrossSets[i])
        s.loggedCrossSets.splice(i, 1)
        return
      }
    }
  })
}

/** Rest from a set that was logged. It ends with SKIP, with the next set, or when that set is taken back. */
export function startRest(type: RestType, after?: LoggedSet) {
  mutate((s) => {
    if (s.restStartedAt !== null) s.earlierRests.push({ startedAt: s.restStartedAt, type: s.restType, of: s.restOf })
    Object.assign(s, { isResting: true, restStartedAt: Date.now(), restType: type, restOf: after ? nameOf(after) : null })
  })
}

export function stopRest() {
  mutate((s) => { Object.assign(s, noRest()) })
}

const endRestOf = (s: WorkoutState, set: LoggedSet) => {
  const name = nameOf(set)
  s.earlierRests = s.earlierRests.filter(rest => rest.of !== name)
  if (s.restOf !== name) return
  const before = s.earlierRests.pop()
  Object.assign(s, before ? { restStartedAt: before.startedAt, restType: before.type, restOf: before.of } : noRest())
}

// Build an ActiveAccessory for a freshly-picked/seeded slot (no logged sets
// yet). One constructor so the picker's two entry points and the Today-screen
// seed loop stay in step with the store's shape.
export function toActiveAccessory(
  pick: { exerciseId: number; exerciseName: string; tm: number; calculatedWeight: number },
  slot: AssistanceSlot,
): ActiveAccessory {
  return { ...pick, loggedSets: [], slot }
}

/**
 * Whether an accessory records anything a swap would destroy.
 *
 * Notes count as much as sets. `completeSession` saves accessory notes
 * independently of them, because "wanted to try this, ran out of time" is real
 * work and the only record of it.
 */
export const accessoryHasWork = (a: ActiveAccessory): boolean =>
  a.loggedSets.length > 0 || !!a.notes?.trim()

/**
 * Put an exercise in a slot.
 *
 * A fixed slot (push/pull/legs_core) holds exactly one exercise, so picking
 * again displaces the occupant. It used to be filtered out of the list
 * outright, taking its logged sets and its note with it, with no warning and no
 * undo. Real work is demoted to `extra` instead; an untouched selection is
 * simply dropped.
 *
 * Every entry here is addressed elsewhere by exercise id, through `accessory()`
 * below, which finds the first match. So an exercise already present is MOVED,
 * never pushed a second time: two entries for one exercise would show twice and
 * only the first would ever take a set. That reconciliation is what makes
 * retaining anything safe, not a refinement of it.
 */
export function addAccessory(accessory: ActiveAccessory) {
  mutate((s) => {
    const prev = s.activeAccessories
    const isFixedSlot = accessory.slot != null && accessory.slot !== 'extra'

    // Re-selecting the current occupant is a no-op, not a reset. `existing` is
    // tested explicitly: a legacy accessory carries no slot, so `existing?.slot`
    // and `accessory.slot` are both undefined when there is no existing entry
    // at all, and the optional chain would call every such add a no-op.
    const existing = prev.find((a) => a.exerciseId === accessory.exerciseId)
    if (existing !== undefined && existing.slot === accessory.slot) return

    const kept = prev.flatMap((a) => {
      if (a.exerciseId === accessory.exerciseId) return []
      if (!isFixedSlot || a.slot !== accessory.slot) return [a]
      return accessoryHasWork(a) ? [{ ...a, slot: 'extra' as const }] : []
    })

    // What the entry already holds beats the picker's blank: the incoming
    // object is freshly built and carries no sets, no note and no band load.
    s.activeAccessories = [...kept, existing ? { ...existing, slot: accessory.slot } : accessory]
  })
}

const accessory = (s: WorkoutState, exerciseId: number): ActiveAccessory | undefined =>
  s.activeAccessories.find((a) => a.exerciseId === exerciseId)

export function logAccessorySet(exerciseId: number, set: Partial<AccessorySet>) {
  mutate((s) => {
    const target = accessory(s, exerciseId)
    if (!target) return
    // One of the planned sets leaves an added one waiting behind it.
    if (target.loggedSets.length >= ACCESSORY_SETS) target.adding = false
    target.loggedSets.push(set)
  })
}

/** Add a set beyond the plan, or take it away again before it is logged. */
export function setAccessoryAdding(exerciseId: number, adding: boolean) {
  mutate((s) => {
    const target = accessory(s, exerciseId)
    if (target) target.adding = adding
  })
}

export function editAccessorySet(
  exerciseId: number,
  setIndex: number,
  updates: Partial<AccessorySet>
) {
  mutate((s) => {
    const set = accessory(s, exerciseId)?.loggedSets[setIndex]
    if (set) Object.assign(set, updates)
  })
}

export function deleteLastAccessorySet(exerciseId: number) {
  mutate((s) => {
    const last = accessory(s, exerciseId)?.loggedSets.pop()
    if (last) endRestOf(s, last)
  })
}

export function removeAccessory(exerciseId: number) {
  mutate((s) => {
    for (const set of accessory(s, exerciseId)?.loggedSets ?? []) endRestOf(s, set)
    s.activeAccessories = s.activeAccessories.filter((a) => a.exerciseId !== exerciseId)
  })
}

export function setAccessoryNotes(exerciseId: number, notes: string) {
  mutate((s) => {
    const target = accessory(s, exerciseId)
    if (target) target.notes = notes
  })
}

export function clearSession() {
  mutate((s) => { Object.assign(s, emptyState()) })
}

export function setNotes(notes: string) {
  mutate((s) => { s.notes = notes })
}
