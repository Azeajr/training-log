import type { PlateConfig, SupplementalTemplate, SupplementalSetType, DeloadSupplemental, HighRepDiscount } from '../types/domain'

export const MAIN_PERCENTAGES = {
  1: [0.65, 0.75, 0.85],
  2: [0.70, 0.80, 0.90],
  3: [0.75, 0.85, 0.95],
  4: [0.40, 0.50, 0.60],
} as const

export const MAIN_REPS = {
  1: [5, 5, 5],
  2: [3, 3, 3],
  3: [5, 3, 1],
  4: [5, 5, 5],
} as const

export const FSL_SETS = 5
export const FSL_REPS = 5

export const BBB_PCT = 0.50
// Week 4 is 0.50, not null. It used to have no percentage at all, so
// `calcBbsSets(tm, 4)` returned [] — which made `deloadSupplemental: 'deload'`
// byte-identical to `'skip'` for BBS while every other template composed its
// five sets, and `getSupplementalLabel` returned null so nothing on screen
// explained the absence. The settings copy offers three modes and promises
// "run it at deload %"; a user who picked BBS and deliberately chose the
// keep-it mode silently got the drop-it one (F30).
//
// 0.50 for two reasons: it matches BBB, BBS's sibling, which has always run at
// a flat 50% on every week including the deload; and it continues this ladder's
// own trend against the week's top main set (0.85→0.60, 0.90→0.70, 0.95→0.80,
// so 0.60→0.50).
export const BBS_PERCENTAGES = { 1: 0.60, 2: 0.70, 3: 0.80, 4: 0.50 } as const

export const ACCESSORY_PERCENTAGE = 0.75
export const ACCESSORY_SETS = 3
export const ACCESSORY_REPS = 10

export const BAR_WEIGHT = 45

export const TM_PCT_OF_1RM = 0.9
export const est1RMFromTm = (tm: number): number => tm / TM_PCT_OF_1RM

export const DEFAULT_ACCESSORY_INCREMENT_LB = 5

// `cross` is in both lists. It was in neither, so cross-lift work — a real
// logged set, stored in the same table, counting toward History's PR badge,
// the records panel and the AMRAP seed — was invisible in History's expanded
// detail and unreachable in the editor. A session could be badged PR for a
// movement whose sets the screen then refused to show, and there was no way to
// correct one (F10). It sorts after the self-supplemental block in both,
// matching the order the work is actually done in.
export const SET_TYPE_DISPLAY_ORDER = ['warmup', 'main', 'joker', 'fsl', 'ssl', 'bbb', 'fsl+bbb', 'ssl+bbb', 'bbs', 'cross'] as const
export const SET_TYPE_EDIT_ORDER = ['warmup', 'main', 'fsl', 'ssl', 'bbb', 'fsl+bbb', 'ssl+bbb', 'bbs', 'cross', 'joker'] as const

export const isSupplementalType = (t: string): boolean =>
  t === 'fsl' || t === 'ssl' || t === 'bbb' || t === 'fsl+bbb' || t === 'ssl+bbb' || t === 'bbs'

// Which main set a supplemental template derives its weight from:
// FSL variants follow main set 1, SSL variants follow main set 2.
// BBB/BBS are TM-percentage based and have no main-set source.
export const supplementalSourceSetNumber = (template: SupplementalTemplate): 1 | 2 | null => {
  switch (template) {
    case 'fsl':
    case 'fsl+bbb': return 1
    case 'ssl':
    case 'ssl+bbb': return 2
    default: return null
  }
}

export function applyMainCascadeToSupplemental<T extends { type: string; weight: number }>(
  sets: T[],
  template: SupplementalTemplate,
  sourceSetWeight: number,
): T[] {
  if (supplementalSourceSetNumber(template) === null) return sets
  return sets.map(s => s.type === template ? { ...s, weight: sourceSetWeight } : s)
}

