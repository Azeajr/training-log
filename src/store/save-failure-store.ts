import { createSignal, flush } from 'solid-js'
import { validBandLoad } from '../lib/band-loading'
import { SET_TYPE_EDIT_ORDER } from '../lib/calc'
import type { Set as TrainingSet } from '../types/domain'

// A set that the user performed but the database refused to keep.
//
// The only signal for this used to be a `showToast(...)` that cleared itself
// after 2500ms. Mid-workout the user's attention is on the bar, not the phone,
// so a missed toast meant the set silently wasn't there — with no banner, no
// badge, and no way to find out later short of noticing the rep count looks
// short in History. That is precisely the loss a training log exists to prevent.
//
// So a failure now leaves two traces. The in-memory one drives a banner that
// stays until the user retries or dismisses it, and carries the closure that
// re-attempts the write. The localStorage one is a small serializable record
// that outlives a reload or a killed tab, so History can flag the session as
// having a known gap even after the retry closure is gone.
export interface SaveFailure {
  id: number
  sessionId: number
  /** What was lost, in the user's terms: "Main set 3 · 255lb × 8". */
  describe: string
  /** The set itself. */
  set?: LostSet
  /** The underlying error text, shown small. */
  message: string
  /** Re-attempt the write. Absent once the page has reloaded. */
  retry?: () => Promise<void>
  /**
   * Whether replaying `retry` would still mean what it meant when it was
   * recorded. A retry is bound to a session and to a set; both can be
   * superseded — the user exits into a new session, or logs the missing set by
   * hand — and replaying it then writes the old set into the wrong place (F15).
   * Read during render, so it re-evaluates as the workout moves on. Absent means
   * "always applicable".
   */
  retryApplies?: () => boolean
}

/** The numbers a set should have had. */
export type LostSet = Omit<TrainingSet, 'id' | 'sessionId'>
/** Which set of its session one is: what it is, not where it sits. */
export interface SetName { type: string; setNumber: number; liftId?: number | null }

export const isSameSet = (a: SetName, b: SetName): boolean =>
  a.type === b.type && a.setNumber === b.setNumber && (a.liftId ?? null) === (b.liftId ?? null)

/** The serializable half — what survives a reload. */
export interface SessionGap {
  sessionId: number
  describe: string
  at: number
  /** What EDIT in History puts back. Records made before it could have none. */
  set?: LostSet
}

const STORAGE_KEY = 'session-gaps'
const STORAGE_VERSION = 1
// Bounded so a database that is failing every write can't grow this without
// limit; the oldest entries fall off. The flag is "this session has gaps", not
// a full audit log, so a cap costs nothing.
const MAX_GAPS = 200

function loadGaps(): SessionGap[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { v?: number; gaps?: unknown }
    if (parsed.v !== STORAGE_VERSION || !Array.isArray(parsed.gaps)) return []
    return (parsed.gaps as unknown[]).filter((g): g is SessionGap =>
      g != null && typeof g === 'object' && !Array.isArray(g)
      && Number.isInteger((g as SessionGap).sessionId)
      && typeof (g as SessionGap).describe === 'string'
      && typeof (g as SessionGap).at === 'number',
    ).map(g => isLostSet(g.set) ? g : { sessionId: g.sessionId, describe: g.describe, at: g.at })
  } catch {
    return []
  }
}

/** It goes into the database from here, so it is checked like anything else that does. */
function isLostSet(value: unknown): value is LostSet {
  if (value == null || typeof value !== 'object') return false
  const s = value as LostSet
  return (SET_TYPE_EDIT_ORDER as readonly unknown[]).includes(s.type) && typeof s.isAmrap === 'boolean'
    && Number.isInteger(s.setNumber) && s.setNumber > 0
    && [s.weight, s.reps].every(n => Number.isFinite(n) && n >= 0)
    && (s.liftId == null || Number.isInteger(s.liftId))
    && (s.bandLoad == null || validBandLoad(s.bandLoad))
}

function persistGaps(gaps: SessionGap[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: STORAGE_VERSION, gaps }))
  } catch {
    // A full or unavailable localStorage must not take down the workout: the
    // in-memory banner is still up, which is the part the user acts on.
  }
}

const [failures, setFailures] = createSignal<SaveFailure[]>([])
const [gaps, setGaps] = createSignal<SessionGap[]>(loadGaps())

export { failures, gaps }

let nextId = 1

export function recordSaveFailure(
  f: Omit<SaveFailure, 'id'>,
): number {
  // One record a set: what is missing is what it was last given.
  if (f.set) settleSet(f.sessionId, f.set)
  const id = nextId++
  setFailures(prev => [...prev, { ...f, id }])
  keepGaps(prev => [...prev, { sessionId: f.sessionId, describe: f.describe, at: Date.now(), ...(f.set && { set: f.set }) }].slice(-MAX_GAPS))
  flush()
  return id
}

const keepGaps = (change: (gaps: SessionGap[]) => SessionGap[]) => setGaps(prev => {
  const next = change(prev)
  if (next !== prev) persistGaps(next)
  return next
})

/**
 * A set is in the database the way it was last wanted: saved after all, changed, or taken back.
 * What failed for it before is not missing any more.
 */
export function settleSet(sessionId: number, set: SetName): void {
  const isOpen = (x: { sessionId: number; set?: LostSet }) => x.sessionId !== sessionId || !x.set || !isSameSet(x.set, set)
  if (failures().every(isOpen) && gaps().every(isOpen)) return
  setFailures(prev => prev.filter(isOpen))
  keepGaps(prev => prev.filter(isOpen))
  flush()
}

/** Let one record go, as nothing that has to be put right. */
export function dropGap(gap: SessionGap): void {
  keepGaps(prev => prev.filter(g => g !== gap))
  flush()
}

/** Drop one banner entry and the gap record it created. */
export function clearSaveFailure(id: number): void {
  const f = failures().find(x => x.id === id)
  setFailures(prev => prev.filter(x => x.id !== id))
  if (!f) return
  // Match on the same (sessionId, describe) pair the record was written with,
  // removing one occurrence — two identical failed sets should clear one each.
  keepGaps(prev => {
    const i = prev.findIndex(g => g.sessionId === f.sessionId && g.describe === f.describe)
    return i === -1 ? prev : [...prev.slice(0, i), ...prev.slice(i + 1)]
  })
  flush()
}

/**
 * The banner entries belonging to one session.
 *
 * The banner is a workout control — its RETRY writes a set — so it may only ever
 * show failures from the session on screen. It used to show every outstanding
 * failure regardless of origin, which put a live RETRY button for a previous
 * session's set on top of the current one (F15). The *gap* records are not
 * filtered: they outlive the session on purpose, so History can flag it.
 */
export const failuresForSession = (sessionId: number | undefined): SaveFailure[] =>
  sessionId == null ? [] : failures().filter(f => f.sessionId === sessionId)

/** Everything still unresolved for one session. */
export const gapsForSession = (sessionId: number): SessionGap[] =>
  gaps().filter(g => g.sessionId === sessionId)

/** Drops both halves, all of them: they are about rows of a database that is being replaced. */
export function resetSaveFailures(): void {
  setFailures([])
  keepGaps(() => [])
  flush()
}
