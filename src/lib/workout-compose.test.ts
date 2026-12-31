import { describe, it, expect } from 'vitest'
import { composeAllSets, composeCrossSets, amrapTargetsFor, type ComposeInput, type CrossBlockPlan } from './workout-compose'
import { calcCrossSets, calcMainSets, est1RMFromTm, isSupplementalType } from './calc'
import type { Set } from '../types/domain'

const BAR = 45

// A logged set as the store holds it. sessionId/isAmrap are required by the
// domain type but irrelevant to composition, so they get fixed filler.
const logged = (
  type: Set['type'],
  setNumber: number,
  weight: number,
  reps: number,
  liftId?: number,
): Set => ({ sessionId: 1, type, setNumber, weight, reps, isAmrap: false, liftId })

const input = (over: Partial<ComposeInput> = {}): ComposeInput => ({
  tm: 300,
  week: 1,
  template: 'fsl',
  floor: BAR,
  deloadSupplemental: 'skip',
  loggedSets: [],
  added: [],
  crossBlocks: [],
  loggedCrossSets: [],
  ...over,
})

describe('composeAllSets', () => {
  it('plans warmup, main, then supplemental in that order', () => {
    const { all, main } = composeAllSets(input())
    const types = [...new Set(all.map(s => s.type))]
    expect(types).toEqual(['warmup', 'main', 'fsl'])
    expect(main).toEqual(calcMainSets(300, 1, BAR))
  })

  it('clamps light sets to the lift\'s floor, not the global bar', () => {
    // A 45 TM on a 0lb-base lift (dumbbell press): week 1 is 65/75/85%. The
    // global 45lb bar used to floor every set, warmups included, to 45.
    const { all, main } = composeAllSets(input({ tm: 45, floor: 0 }))
    expect(main.map(s => s.weight)).toEqual([30, 35, 40])
    expect(all.filter(s => s.type === 'fsl').map(s => s.weight)).toEqual([30, 30, 30, 30, 30])
    expect(all.filter(s => s.type === 'warmup').map(s => s.weight)).toEqual([20, 25])

    const barbell = composeAllSets(input({ tm: 45, floor: BAR }))
    expect(barbell.main.map(s => s.weight)).toEqual([45, 45, 45])
  })

  it('cascades a logged main source set into the pending supplemental sets', () => {
    // fsl derives from main set 1. Logging it 10lb heavier than planned moves
    // every un-logged fsl set with it.
    const planned = calcMainSets(300, 1, BAR)[0].weight
    const { all } = composeAllSets(input({
      loggedSets: [logged('main', 1, planned + 10, 5)],
    }))
    const fsl = all.filter(s => s.type === 'fsl')
    expect(fsl.length).toBeGreaterThan(0)
    expect(fsl.every(s => s.weight === planned + 10)).toBe(true)
  })

  it('does not cascade when the deload remaps supplemental to another week', () => {
    // week 4 with deloadSupplemental 'normal' computes supplemental at week 1
    // percentages, so it is decoupled from the (much lighter) deload top set.
    const cascaded = composeAllSets(input({
      week: 4,
      deloadSupplemental: 'normal',
      loggedSets: [logged('main', 1, 999, 5)],
    }))
    expect(cascaded.all.filter(s => s.type === 'fsl').every(s => s.weight !== 999)).toBe(true)
  })

  it('drops supplemental entirely when the deload skips it', () => {
    const { all } = composeAllSets(input({ week: 4, deloadSupplemental: 'skip' }))
    expect(all.some(s => s.type === 'fsl')).toBe(false)
  })

  it('restores logged jokers between main and supplemental', () => {
    const { all } = composeAllSets(input({
      loggedSets: [logged('joker', 1, 320, 3), logged('joker', 2, 330, 2)],
    }))
    const jokers = all.filter(s => s.type === 'joker')
    expect(jokers.map(s => s.weight)).toEqual([320, 330])
    expect(jokers.map(s => s.setNumber)).toEqual([1, 2])
    // Position matters: jokers sit after the last main set, before supplemental.
    expect(all.findIndex(s => s.type === 'joker'))
      .toBeGreaterThan(all.map(s => s.type).lastIndexOf('main'))
    expect(all.findIndex(s => s.type === 'joker'))
      .toBeLessThan(all.findIndex(s => s.type === 'fsl'))
  })

  it('restores supplemental sets logged beyond the planned count', () => {
    const planned = composeAllSets(input()).all.filter(s => s.type === 'fsl').length
    const extras = Array.from({ length: planned + 2 }, (_, i) => logged('fsl', i + 1, 200, 5))
    const { all } = composeAllSets(input({ loggedSets: extras }))
    const fsl = all.filter(s => s.type === 'fsl')
    expect(fsl).toHaveLength(planned + 2)
    expect(fsl.map(s => s.setNumber)).toEqual(extras.map((_, i) => i + 1))
  })

  it('puts an added joker after the logged ones, at the next weight up', () => {
    const { all } = composeAllSets(input({
      loggedSets: [{ ...logged('main', 3, 255, 5), isAmrap: true }, logged('joker', 1, 270, 5)],
      added: ['joker'],
    }))
    expect(all.filter(s => s.type === 'joker').map(s => [s.setNumber, s.weight, s.added]))
      .toEqual([[1, 270, undefined], [2, 285, 'joker']])
    expect(all[all.findIndex(s => s.added) + 1].type).toBe('fsl')
  })

  it('puts an added supplemental set last, at the weight used last', () => {
    const done = [1, 2, 3, 4, 5].map(n => logged('fsl', n, 185, 5))
    const { all } = composeAllSets(input({ loggedSets: done, added: ['supplemental'] }))
    expect(all.at(-1)).toMatchObject({ type: 'fsl', setNumber: 6, weight: 185, reps: 5, added: 'supplemental' })

    // Undoing the fifth leaves the added one where it was: sixth, and still the added one.
    const undone = composeAllSets(input({ loggedSets: done.slice(0, 4), added: ['supplemental'] })).all
    expect(undone.filter(s => s.type === 'fsl').map(s => s.added ?? s.setNumber)).toEqual([1, 2, 3, 4, 5, 'supplemental'])
  })

  it('has nowhere to put an added supplemental set in a plan without any', () => {
    expect(composeAllSets(input({ template: 'none', added: ['supplemental'] })).all.some(s => s.added)).toBe(false)
  })

  // Settings can change the scheme halfway through a workout. What was done under the first one
  // used to vanish from the page while its rows stayed in the database.
  describe('after a change of scheme', () => {
    const done = [logged('fsl', 1, 200, 5), logged('fsl', 2, 205, 4)]
    const supplemental = (over: Partial<ComposeInput>) => composeAllSets(input({ loggedSets: done, ...over })).all
      .filter(s => isSupplementalType(s.type))
      .map(s => `${s.type} ${s.setNumber}: ${s.weight} x ${s.reps}${s.added ? ', added' : ''}`)

    it('leaves the sets that are done, and has the places that are left', () => {
      expect(supplemental({ template: 'bbb' })).toEqual([
        'fsl 1: 200 x 5', 'fsl 2: 205 x 4', 'bbb 3: 150 x 10', 'bbb 4: 150 x 10', 'bbb 5: 150 x 10',
      ])
    })

    it('has nothing to do once as many are done as the new scheme has', () => {
      const seven = [1, 2, 3, 4, 5, 6, 7].map(n => logged('bbs', n, 180, 5))
      expect(supplemental({ template: 'fsl', loggedSets: seven })).toEqual(seven.map(s => `bbs ${s.setNumber}: 180 x 5`))
      expect(supplemental({ template: 'none' })).toEqual(['fsl 1: 200 x 5', 'fsl 2: 205 x 4'])
    })

    it('goes by the last set of its own for a weight, also when it is changed back', () => {
      const back = [...done, logged('bbb', 3, 160, 10)]
      expect(supplemental({ template: 'bbb', loggedSets: back }).slice(2)).toEqual(['bbb 3: 150 x 10', 'bbb 4: 160 x 10', 'bbb 5: 160 x 10'])
      expect(supplemental({ template: 'fsl', loggedSets: back })).toEqual([
        'fsl 1: 195 x 5', 'fsl 2: 195 x 5', 'bbb 3: 160 x 10', 'fsl 4: 205 x 5', 'fsl 5: 205 x 5',
      ])
    })

    it('makes an added set one of the new scheme, or of the old one if there is no new one', () => {
      const five = [1, 2, 3, 4, 5].map(n => logged('fsl', n, 200, 5))
      const added = { loggedSets: five, added: ['supplemental'] as const }
      expect(supplemental({ ...added, template: 'bbb' }).at(-1)).toBe('bbb 6: 150 x 10, added')
      expect(supplemental({ ...added, template: 'none' }).at(-1)).toBe('fsl 6: 200 x 5, added')
    })

    // Older versions counted from 1 again after a change.
    it('shows two sets that have the same number', () => {
      expect(supplemental({ template: 'bbb', loggedSets: [...done, logged('bbb', 1, 150, 10)] })).toEqual([
        'bbb 1: 150 x 10', 'fsl 1: 200 x 5', 'fsl 2: 205 x 4', 'bbb 3: 150 x 10', 'bbb 4: 150 x 10', 'bbb 5: 150 x 10',
      ])
    })
  })
})

