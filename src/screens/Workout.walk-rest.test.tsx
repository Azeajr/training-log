import { expect, it, vi } from 'vitest'
import { FULL, SUPPLEMENTAL_SETS } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'
import { persistWorkout, workoutPage } from '../test/workout-page'
import { workoutRules, type Plan } from '../test/workout-rules'

// The rest timer goes with the set it follows. The other walks look at it after every tap too, but
// none of them has SKIP, which ends a rest for good: an undo must not bring that one back.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original()))
persistWorkout()
settleAfterEach()

const week1 = { week: 1, supplementalWeek: 1, supplemental: SUPPLEMENTAL_SETS } as const
const deload = { week: 4, supplementalWeek: 4, supplemental: SUPPLEMENTAL_SETS } as const
const squat = { liftId: 2, name: 'Squat', sets: 2, weight: 120, reps: 5 }
const PLANS: Record<string, Plan> = {
  'after the sets of the lift': { ...week1, upTo: { supplemental: SUPPLEMENTAL_SETS, warmups: 0 }, also: ['skip rest', 'miss reps', 'reopen'] },
  'beside a cross-lift': { ...deload, blocks: [squat], upTo: { supplemental: SUPPLEMENTAL_SETS, warmups: 0, cross: 2 }, also: ['skip rest'] },
  // Only SKIP: `walk-saving` has the other taps.
  'while a set is being saved': {
    ...deload, blocks: [squat], upTo: { supplemental: 0, warmups: 0, cross: 1, afterFailure: 0 }, also: ['skip rest'], whileSaving: () => true, second: 'SKIP REST',
  },
}
if (FULL) PLANS['after a set that was not saved'] = {
  ...deload, blocks: [squat], upTo: { supplemental: 1, warmups: 0, cross: 1, afterFailure: 1 }, also: ['skip rest', 'fail'],
}

it.each(Object.entries(PLANS))('%s: every action in every state', async (_, plan) => {
  expect(await walk(workoutRules(plan), workoutPage(plan))).toBeGreaterThan(50)
}, 1_800_000)
