import { expect, it, vi } from 'vitest'
import { FULL, SUPPLEMENTAL_SETS } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'
import { persistWorkout, workoutPage } from '../test/workout-page'
import { workoutRules, type Plan } from '../test/workout-rules'

// A cross-lift block goes its own way beside the lift. What one of them does must not reach the
// other, and that includes a weight that was dialled in and not logged yet.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original()))
persistWorkout()
settleAfterEach()

const squat = { liftId: 2, name: 'Squat', sets: 2, reps: 5 }
const PLANS: Record<string, Plan> = {
  'beside a working week': {
    week: 1, supplementalWeek: 1, supplemental: SUPPLEMENTAL_SETS, blocks: [{ ...squat, weight: 195 }],
    upTo: FULL ? { supplemental: 2, warmups: 0, takenBack: [2], cross: 2 } : { supplemental: 1, warmups: 0, cross: 1 },
    also: FULL ? ['change', 'dial', 'reopen'] : ['change', 'dial'],
  },
  'beside a deload': {
    week: 4, supplementalWeek: 4, supplemental: SUPPLEMENTAL_SETS, blocks: [{ ...squat, weight: 120 }],
    upTo: { supplemental: SUPPLEMENTAL_SETS, warmups: 0, cross: 2 }, also: ['change', 'dial'],
  },
}

it.each(Object.entries(PLANS))('%s: every action in every state', async (_, plan) => {
  expect(await walk(workoutRules(plan), workoutPage(plan))).toBeGreaterThan(50)
}, 1_800_000)