describe('composeCrossSets', () => {
  const block = (movementLiftId: number, sets: number, weight: number): CrossBlockPlan => ({
    movementLiftId,
    computed: calcCrossSets(
      { movementLiftId, weightMode: 'percent', percent: weight / 100, sets, reps: 5 },
      100, 1, BAR,
    ),
  })

  it('returns the plan untouched when nothing is logged', () => {
    const b = block(7, 3, 200)
    expect(composeCrossSets([b], [])).toEqual(b.computed)
  })

  it("overrides only the remaining sets with the last logged set's weight", () => {
    const b = block(7, 4, 200)
    const out = composeCrossSets([b], [
      logged('cross', 1, 111, 5, 7),
      logged('cross', 2, 222, 5, 7),
    ])
    // Sets 1-2 are done, so they keep the plan's weight (the readout of what was
    // actually lifted comes from the store); 3-4 follow the last logged weight.
    expect(out.slice(0, 2).map(s => s.weight)).toEqual(b.computed.slice(0, 2).map(s => s.weight))
    expect(out.slice(2).every(s => s.weight === 222)).toBe(true)
  })

  it('appends extra sets logged beyond the plan', () => {
    const b = block(7, 2, 200)
    const out = composeCrossSets([b], [
      logged('cross', 1, 100, 5, 7),
      logged('cross', 2, 100, 5, 7),
      logged('cross', 3, 105, 3, 7),
    ])
    expect(out).toHaveLength(3)
    expect(out[2]).toMatchObject({ setNumber: 3, weight: 105, reps: 3, type: 'cross', liftId: 7 })
  })

  it('keeps blocks independent — a log against one never moves the other', () => {
    const a = block(7, 2, 200)
    const b = block(9, 2, 300)
    const out = composeCrossSets([a, b], [logged('cross', 1, 999, 5, 7)])
    expect(out.filter(s => s.liftId === 9).map(s => s.weight))
      .toEqual(b.computed.map(s => s.weight))
  })

  it('flattens every block in order', () => {
    const out = composeCrossSets([block(7, 2, 200), block(9, 3, 300)], [])
    expect(out.map(s => s.liftId)).toEqual([7, 7, 9, 9, 9])
  })
})