/** The sets still to do weigh what the last one that was done did, if that was of the same scheme. */
export function applySupplementalOverride<T extends { type: string; setNumber: number; weight: number }>(
  computed: T[],
  loggedSets: ReadonlyArray<{ type: string; setNumber: number; weight: number }>,
  template: SupplementalTemplate,
): T[] {
  if (template === 'none') return computed
  const logged = loggedSets.filter(s => s.type === template)
  if (logged.length === 0) return computed
  const override = logged[logged.length - 1].weight
  return computed.map(s => s.type !== template || logged.some(l => l.setNumber === s.setNumber) ? s : { ...s, weight: override })
}

export type RestPhase = 'idle' | 'nudge' | 'warning' | 'critical'
export interface RestStatus { phase: RestPhase; message: string }

// Fallback bell times, used only where no settings are in hand. Completed sets
// get both checkpoints so the lifter decides whether the set was easy enough
// for the first bell or hard enough to need the second. A missed set gets only
// the longer recovery bell.
export const REST_FIRST_BELL = 90
export const REST_SECOND_BELL = 180
export const REST_FAILED_BELL = 300

export interface RestThresholds {
  /** First checkpoint after a completed set. */
  firstBell: number
  /** Second checkpoint after the same completed set. */
  secondBell: number
  /** The only checkpoint after a missed set. */
  failedBell: number
}

export const DEFAULT_REST_THRESHOLDS: RestThresholds = {
  firstBell: REST_FIRST_BELL,
  secondBell: REST_SECOND_BELL,
  failedBell: REST_FAILED_BELL,
}

// The stored column names predate the checkpoint behavior. Keep the schema
// stable and translate them once at the edge of the timer domain.
//
// That edge is also where the ordering becomes true. Nothing enforced
// `firstBell <= secondBell` — the settings steppers clamped each field
// independently at `>= 30` — and an inverted pair broke the timer in two ways
// at once: `restStatus` tests `secondBell` first, so the first bell never
// fired and the screen read "SECOND BELL — GO IF READY" at 60s while the
// countdown still ran toward 240; and `restNotificationTargets` armed both at
// absolute times under one `tag`, so the tray showed the second bell first and
// the later first bell then *replaced* it, leaving the earlier checkpoint's
// notification as the survivor (F24).
//
// Sorted rather than clamped: the user configured two durations and got the
// fields the wrong way round, so both lengths are kept and simply put in the
// order the domain requires. Clamping would have thrown one of them away.
export function restThresholds(s: {
  restTimer1: number
  restTimer2: number
  restTimerFail: number
}): RestThresholds {
  return {
    firstBell: Math.min(s.restTimer1, s.restTimer2),
    secondBell: Math.max(s.restTimer1, s.restTimer2),
    failedBell: s.restTimerFail,
  }
}

// The countdown leads to the first actionable bell. After a completed set it
// then counts over until the second bell; a missed-set rest has only one bell.
export function restTarget(
  type: 'normal' | 'fail',
  t: RestThresholds = DEFAULT_REST_THRESHOLDS,
): number {
  return type === 'fail' ? t.failedBell : t.firstBell
}

export const REST_TYPE_LABEL: Record<'normal' | 'fail', string> = {
  normal: 'AFTER A COMPLETED SET',
  fail: 'AFTER A MISSED SET',
}

export function restStatus(
  elapsed: number,
  type: 'normal' | 'fail',
  t: RestThresholds = DEFAULT_REST_THRESHOLDS,
): RestStatus {
  if (type === 'fail') {
    if (elapsed >= t.failedBell) return { phase: 'critical', message: 'FAILED-SET REST COMPLETE' }
    return { phase: 'idle', message: '' }
  }
  if (elapsed >= t.secondBell) return { phase: 'warning', message: 'SECOND BELL — GO IF READY' }
  if (elapsed >= t.firstBell) return { phase: 'nudge', message: 'FIRST BELL — GO IF READY' }
  return { phase: 'idle', message: '' }
}

