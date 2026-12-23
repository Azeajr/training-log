import { createEffect, createSignal, createStore, flush, snapshot } from 'solid-js'
import type { PtDistanceUnit } from '../types/domain'

/**
 * One set of one exercise within a run: whether it is done, and how it differed
 * from the prescription.
 *
 * Absent and null mean different things, and the difference is load-bearing.
 * **Absent** is "not overridden" — the set is as prescribed, and resolves
 * against the exercise at save time. **Null** is an explicit "none", which is
 * how a step-up done at floor level records that it had no box even though the
 * routine prescribes one. JSON omits undefined keys, so this survives a
 * round-trip through localStorage without any extra encoding.
 */
export interface PtRunSet {
  done: boolean
  reps?: number | null
  seconds?: number | null
  distance?: number | null
  distanceUnit?: PtDistanceUnit | null
  weight?: number | null
  band?: string | null
  equipmentHeight?: number | null
  equipmentHeightUnit?: 'in' | 'cm' | null
}

/**
 * The in-progress PT session, with a draft per included routine.
 *
 * Deliberately shaped unlike `workout-store`: there is no `activeSession`,
 * because a PT run has no database row until it is finished. Logging a set
 * moves a value in `sets` and nothing else, so DISCARD is a `clearPtRun()` with
 * no row to delete and no status to reconcile — the whole store-vs-DB drift
 * class in COMMON_MISTAKES #5 has nothing to act on here.
 *
 * It still persists to localStorage, for the ordinary reason: a rehab session
 * is done on the floor with the phone locking between exercises, and a reload
 * must not lose what was already recorded.
 */
interface PtRunState {
  routineId: number | null
  /** Epoch ms the run began; becomes the session's date on commit. */
  startedAt: number | null
  /**
   * Sets per exercise, keyed by ptExercise id (a string — JSON has no numeric
   * keys). Position is the set number, so index 0 is set 1. The list is the
   * authority on how many sets a run has: it starts as long as the prescription
   * but the user can add to and delete from it.
   */
  sets: Record<string, PtRunSet[]>
  /** Per-exercise note, keyed by ptExercise id (as a string — JSON has no numeric keys). */
  exerciseNotes: Record<string, string>
  notes: string
  /**
   * ptExercise ids whose set list came from a v1 draft and may still be short.
   *
   * A v1 draft recorded only the ticks, so `migrateV1` can rebuild a list no
   * further than the highest one — those lists genuinely need the prescription
   * filled in behind them. A v2 list is what the user left, deletions included.
   * The two look identical, so the format that produced them says which is which
   * and this carries that answer forward until the run screen acts on it.
   */
  pendingSeed: string[]
}

const STORAGE_KEY = 'pt-run'
// 2: `done: string[]` of "exerciseId:setNumber" became `sets`, which carries
// what was actually done per set. `migrateV1` converts rather than discarding —
// a rehab session is done on the floor and an app update mid-run must not cost
// the user their ticks.
const STORAGE_VERSION = 2

const PERSISTED_KEYS = [
  'routineId',
  'startedAt',
  'sets',
  'exerciseNotes',
  'notes',
  'pendingSeed',
] as const satisfies readonly (keyof PtRunState)[]

const isPlainObject = (v: unknown): boolean =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// Per-key shape checks, for the same reason workout-store has them: a
// wrong-typed value under an allowlisted key must be dropped rather than
// grafted onto the reactive store, where the next render would crash on it.
const isNumOrNull = (v: unknown): boolean => v == null || typeof v === 'number'
const isStrOrNull = (v: unknown): boolean => v == null || typeof v === 'string'