describe('amrapTargetsFor', () => {
  it('prefers a target derived from matching AMRAP history', () => {
    const out = amrapTargetsFor(255, [{ weight: 255, reps: 8 }, { weight: 255, reps: 9 }], 300)
    expect(out).toHaveLength(1)
    expect(out[0].reps).toBeGreaterThan(0)
  })

  it('falls back to the TM-implied e1RM goal when there is no history', () => {
    const out = amrapTargetsFor(255, [], 300)
    expect(out).toHaveLength(1)
    expect(out[0].label).toBe('goal')
    expect(out[0].est1RM).toBe(Math.round(est1RMFromTm(300)))
  })

  it('returns nothing when the TM is unset', () => {
    expect(amrapTargetsFor(255, [], 0)).toEqual([])
  })

  it('returns nothing when the weight is too light to imply a rep target', () => {
    // Below the Wathan curve's asymptote the inverse has no solution — there is
    // no finite rep count that would make 50lb estimate a 333lb 1RM.
    expect(amrapTargetsFor(50, [], 300)).toEqual([])
  })

  it('targets a single rep once the weight reaches the estimated 1RM', () => {
    expect(amrapTargetsFor(10_000, [], 300)).toEqual([
      { label: 'goal', reps: 1, est1RM: Math.round(est1RMFromTm(300)) },
    ])
  })
})