export function restTypeAfterSet(actualReps: number, targetReps: number): 'normal' | 'fail' {
  return actualReps < targetReps ? 'fail' : 'normal'
}

// Half-up to the nearest 5, but on the *intended* value rather than on the
// float that a percentage multiply happened to produce. `0.70` is the one
// percentage in the program that lands just short of a .5 boundary — 175 × 0.70
// is 122.49999999999999 — so the naive half-up rounded it down to 120 while the
// identical 122.5 reached through `0.50` rounded up to 125. Same weight, two
// answers, decided by which code path asked (F26).
//
// Snapping to 6 decimal places first is far below any weight the app deals in
// (plates stop at 1.25 lb) and far above the ~1e-14 error a percentage multiply
// introduces, so it corrects the artefact without moving a real value.
export const roundToNearest5 = (weight: number): number =>
  Math.round(Math.round(weight * 1e6) / 1e6 / 5) * 5

// The working weight for an accessory from its training max. One definition so
// the picker preview, the seeded slot, and calcAccessorySets can't drift.
export const accessoryWeight = (tm: number): number =>
  roundToNearest5(tm * ACCESSORY_PERCENTAGE)

export interface MainSet {
  setNumber: number
  weight: number
  reps: number
  isAmrap: boolean
  type: 'main'
}

// Total in `week`, despite the type. `week` is read straight off session rows
// and those come from imports and hand-edited backups as well as from the app,
// so an out-of-range value is reachable at runtime. It used to throw here —
// `percentages.map` on undefined — which blanks the Workout screen, because the
// app has no route error boundary (F28). No sets is a legible degradation; a
// TypeError is not.
//
// `floor` (here and in every set calculator below) is the lightest load the
// lift can be set up at — its empty implement, from `liftWeightFloor`. It is
// per lift, not the global bar: a dumbbell or a 0lb-base lift clamped to 45
// turned a 45 TM into 45 · 45 · 45.
export const calcMainSets = (tm: number, week: 1 | 2 | 3 | 4, floor = BAR_WEIGHT): MainSet[] => {
  const percentages = MAIN_PERCENTAGES[week] as readonly number[] | undefined
  const reps = MAIN_REPS[week] as readonly number[] | undefined
  if (!percentages || !reps) return []
  return percentages.map((pct, i) => ({
    setNumber: i + 1,
    weight: Math.max(floor, roundToNearest5(tm * pct)),
    reps: reps[i],
    isAmrap: week !== 4 && i === 2,
    type: 'main',
  }))
}

export interface JokerSet {
  type: 'joker'
  setNumber: number
  weight: number
  reps: number
  isAmrap: false
}

export const JOKER_MIN_REPS: Record<number, number> = { 1: 5, 2: 3, 3: 1 }

export const calcJokerIncrement = (amrapReps: number, weekGoalReps: number): number =>
  amrapReps > 2 * weekGoalReps ? 0.10 : 0.05

export const calcNextJokerWeight = (prevWeight: number, increment: number): number =>
  roundToNearest5(prevWeight * (1 + increment))

export const calcJokerSet = (prevWeight: number, setNumber: number, reps: number, increment: number): JokerSet => ({
  type: 'joker',
  setNumber,
  weight: calcNextJokerWeight(prevWeight, increment),
  reps,
  isAmrap: false,
})

// Jokers chain off what was actually lifted, not the plan: the last logged
// joker if any, otherwise the logged AMRAP. Falls back to the planned AMRAP
// weight while that is not logged yet.
export const jokerChainBaseWeight = (
  loggedSets: ReadonlyArray<{ type: string; weight: number; isAmrap: boolean }>,
  plannedAmrapWeight: number,
): number =>
  (loggedSets.findLast(s => s.type === 'joker') ?? loggedSets.find(s => s.isAmrap))?.weight ?? plannedAmrapWeight

