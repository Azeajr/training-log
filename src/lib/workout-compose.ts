import {
  calcMainSets, calcWarmup, calcAmrapTarget, calcSupplementalSets, calcJokerSet, calcJokerIncrement,
  amrapTargetReps, est1RMFromTm, applyMainCascadeToSupplemental, applySupplementalOverride,
  supplementalSourceSetNumber, effectiveSupplementalWeek, isSupplementalType, jokerChainBaseWeight, JOKER_MIN_REPS,
} from './calc'
import type { AmrapTarget, MainSet, FslSet, WarmupSet, JokerSet, CrossSet } from './calc'
import type { Set, SupplementalSetType, SupplementalTemplate, DeloadSupplemental, HighRepDiscount } from '../types/domain'

// The Workout screen's set derivation, lifted out of the component that renders
// it. These were always pure — plain inputs in, plain data out, no signal reads —
// they just happened to be declared as closures inside `Workout()`, which meant
// the only way to test them was to render the whole 873-line screen. Here they
// take their inputs explicitly and can be exercised directly.

/** The subset of a loaded cross-lift block that composition actually needs. */
export interface CrossBlockPlan {
  movementLiftId: number
  computed: CrossSet[]
}

/** What can be added to a plan: one more joker, or one more supplemental set. */
export type AddedSet = 'joker' | 'supplemental'

/** `added` marks a set that was added and is still to be logged. */
export type ComposedSet = (WarmupSet | MainSet | FslSet | JokerSet) & { added?: AddedSet }

export interface ComposeInput {
  tm: number
  week: 1 | 2 | 3 | 4
  template: SupplementalTemplate
  /** The lift's empty implement — see `liftWeightFloor`. */
  floor: number
  deloadSupplemental: DeloadSupplemental
  /** The linear logged sets for this session's own lift. */
  loggedSets: Set[]
  /** What was added and is still to be logged, so `loggedSets` says nothing about it. */
  added: readonly AddedSet[]
  crossBlocks: CrossBlockPlan[]
  /** Logged cross sets across all blocks, tagged by movement liftId. */
  loggedCrossSets: Set[]
}

// Cross blocks are independent of the linear list — each computed from its
// movement lift's TM and restored from its own logged store. Like the
// supplemental tail, a logged set's weight overrides the remaining planned sets
// of the same block (matched by movement liftId), and extra logged sets beyond
// the plan are restored.
export function composeCrossSets(
  blocks: CrossBlockPlan[],
  loggedCrossSets: Set[],
): CrossSet[] {
  const planned = blocks.flatMap(block => {
    const logged = loggedCrossSets.filter(s => s.liftId === block.movementLiftId)
    let sets: CrossSet[] = block.computed
    if (logged.length > 0) {
      const override = logged[logged.length - 1].weight
      sets = sets.map((s, i) => i >= logged.length ? { ...s, weight: override } : s)
    }
    const extra: CrossSet[] = logged.slice(sets.length).map((s, i) => ({
      setNumber: sets.length + i + 1, weight: s.weight, reps: s.reps, type: 'cross' as const, liftId: block.movementLiftId,
    }))
    return [...sets, ...extra]
  })

  // Cross work that no longer has a plan. The two tails were asymmetric: logged
  // *self*-supplemental sets survive their plan disappearing — `extraFsl` below
  // restores them even when `effectiveSupplementalWeek` returns null — but this
  // was a flatMap over the blocks, so with no block there was no output at all.
  // Removing a cross block mid-session, or switching `deloadSupplemental` to
  // `skip` during a week-4 session, made already-logged cross work vanish from
  // the screen while its rows stayed in the database and kept counting toward
  // History, PRs and Stats (F32).
  //
  // Renumbered from 1 per movement: the block's cursor is "how many of its sets
  // are logged", so the restored list has to start where that counts from.
  const plannedIds = new Set(blocks.map(b => b.movementLiftId))
  const orphanIds: number[] = []
  for (const s of loggedCrossSets) {
    if (s.liftId == null || plannedIds.has(s.liftId) || orphanIds.includes(s.liftId)) continue
    orphanIds.push(s.liftId)
  }
  const orphans = orphanIds.flatMap(liftId =>
    loggedCrossSets
      .filter(s => s.liftId === liftId)
      .map((s, i) => ({
        setNumber: i + 1, weight: s.weight, reps: s.reps, type: 'cross' as const, liftId,
      })),
  )

  return [...planned, ...orphans]
}