// Deep, not shallow: a set list reaches the reactive store as objects the run
// screen reads field by field, so a malformed member has to be rejected here
// rather than crash the next render.
const isPtRunSet = (v: unknown): boolean => {
  if (!isPlainObject(v)) return false
  const s = v as Record<string, unknown>
  return typeof s.done === 'boolean'
    && isNumOrNull(s.reps) && isNumOrNull(s.seconds) && isNumOrNull(s.distance)
    && isStrOrNull(s.distanceUnit) && isNumOrNull(s.weight) && isStrOrNull(s.band)
    && isNumOrNull(s.equipmentHeight) && isStrOrNull(s.equipmentHeightUnit)
}

const PERSISTED_VALIDATORS: Record<(typeof PERSISTED_KEYS)[number], (v: unknown) => boolean> = {
  routineId: v => v === null || Number.isInteger(v),
  startedAt: v => v === null || typeof v === 'number',
  sets: v => isPlainObject(v)
    && Object.values(v as object).every(list => Array.isArray(list) && list.every(isPtRunSet)),
  exerciseNotes: v => isPlainObject(v) && Object.values(v as object).every(x => typeof x === 'string'),
  notes: v => typeof v === 'string',
  pendingSeed: v => Array.isArray(v) && v.every(id => typeof id === 'string'),
}

function validateState(state: unknown): Partial<PtRunState> {
  if (!isPlainObject(state)) return {}
  const src = state as Record<string, unknown>
  const out: Partial<PtRunState> = {}
  for (const k of PERSISTED_KEYS) {
    if (Object.hasOwn(src, k) && PERSISTED_VALIDATORS[k](src[k])) {
      (out as Record<string, unknown>)[k] = src[k]
    }
  }
  return out
}

/**
 * v1 → v2: `done: string[]` of `${ptExerciseId}:${setNumber}` becomes `sets`.
 *
 * A v1 draft recorded only the ticked sets, so the lists rebuilt here reach as
 * far as the highest tick and no further. That is not the run's real length —
 * the run screen extends each list to the exercise's prescription on load, and
 * a set it cannot account for stays untouched.
 */
function migrateV1(state: unknown): unknown {
  if (!isPlainObject(state)) return state
  const { done, ...rest } = state as Record<string, unknown>
  const sets: Record<string, PtRunSet[]> = {}
  for (const entry of Array.isArray(done) ? done : []) {
    if (typeof entry !== 'string') continue
    const [idPart, numberPart] = entry.split(':')
    const setNumber = Number(numberPart)
    if (!Number.isInteger(Number(idPart)) || !Number.isInteger(setNumber) || setNumber < 1) continue
    const list = (sets[idPart] ??= [])
    while (list.length < setNumber) list.push(emptySet())
    list[setNumber - 1] = { ...emptySet(), done: true }
  }
  // Every list this rebuilt is a v1 remnant, and says so. Without it the next
  // save writes them back as v2 and the provenance is gone for good.
  return { ...rest, sets, pendingSeed: Object.keys(sets) }
}

function loadFromStorage(): { current: Partial<PtRunState>; paused: Record<string, PtRunState> } {
  const empty = { current: {}, paused: {} }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw) as { v?: number; state?: unknown; paused?: unknown }
    if (parsed.v !== STORAGE_VERSION && parsed.v !== 1) return empty
    const migrate = (s: unknown): unknown => parsed.v === 1 ? migrateV1(s) : s
    const current = validateState(migrate(parsed.state))
    const paused: Record<string, PtRunState> = {}
    if (isPlainObject(parsed.paused)) {
      for (const [id, value] of Object.entries(parsed.paused as object)) {
        const run = validateState(migrate(value))
        if (run.routineId != null && String(run.routineId) === id && run.routineId !== current.routineId) {
          paused[id] = { ...emptyState(), ...run }
        }
      }
    }
    return { current, paused }
  } catch {
    return empty
  }
}

/**
 * A set as prescribed and not yet done. Factory — store edits mutate these in place.
 *
 * Carries no override keys at all, which is what "as prescribed" means here.
 */
export const emptySet = (): PtRunSet => ({ done: false })