// Sets are found by what they are, never by where they sit. A skipped warmup is not in
// `loggedSets`, so every position after it is one short of the plan's: the AMRAP looked
// unlogged until a supplemental set took its place.
export const shouldShowJokerButton = (params: {
  week: 1 | 2 | 3 | 4
  loggedSets: ReadonlyArray<{ type: string; setNumber: number; reps: number }>
  mainCount: number
  jokerCount: number
}): boolean => {
  const { week, loggedSets, mainCount, jokerCount } = params
  if (week === 4) return false
  // A joker goes in before the supplemental sets. Once one of those is logged, that is
  // behind the cursor, and nothing would be left to log.
  if (loggedSets.some(s => isSupplementalType(s.type))) return false
  // The set it builds on: the last joker, or the AMRAP when there is none yet. While
  // that is still to be logged (a joker is pending), there is nothing to build on.
  const [type, setNumber] = jokerCount > 0 ? ['joker', jokerCount] : ['main', mainCount]
  const last = loggedSets.find(s => s.type === type && s.setNumber === setNumber)
  return last != null && last.reps >= (JOKER_MIN_REPS[week] ?? 1)
}

export interface FslSet {
  setNumber: number
  weight: number
  reps: number
  type: SupplementalSetType
}

const buildFixedSets = (weight: number, reps: number, type: SupplementalSetType, count = FSL_SETS): FslSet[] =>
  Array.from({ length: count }, (_, i) => ({ setNumber: i + 1, weight, reps, type }))

export const calcFslSets    = (firstSetWeight: number)  => buildFixedSets(firstSetWeight,  FSL_REPS, 'fsl')
export const calcSslSets    = (secondSetWeight: number) => buildFixedSets(secondSetWeight, FSL_REPS, 'ssl')
export const calcFslBbbSets = (firstSetWeight: number)  => buildFixedSets(firstSetWeight,  10,       'fsl+bbb')
export const calcSslBbbSets = (secondSetWeight: number) => buildFixedSets(secondSetWeight, 10,       'ssl+bbb')

export const calcBbbSets = (tm: number, floor = BAR_WEIGHT): FslSet[] =>
  buildFixedSets(Math.max(floor, roundToNearest5(tm * BBB_PCT)), 10, 'bbb')

export const calcBbsSets = (tm: number, week: 1 | 2 | 3 | 4, floor = BAR_WEIGHT): FslSet[] => {
  const pct = BBS_PERCENTAGES[week] as number | null | undefined
  // `== null`, not `=== null`: an out-of-range week looks up `undefined`, which
  // the strict check let through and turned into ten sets of NaN — loggable and
  // persistable (F28).
  if (pct == null) return []
  return buildFixedSets(Math.max(floor, roundToNearest5(tm * pct)), 5, 'bbs', 10)
}

export interface AccessorySetCalc {
  setNumber: number
  weight: number
  reps: number
}

export const calcAccessorySets = (accessoryTm: number): AccessorySetCalc[] => {
  const weight = accessoryWeight(accessoryTm)
  return Array.from({ length: ACCESSORY_SETS }, (_, i) => ({
    setNumber: i + 1,
    weight,
    reps: ACCESSORY_REPS,
  }))
}

export interface WarmupSet {
  setNumber: number
  weight: number
  reps: number
  type: 'warmup'
}

const WARMUP_PERCENTAGES: { pct: number; reps: number }[] = [
  { pct: 0.40, reps: 5 },
  { pct: 0.50, reps: 5 },
  { pct: 0.60, reps: 3 },
]

