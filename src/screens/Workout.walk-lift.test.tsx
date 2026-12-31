import { expect, it, vi } from 'vitest'
import { FULL, SUPPLEMENTAL_SETS } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'
import { persistWorkout, workoutPage } from '../test/workout-page'
import { workoutRules, type Plan } from '../test/workout-rules'

// Everything the lift itself offers, in every order that can be reached: log, undo, change, skip,
// take back, add, remove, and leave the screen in between.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original()))
persistWorkout()
settleAfterEach()

const week1 = { week: 1, supplementalWeek: 1, supplemental: SUPPLEMENTAL_SETS } as const
const PLANS: Record<string, Plan> = FULL ? {
  'a working week': { ...week1, upTo: { jokers: 2, supplemental: 3, warmups: 2, takenBack: [2, 3] }, also: ['change', 'reopen'] },
} : {
  'a working week up to an added set': { ...week1, upTo: { supplemental: 2, warmups: 0, takenBack: [2] }, also: ['change', 'reopen'] },
  'a working week with warmups': { ...week1, upTo: { supplemental: 1, warmups: 1, takenBack: [2] }, also: ['change', 'reopen'] },
}
PLANS['week 2, with sets that fall short'] = { ...week1, week: 2, supplementalWeek: 2, upTo: { jokers: 2, supplemental: SUPPLEMENTAL_SETS, warmups: 0 }, also: ['miss reps', 'change'] }
// No warmups, no jokers, and the supplemental sets do not follow the lighter main sets.
PLANS['a deload with the supplemental sets of week 1'] = {
  ...week1, week: 4, upTo: { supplemental: SUPPLEMENTAL_SETS + 1, warmups: 0 }, also: ['change', 'reopen'],
}

it.each(Object.entries(PLANS))('%s: every action in every state', async (_, plan) => {
  expect(await walk(workoutRules(plan), workoutPage(plan))).toBeGreaterThan(50)
}, 1_800_000)