// ─── F30: the three deload modes are total across every template ─────────────
// `deloadSupplemental: 'deload'` had no test at all, and BBS composed nothing
// under it — silently identical to 'skip'.

describe('deloadSupplemental modes on week 4', () => {
  const TEMPLATES = ['fsl', 'ssl', 'bbb', 'fsl+bbb', 'ssl+bbb', 'bbs'] as const

  it.each(TEMPLATES)('%s composes supplemental sets in deload mode', template => {
    const { all } = composeAllSets(input({ week: 4, deloadSupplemental: 'deload', template }))
    expect(all.filter(s => s.type === template).length).toBeGreaterThan(0)
  })

  it.each(TEMPLATES)('%s composes supplemental sets in normal mode', template => {
    const { all } = composeAllSets(input({ week: 4, deloadSupplemental: 'normal', template }))
    expect(all.filter(s => s.type === template).length).toBeGreaterThan(0)
  })

  it.each(TEMPLATES)('%s composes none in skip mode', template => {
    const { all } = composeAllSets(input({ week: 4, deloadSupplemental: 'skip', template }))
    expect(all.filter(s => s.type === template)).toHaveLength(0)
  })

  it('deload mode is lighter than normal mode for BBS', () => {
    const at = (mode: 'deload' | 'normal') =>
      composeAllSets(input({ week: 4, deloadSupplemental: mode, template: 'bbs' }))
        .all.find(s => s.type === 'bbs')!.weight
    expect(at('deload')).toBeLessThan(at('normal'))
  })
})

// ─── F31 / F32: cross sets carry a movement, not a block ─────────────────────

describe('composeCrossSets — orphaned logged sets (F32)', () => {
  const block = (movementLiftId: number, sets: number, weight: number): CrossBlockPlan => ({
    movementLiftId,
    computed: calcCrossSets(
      { movementLiftId, weightMode: 'percent', percent: weight / 100, sets, reps: 5 },
      100, 1, BAR,
    ),
  })

  // Self-supplemental sets survive their plan disappearing — `extraFsl` restores
  // them even when effectiveSupplementalWeek returns null. Cross sets had no
  // such path: composeCrossSets is a flatMap over the plan, so with no block
  // there was no output, and already-logged cross work vanished from the screen
  // while its rows stayed in the database and kept counting toward History, PRs
  // and Stats.
  it('restores logged sets whose block has gone away', () => {
    const out = composeCrossSets([], [
      logged('cross', 1, 135, 5, 7),
      logged('cross', 2, 135, 5, 7),
    ])
    expect(out).toHaveLength(2)
    expect(out.map(s => s.weight)).toEqual([135, 135])
    expect(out.every(s => s.liftId === 7)).toBe(true)
  })

  it('renumbers an orphaned block from 1 so its own cursor still reads', () => {
    const out = composeCrossSets([], [logged('cross', 4, 135, 5, 7)])
    expect(out[0].setNumber).toBe(1)
  })

  it('keeps orphans separate from the blocks that do exist', () => {
    const b = block(9, 2, 300)
    const out = composeCrossSets([b], [logged('cross', 1, 135, 5, 7)])
    expect(out.filter(s => s.liftId === 9)).toHaveLength(2)
    expect(out.filter(s => s.liftId === 7)).toHaveLength(1)
  })

  it('groups several orphaned movements separately', () => {
    const out = composeCrossSets([], [
      logged('cross', 1, 135, 5, 7),
      logged('cross', 1, 225, 5, 9),
      logged('cross', 2, 135, 5, 7),
    ])
    expect(out.map(s => s.liftId)).toEqual([7, 7, 9])
  })

  it('adds nothing when every logged set has a block', () => {
    const b = block(7, 2, 200)
    const out = composeCrossSets([b], [logged('cross', 1, 100, 5, 7)])
    expect(out).toHaveLength(2)
  })

  it('ignores logged sets with no movement at all', () => {
    expect(composeCrossSets([], [logged('cross', 1, 135, 5, undefined)])).toEqual([])
  })
})