export const calcWarmup = (
  tm: number,
  workingWeight: number,
  floor = BAR_WEIGHT,
): WarmupSet[] => {
  const sets: WarmupSet[] = []
  for (const { pct, reps } of WARMUP_PERCENTAGES) {
    const weight = Math.max(floor, roundToNearest5(tm * pct))
    if (weight >= workingWeight) break
    if (sets.length > 0 && weight === sets[sets.length - 1].weight) continue
    sets.push({ setNumber: sets.length + 1, weight, reps, type: 'warmup' })
  }
  return sets
}

// Wathan (1994): more accurate than Epley outside the ~5-17 rep band (matches
// closely within it — see targetReps below), and asymptotic rather than
// unbounded, which matches reality at high reps. Base/scale/decay are the
// published constants; BASE is also the formula's ceiling fraction (see
// targetReps).
const WATHAN_BASE = 0.488
const WATHAN_SCALE = 0.538
const WATHAN_DECAY = 0.075

// Reps beyond this are treated as less trustworthy strength indicators (fatigue/
// pacing dominate over max-effort at high rep counts) and get compressed before
// hitting the curve — see effectiveReps.
const HIGH_REP_THRESHOLD = 6

// Reps past HIGH_REP_THRESHOLD count for this fraction of a real rep in the
// formula: 1 = no discount, smaller = more skeptical of high-rep AMRAPs.
// Compressing the rep count (rather than discounting the output) keeps the
// curve strictly increasing in reps — more reps at the same weight never
// lowers the estimate, unlike a flat post-hoc percentage knock-down would.
const HIGH_REP_DISCOUNT_SCALE: Record<HighRepDiscount, number> = {
  off: 1,
  mild: 0.5,
  moderate: 0.25,
  aggressive: 0.1,
}

const effectiveReps = (reps: number, discount: HighRepDiscount): number =>
  reps <= HIGH_REP_THRESHOLD
    ? reps
    : HIGH_REP_THRESHOLD + HIGH_REP_DISCOUNT_SCALE[discount] * (reps - HIGH_REP_THRESHOLD)

export const estimated1RM = (weight: number, reps: number, discount: HighRepDiscount = 'off'): number =>
  reps === 1
    ? weight
    : weight / (WATHAN_BASE + WATHAN_SCALE * Math.exp(-WATHAN_DECAY * effectiveReps(reps, discount)))

// Fewest AMRAP reps at todayWeight whose e1RM reaches prev1RM, via the Wathan
// inverse. Null when unreachable at any rep count: Wathan is asymptotic, so
// todayWeight/prev1RM <= WATHAN_BASE (~48.8%) never gets there even at
// infinite reps — unlike Epley, which always had a finite answer. Floored at
// 2: the continuous inverse can yield 1 when todayWeight is within ~1.3% of
// prev1RM, but estimated1RM short-circuits reps===1 to plain weight, so a
// 1-rep target below prev1RM could never reach it.
//
// The inverse first solves for the *effective* reps (same equation as the
// undiscounted case), then maps back through effectiveReps' inverse when that
// comes out above the threshold — otherwise a discount setting would recommend
// a rep count that reads as a lower e1RM than intended once run back through
// estimated1RM.
export const targetReps = (prev1RM: number, todayWeight: number, discount: HighRepDiscount = 'off'): number | null => {
  if (todayWeight <= 0 || todayWeight >= prev1RM) return 1
  const ratio = todayWeight / prev1RM
  if (ratio <= WATHAN_BASE) return null
  const repsEff = -Math.log((ratio - WATHAN_BASE) / WATHAN_SCALE) / WATHAN_DECAY
  const scale = HIGH_REP_DISCOUNT_SCALE[discount]
  const reps = repsEff <= HIGH_REP_THRESHOLD ? repsEff : HIGH_REP_THRESHOLD + (repsEff - HIGH_REP_THRESHOLD) / scale
  return Math.max(2, Math.ceil(reps))
}

// Above this, a rep target has stopped being a training instruction. 5/3/1
// prescribes AMRAPs at 1, 3 and 5 reps; a very good day on a light week reaches
// the high teens. 30 is well past anything a lifter would chase and still
// permits an unusually strong set.
export const AMRAP_TARGET_MAX_REPS = 30