// Factory, not a shared constant: `sets` is mutated in place.
const emptyState = (): PtRunState => ({
  routineId: null,
  startedAt: null,
  sets: {},
  exerciseNotes: {},
  notes: '',
  // Empty, not absent: a v2 draft that predates this field reads back as
  // "authoritative, nothing pending", which is exactly what it is.
  pendingSeed: [],
})

const restored = loadFromStorage()
// Keep the original `state` entry readable so existing single-routine drafts
// restore unchanged. Additional routines persist alongside it.
const [pausedRuns, setPausedRuns] = createStore<Record<string, PtRunState>>(restored.paused)
const [ptRun, setPtRun] = createStore<PtRunState>({
  ...emptyState(),
  ...restored.current,
})
export { ptRun }

// Every exported edit below ends in `flush()`. Solid 2 holds a write back until
// the next microtask, and callers read the run straight after changing it:
// starting three routines in a row parks each one as the next begins.

/** Progress for any routine, including ones the user has navigated away from. */
export function getPtRun(routineId: number): PtRunState | undefined {
  return ptRun.routineId === routineId ? ptRun : pausedRuns[String(routineId)]
}

export function ptSessionRoutineIds(): number[] {
  return [...(ptRun.routineId === null ? [] : [ptRun.routineId]), ...Object.keys(pausedRuns).map(Number)]
}

export function startPtSession(routineIds: number[]): void {
  routineIds.forEach(startPtRun)
}

// Non-null means the run is no longer being mirrored to localStorage, and says
// why. Same contract as workout-store's: a write failure inside a reactive
// effect has no catch above it, and silence would mean a reload quietly loses
// every tick the user has made.
const [ptPersistenceError, setPtPersistenceError] = createSignal<string | null>(null)
export { ptPersistenceError }

/** Must be called inside a reactive root (see main.tsx). */
export function setupPtRunPersistence() {
  createEffect(serializeRuns, (runs) => {
    try {
      localStorage.setItem(STORAGE_KEY, runs)
      setPtPersistenceError(null)
    } catch (err) {
      setPtPersistenceError(err instanceof Error ? err.message : 'unknown error')
    }
  })
}

const serializeRuns = (): string => JSON.stringify({
  v: STORAGE_VERSION,
  paused: pausedRuns,
  state: {
    routineId: ptRun.routineId,
    startedAt: ptRun.startedAt,
    sets: ptRun.sets,
    exerciseNotes: ptRun.exerciseNotes,
    notes: ptRun.notes,
    // This serializer lists its keys rather than iterating PERSISTED_KEYS,
    // so a new one has to be added here too. Leaving it out would lose v1
    // provenance on the first ordinary save, before the run screen seeds.
    pendingSeed: ptRun.pendingSeed,
  },
})

/** Test helper — clears the degraded-persistence state. */
export function resetPtPersistenceError(): void {
  setPtPersistenceError(null)
  flush()
}

// Field by field, so every key of the outgoing run is overwritten and nothing of
// its set lists is merged into the incoming ones.
function replaceRun(next: PtRunState): void {
  setPtRun(run => { Object.assign(run, next) })
}

export function startPtRun(routineId: number): void {
  if (ptRun.routineId === routineId) return
  const resumed = pausedRuns[String(routineId)]
  const next = resumed ? structuredClone(snapshot(resumed)) : { ...emptyState(), routineId, startedAt: Date.now() }
  const parked = ptRun.routineId === null ? null : structuredClone(snapshot(ptRun))
  setPausedRuns(runs => {
    if (parked) runs[String(parked.routineId)] = parked
    delete runs[String(routineId)]
  })
  replaceRun(next)
  flush()
}

export function clearPtRun(routineId: number | null = ptRun.routineId): void {
  if (routineId !== null) setPausedRuns(runs => { delete runs[String(routineId)] })
  if (ptRun.routineId === routineId) replaceRun(emptyState())
  flush()
}

/** Drop every run in progress: on an import, which replaces the routines they belong to. */
export function clearAllPtRuns(): void {
  setPausedRuns(() => ({}))
  replaceRun(emptyState())
  flush()
}

