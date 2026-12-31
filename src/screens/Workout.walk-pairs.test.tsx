import { expect, it, vi } from 'vitest'
import { SUPPLEMENTAL_SETS } from '../test/short-plan'
import { settleAfterEach, walkPairs } from '../test/walk'
import { persistWorkout, workoutPage } from '../test/workout-page'
import { kindOf, workoutRules, type Plan } from '../test/workout-rules'

// Everything the workout screen has, right after everything it can follow. The other walks go
// deeper with less in them, and could miss what two of their subjects do to each other.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original()))
persistWorkout()
settleAfterEach()

const plan: Plan = {
  week: 1, supplementalWeek: 1, supplemental: SUPPLEMENTAL_SETS, blocks: [{ liftId: 2, name: 'Squat', sets: 2, weight: 195, reps: 5 }],
  upTo: { supplemental: SUPPLEMENTAL_SETS + 1, warmups: 1, takenBack: [2], cross: 2, afterFailure: 1 },
  also: ['another scheme', 'change', 'dial', 'fail', 'finish', 'reopen', 'skip rest'],
}
/** A new action or a new limit on one changes this. */
const PAIRS = 672

it('every action right after every other', async () => {
  expect(await walkPairs(workoutRules(plan), workoutPage(plan), kindOf, PAIRS)).toBe(PAIRS)
}, 1_800_000)