/**
 * `targetReps`, bounded to something a lifter could actually attempt.
 *
 * The raw inverse is unbounded, and a discount setting expands it by `1/scale`.
 * With a seed well above today's weight — a conservative training max, or one
 * that `deloadTms` has just cut — recent 225×12 work against a 185 TM asked for
 * 95, 155 and 345 reps under mild, moderate and aggressive. `AmrapTargets`
 * renders that number and taps it straight into the reps field. Worse, because
 * the value was non-null, `calcAmrapTarget`'s documented "callers fall back to
 * the TM-implied goal" never happened: `off` returned null and degraded
 * gracefully, the three discount settings did not (F25).
 *
 * The cap lives here rather than in `targetReps` because that function is the
 * Wathan inverse and should stay the honest answer to "how many reps reach this
 * e1RM" — the judgement about what is worth showing belongs to the readout.
 */
export const amrapTargetReps = (
  prev1RM: number,
  todayWeight: number,
  discount: HighRepDiscount = 'off',
): number | null => {
  const reps = targetReps(prev1RM, todayWeight, discount)
  return reps === null || reps > AMRAP_TARGET_MAX_REPS ? null : reps
}

export interface AmrapTarget {
  label: string
  reps: number
  est1RM: number
}

export const median = (xs: readonly number[]): number => {
  if (xs.length === 0) return 0
  const s = xs.toSorted((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2
}

// How many recent working performances feed the seed estimate. Taking the
// median over this window smooths a single unusual set while old performances
// fall out as strength changes. Deload sets are excluded upstream (see
// getRecentWorkingSets).
export const SEED_WINDOW = 3

// Robust seed e1RM from recent working performances, given most-recent-first.
// Median of the per-set Wathan estimates over the window. Returns 0 when empty.
export const seedE1Rm = (
  recentPerformances: ReadonlyArray<{ weight: number; reps: number }>,
  window = SEED_WINDOW,
  discount: HighRepDiscount = 'off',
): number =>
  median(recentPerformances.slice(0, window).map(s => estimated1RM(s.weight, s.reps, discount)))

// Single AMRAP rep target for today's weight, seeded from the robust e1RM of the
// most recent working performances (median over SEED_WINDOW). Null with no history, or
// when todayAmrapWeight is too light relative to the seed for targetReps to
// resolve (see targetReps) — callers fall back to the TM-implied e1RM.
export const calcAmrapTarget = (
  recentPerformances: ReadonlyArray<{ weight: number; reps: number }>,
  todayAmrapWeight: number,
  discount: HighRepDiscount = 'off',
): AmrapTarget | null => {
  if (recentPerformances.length === 0) return null
  const est = seedE1Rm(recentPerformances, SEED_WINDOW, discount)
  // A non-positive seed carries no signal, and targetReps would answer 1 for it
  // (any weight already clears a 0 e1RM) — a "target 1 @ est. 0" readout. Null
  // instead, so callers fall back to the TM-implied goal.
  if (est <= 0) return null
  const reps = amrapTargetReps(est, todayAmrapWeight, discount)
  if (reps === null) return null
  return {
    label: 'target',
    reps,
    est1RM: Math.round(est * 100) / 100,
  }
}

export const canAdvanceWeek = (completedOrSkipped: number): boolean =>
  completedOrSkipped >= 4

// Terminal week of a cycle. With a deload the cycle runs 1-4 (week 4 = deload);
// without one it stops at week 3, after which TMs progress and the next cycle
// starts. This is the single source for "how long is a cycle" — cycle
// progression keys off it instead of a hardcoded 4.
export const cycleFinalWeek = (hasDeloadWeek: boolean): 3 | 4 =>
  hasDeloadWeek ? 4 : 3

export const toSeconds = (mm: number, ss: number): number => mm * 60 + ss

export const fromSeconds = (total: number): { mm: number; ss: number } => ({
  mm: Math.floor(total / 60),
  ss: total % 60,
})

export const formatDuration = (seconds: number): string => {
  const { mm, ss } = fromSeconds(seconds)
  return `${mm}:${ss.toString().padStart(2, '0')}`
}

// Which week's percentages drive supplemental + cross work. Weeks 1-3 always
// use their own week. The deload (week 4) is governed by the user's setting:
// skip → none, normal → week 1 (~65%), deload → week 4 (~40-60%). Returning
// null means "no supplemental this week". This is the single switch that keeps
// self-supplemental and cross-lift work consistent on the deload.
export const effectiveSupplementalWeek = (
  week: 1 | 2 | 3 | 4,
  mode: DeloadSupplemental,
): 1 | 2 | 3 | 4 | null => {
  if (week !== 4) return week
  if (mode === 'skip') return null
  if (mode === 'normal') return 1
  return 4
}

export function calcSupplementalSets(
  template: SupplementalTemplate,
  main: MainSet[],
  tm: number,
  week: 1 | 2 | 3 | 4,
  floor = BAR_WEIGHT,
): FslSet[] {
  if (main.length === 0) return []
  // The SSL variants derive from main set 2, so they need a second set to
  // exist. The length check above only established the first — `main[1].weight`
  // threw whenever the main list was short, which an out-of-range week now
  // makes reachable (F28).
  const secondSet = main[1]
  switch (template) {
    case 'fsl':     return calcFslSets(main[0].weight)
    case 'ssl':     return secondSet ? calcSslSets(secondSet.weight) : []
    case 'bbb':     return calcBbbSets(tm, floor)
    case 'fsl+bbb': return calcFslBbbSets(main[0].weight)
    case 'ssl+bbb': return secondSet ? calcSslBbbSets(secondSet.weight) : []
    case 'bbs':     return calcBbsSets(tm, week, floor)
    case 'none':    return []
  }
}

export function getSupplementalLabel(
  template: SupplementalTemplate,
  sets: FslSet[],
  week: 1 | 2 | 3 | 4,
): string | null {
  // The list can hold sets of another scheme, done before it was changed in Settings.
  const own = sets.filter(s => s.type === template)
  if (own.length === 0) return null
  const count = `${own.length} × ${own[0].reps}`
  switch (template) {
    case 'fsl':     return `FSL  ${count}`
    case 'ssl':     return `SSL  ${count}`
    case 'bbb':     return `BBB  ${count}  ${Math.round(BBB_PCT * 100)}% TM`
    case 'fsl+bbb': return `FSL+BBB  ${count}`
    case 'ssl+bbb': return `SSL+BBB  ${count}`
    case 'bbs': {
      const pct = BBS_PERCENTAGES[week] as number | null | undefined
      return pct != null ? `BBS  ${count}  ${Math.round(pct * 100)}% TM` : null
    }
    case 'none':    return null
  }
}

// ── Cross-lift supplemental ───────────────────────────────────────────────
// After the day's main + self-supplemental, run volume sets of *another* main
// lift's movement. Weight is FSL of that movement (its first main set for the
// week) or a straight percentage of its TM. Unlike FSL/SSL there is no source
// set in this session to cascade from — the weight is fixed from the other
// lift's TM.
export interface CrossSet {
  setNumber: number
  weight: number
  reps: number
  type: 'cross'
  liftId: number  // the movement lift
}

export interface CrossBlockConfig {
  movementLiftId: number
  weightMode: 'fsl' | 'percent'
  percent: number | null
  sets: number
  reps: number
}

export const calcCrossSets = (
  block: CrossBlockConfig,
  movementTm: number,
  week: 1 | 2 | 3 | 4,
  floor = BAR_WEIGHT,
): CrossSet[] => {
  const weight = block.weightMode === 'fsl'
    ? calcMainSets(movementTm, week, floor)[0].weight
    : Math.max(floor, roundToNearest5(movementTm * (block.percent ?? 0)))
  return Array.from({ length: Math.max(0, block.sets) }, (_, i) => ({
    setNumber: i + 1,
    weight,
    reps: block.reps,
    type: 'cross' as const,
    liftId: block.movementLiftId,
  }))
}

export const getCrossLabel = (
  block: { sets: number; reps: number; weightMode: 'fsl' | 'percent'; percent: number | null },
  movementName: string,
): string => {
  const mode = block.weightMode === 'fsl' ? 'FSL' : `${Math.round((block.percent ?? 0) * 100)}% TM`
  return `${movementName.toUpperCase()}  ${block.sets} × ${block.reps}  ${mode}`
}

export type PlateLoadMode = 'paired' | 'total'

// Plates to load for a target weight given an implement `base` (bar/carriage).
//   paired — split across two ends: (target − base)/2 per side, plates in pairs.
//   total  — a single stack: target − base, plates as singles (no pairing).
// Returns the per-side list (paired) or single-stack list (total); [] = base only
// (no plates); null = target below base, or not achievable with the plate set.
export const calcPlates = (
  targetWeight: number,
  base: number,
  mode: PlateLoadMode,
  plates: PlateConfig[]
): PlateConfig[] | null => {
  const load = mode === 'paired'
    ? Math.round(((targetWeight - base) / 2) * 100) / 100
    : Math.round((targetWeight - base) * 100) / 100
  if (load < 0) return null
  if (load === 0) return []

  // Copy before sorting so we never mutate the caller's plate list.
  const sorted = plates.toSorted((a, b) => b.weight - a.weight)

  // paired uses pairs (one per side); total can use a lone plate.
  const available = sorted
    .map(p => ({ weight: p.weight, count: mode === 'paired' ? Math.floor(p.count / 2) : p.count }))
    .filter(p => p.count > 0 && p.weight > 0)

  // Exact, heaviest-first. Greedy largest-first with no backtracking could
  // strand a remainder even when an exact load existed: with 2×45 and 4×25, a
  // 50/side load took the 45 and then had no way to make the last 5, though
  // 25+25 works. `PlateDisplay` renders nothing on null, so the hint just
  // disappeared — reachable because the settings stepper allows any plate count
  // down to 0 (F27).
  //
  // Trying the largest count of the heaviest plate first and taking the first
  // solution found keeps greedy's answer wherever greedy was right (which is
  // every load the shipped DEFAULT_PLATES can make), so this only ever adds
  // answers. The inventory is a handful of plate types with small counts, and
  // the memo is keyed on (plate index, remainder), so the search is bounded.
  //
  // Hundredths throughout: plate weights go to 1.25 and repeated subtraction of
  // floats does not stay exact.
  const cents = (n: number) => Math.round(n * 100)
  const memo = new Map<string, PlateConfig[] | null>()
  const search = (i: number, remaining: number): PlateConfig[] | null => {
    if (remaining === 0) return []
    if (i >= available.length) return null
    const key = `${i}:${remaining}`
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const plate = available[i]
    const w = cents(plate.weight)
    let found: PlateConfig[] | null = null
    for (let use = Math.min(plate.count, Math.floor(remaining / w)); use >= 0 && found === null; use--) {
      const rest = search(i + 1, remaining - use * w)
      if (rest !== null) found = use > 0 ? [{ weight: plate.weight, count: use }, ...rest] : rest
    }
    memo.set(key, found)
    return found
  }

  return search(0, cents(load))
}

// Backward-compatible barbell helper: per-side plates over a bar.
export const calcPlatesPerSide = (
  targetWeight: number,
  barWeight: number,
  plates: PlateConfig[]
): PlateConfig[] | null => calcPlates(targetWeight, barWeight, 'paired', plates)