/** Applies `update` to whichever run owns `routineId` — the live one or a parked one. */
function editRun(routineId: number | null, update: (state: PtRunState) => void): void {
  if (routineId === ptRun.routineId) setPtRun(run => { update(run) })
  else if (routineId !== null && getPtRun(routineId)) setPausedRuns(runs => { update(runs[String(routineId)]) })
}

function mutateRun(routineId: number | null, update: (state: PtRunState) => void): void {
  editRun(routineId, update)
  flush()
}

/** The sets of one exercise, in set-number order. Empty until the run seeds them. */
export function ptSetsFor(ptExerciseId: number, routineId = ptRun.routineId): PtRunSet[] {
  return (routineId === null ? ptRun : getPtRun(routineId))?.sets[String(ptExerciseId)] ?? []
}

/**
 * Seed an exercise's set list to its prescribed length.
 *
 * Called on load, for every exercise. It used to grow any list that was short,
 * which meant deleting the third of three sets and reloading brought it back —
 * and changed the completion count under the user. A list already in the run is
 * the run's own answer, an empty one included: a deletion is a decision.
 *
 * Two cases still seed. An exercise ABSENT from `sets` is entering the run for
 * the first time. And a list carrying `pendingSeed` came from a v1 draft, which
 * recorded only ticks and so reaches no further than the highest one — that is
 * the case the one-way growth was written for. It is expanded once and the
 * marker cleared, after which it is as authoritative as any other.
 */
export function ensurePtSets(ptExerciseId: number, count: number, routineId = ptRun.routineId): void {
  seedPtSets([{ id: ptExerciseId, sets: count, routineId }])
}

/** `ensurePtSets` for a whole session, settled once rather than per exercise. */
export function seedPtSets(exercises: { id?: number; sets: number; routineId: number | null }[]): void {
  for (const ex of exercises) seedOne(ex.id!, ex.sets, ex.routineId)
  flush()
}

function seedOne(ptExerciseId: number, count: number, routineId: number | null): void {
  const key = String(ptExerciseId)
  const run = routineId === null ? ptRun : getPtRun(routineId)
  if (run?.sets[key] != null && !run.pendingSeed.includes(key)) return

  editRun(routineId, state => {
    const list = (state.sets[key] ??= [])
    while (list.length < count) list.push(emptySet())
    state.pendingSeed = state.pendingSeed.filter(id => id !== key)
  })
}

export function isPtSetDone(ptExerciseId: number, setNumber: number, routineId = ptRun.routineId): boolean {
  return ptSetsFor(ptExerciseId, routineId)[setNumber - 1]?.done ?? false
}

export function togglePtSet(ptExerciseId: number, setNumber: number, routineId = ptRun.routineId): void {
  mutateRun(routineId, state => {
    const list = (state.sets[String(ptExerciseId)] ??= [])
    while (list.length < setNumber) list.push(emptySet())
    list[setNumber - 1].done = !list[setNumber - 1].done
  })
}

/**
 * Equipment, as opposed to effort.
 *
 * Swapping to a lighter band or a taller box is a change to the rest of the
 * session, not to one set — you do not re-rig between every rep. Reps, hold time
 * and distance are what you managed on that set alone and never carry.
 */
const CARRIED_FIELDS = ['weight', 'band', 'equipmentHeight', 'equipmentHeightUnit', 'distanceUnit'] as const

const carriedOnly = (patch: Partial<PtRunSet>): Partial<PtRunSet> => {
  const out: Partial<PtRunSet> = {}
  for (const field of CARRIED_FIELDS) {
    if (field in patch) (out as Record<string, unknown>)[field] = patch[field]
  }
  return out
}

/**
 * Record what a set was, carrying an equipment change forward.
 *
 * The patch writes through to later sets that are not yet done, and stops at the
 * first one that is: a set already recorded is a fact about what happened, not a
 * default waiting to be overwritten. Sets can be completed in any order, so this
 * is defined on done-ness rather than on position.
 */