// The joker after the ones already logged: what the button offers, and what an added
// one is until it is logged.
export function nextJoker(week: ComposeInput['week'], loggedSets: Set[], plannedAmrapWeight: number): JokerSet {
  const goal = JOKER_MIN_REPS[week] ?? 5
  const amrapReps = loggedSets.find(s => s.isAmrap)?.reps ?? 0
  const logged = loggedSets.filter(s => s.type === 'joker').length
  return calcJokerSet(
    jokerChainBaseWeight(loggedSets, plannedAmrapWeight), logged + 1, goal, calcJokerIncrement(amrapReps, goal),
  )
}

// The single derivation of the rendered set list. Planned sets come from the TM;
// everything the user actually did — an overridden source-set weight, a
// supplemental override, jokers, extra added sets — is restored from loggedSets,
// and what they added but have not done yet from `added`, so the result is
// identical after a rebuild or a mid-session reload.
export function composeAllSets(input: ComposeInput): {
  all: ComposedSet[]
  cross: CrossSet[]
  main: MainSet[]
} {
  const { tm, week, template, floor, deloadSupplemental, loggedSets, added } = input
  const main = calcMainSets(tm, week, floor)
  const warmup = calcWarmup(tm, main[0].weight, floor)

  // Supplemental runs at the effective week (deload may remap or skip it).
  const eff = effectiveSupplementalWeek(week, deloadSupplemental)
  const suppMain = eff === null ? [] : calcMainSets(tm, eff, floor)
  let fsl = eff === null ? [] : calcSupplementalSets(template, suppMain, tm, eff, floor)
  const sourceSetNumber = supplementalSourceSetNumber(template)
  const loggedSource = sourceSetNumber === null
    ? undefined
    : loggedSets.find(s => s.type === 'main' && s.setNumber === sourceSetNumber)
  // Cascade the logged top set into supplemental only when supplemental tracks
  // this week's main sets. On a remapped deload (eff !== week) the supplemental
  // weight is decoupled from the lighter deload top set, so skip the cascade.
  if (loggedSource && eff === week) fsl = applyMainCascadeToSupplemental(fsl, template, loggedSource.weight)
  // Settings can change the scheme halfway through a workout. A set that is done stays what it
  // was, in the place it had, and the new scheme has the places that are left.
  const own = loggedSets.filter(s => s.type === template)
  const others = loggedSets.filter(s => isSupplementalType(s.type) && s.type !== template)
  const isIn = (sets: Set[], { setNumber }: FslSet) => sets.some(s => s.setNumber === setNumber)
  const supplemental: (FslSet & { added?: AddedSet })[] = [
    ...fsl.filter(s => isIn(own, s) || !isIn(others, s)),
    ...[...others, ...own.filter(s => s.setNumber > fsl.length)]
      .map(s => ({ setNumber: s.setNumber, weight: s.weight, reps: s.reps, type: s.type as SupplementalSetType })),
  ].sort((a, b) => a.setNumber - b.setNumber)
  const last = supplemental.at(-1)
  if (last && added.includes('supplemental')) {
    // One more of the scheme in Settings. If that has none, one more of what was done.
    const like = supplemental.findLast(s => s.type === template) ?? fsl.at(-1) ?? last
    supplemental.push({ ...like, setNumber: last.setNumber + 1, added: 'supplemental' })
  }

  const jokers: (JokerSet & { added?: AddedSet })[] = loggedSets
    .filter(s => s.type === 'joker')
    .map((s, i) => ({ type: 'joker' as const, setNumber: i + 1, weight: s.weight, reps: s.reps, isAmrap: false as const }))
  if (added.includes('joker')) {
    jokers.push({ ...nextJoker(week, loggedSets, main.find(s => s.isAmrap)?.weight ?? 0), added: 'joker' })
  }

  return {
    all: [...warmup, ...main, ...jokers, ...applySupplementalOverride(supplemental, loggedSets, template)],
    cross: composeCrossSets(input.crossBlocks, input.loggedCrossSets),
    main,
  }
}

// Targets for today's AMRAP at a given weight: beat the robust recent working
// performance seed when history exists, otherwise the e1RM implied by the TM.
export function amrapTargetsFor(
  weight: number,
  recentPerformances: Array<{ weight: number; reps: number }>,
  tm: number,
  discount: HighRepDiscount = 'off',
): AmrapTarget[] {
  const target = calcAmrapTarget(recentPerformances, weight, discount)
  if (target) return [target]
  if (tm <= 0) return []
  const est1RM = est1RMFromTm(tm)
  // Capped like the seeded path above: dialling the AMRAP weight far down makes
  // the raw inverse climb without bound here too (F25).
  const reps = amrapTargetReps(est1RM, weight, discount)
  if (reps === null) return []
  return [{ label: 'goal', reps, est1RM: Math.round(est1RM) }]
}