export function setPtSetFields(
  ptExerciseId: number,
  setNumber: number,
  patch: Partial<PtRunSet>,
  routineId = ptRun.routineId,
): void {
  mutateRun(routineId, state => {
    state.sets[String(ptExerciseId)] = applyPtSetPatch(state.sets[String(ptExerciseId)] ?? [], setNumber, patch)
  })
}

/** Append a set, inheriting the equipment the last one was done with. */
export function addPtSet(ptExerciseId: number, routineId = ptRun.routineId): void {
  mutateRun(routineId, state => {
    state.sets[String(ptExerciseId)] = withPtSetAdded(state.sets[String(ptExerciseId)] ?? [])
  })
}

/** Drop a set. The ones after it move up, so set numbers stay contiguous. */
export function removePtSet(ptExerciseId: number, setNumber: number, routineId = ptRun.routineId): void {
  mutateRun(routineId, state => {
    state.sets[String(ptExerciseId)] = withPtSetRemoved(state.sets[String(ptExerciseId)] ?? [], setNumber)
  })
}

/*
 * The three edits above, as pure functions over a set list.
 *
 * A recorded run is edited from the PT screen against local state rather than
 * this store, and it has to behave identically — carry-forward especially. The
 * rule lives here once and both callers apply it.
 */

/*
 * Generic over the set shape, because the historical editor's draft is a
 * `PtRunSet` plus the kinds the set was recorded under, and those have to
 * survive a patch, an insert and — above all — a removal, which renumbers every
 * set after it. Recovering them afterwards by set number would hand a survivor
 * the removed set's context.
 *
 * A freshly made set is cast to T: it carries only `done` and whatever
 * `carriedOnly` gives it, which is a complete T for every draft shape here
 * because everything a draft adds is optional. The caller materializes the rest.
 */

export function applyPtSetPatch<T extends PtRunSet>(sets: T[], setNumber: number, patch: Partial<T>): T[] {
  const next = sets.map(set => ({ ...set }))
  while (next.length < setNumber) next.push(emptySet() as T)
  Object.assign(next[setNumber - 1], patch)

  const carried = carriedOnly(patch)
  if (Object.keys(carried).length > 0) {
    for (let i = setNumber; i < next.length && !next[i].done; i++) Object.assign(next[i], carried)
  }
  return next
}

export const withPtSetAdded = <T extends PtRunSet>(sets: T[]): T[] =>
  [...sets.map(set => ({ ...set })), { ...carriedOnly(sets[sets.length - 1] ?? {}), done: false } as T]

export const withPtSetRemoved = <T extends PtRunSet>(sets: T[], setNumber: number): T[] =>
  setNumber < 1 || setNumber > sets.length
    ? sets
    : sets.filter((_, i) => i !== setNumber - 1).map(set => ({ ...set }))

export function setPtExerciseNote(ptExerciseId: number, note: string, routineId = ptRun.routineId): void {
  mutateRun(routineId, state => { state.exerciseNotes[String(ptExerciseId)] = note })
}

export function getPtExerciseNote(ptExerciseId: number, routineId = ptRun.routineId): string {
  return (routineId === null ? ptRun : getPtRun(routineId))?.exerciseNotes[String(ptExerciseId)] ?? ''
}

export function setPtNotes(notes: string, routineId = ptRun.routineId): void {
  mutateRun(routineId, state => { state.notes = notes })
}

/** Per-exercise notes keyed by number, the shape `commitPtRun` takes. */
export function ptExerciseNotesForCommit(routineId = ptRun.routineId): Record<number, string> {
  const out: Record<number, string> = {}
  for (const [id, note] of Object.entries((routineId === null ? ptRun : getPtRun(routineId))?.exerciseNotes ?? {})) {
    const numeric = Number(id)
    if (Number.isInteger(numeric)) out[numeric] = note
  }
  return out
}
