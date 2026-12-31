import { expect, it, vi } from 'vitest'
import { FULL, SUPPLEMENTAL_SETS } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'
import { persistWorkout, workoutPage } from '../test/workout-page'
import { workoutRules, type Plan } from '../test/workout-rules'

// The database refuses something, in every state, and then anything at all is done before RETRY
// or dismiss. RETRY has to save what its banner names, or not be there.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original()))
persistWorkout()
settleAfterEach()

const week1 = { week: 1, supplementalWeek: 1, supplemental: SUPPLEMENTAL_SETS } as const
const deload = { week: 4, supplementalWeek: 4, supplemental: SUPPLEMENTAL_SETS } as const
const squat = { liftId: 2, name: 'Squat', sets: 2, reps: 5 }
const PLANS: Record<string, Plan> = FULL ? {
  'a working week': { ...week1, upTo: { supplemental: 3, warmups: 0, takenBack: [2], afterFailure: 3 }, also: ['fail', 'reopen'] },
  'with a cross-lift': {
    ...week1, blocks: [{ ...squat, weight: 195 }],
    upTo: { supplemental: 3, warmups: 0, cross: 1, afterFailure: 2 }, also: ['fail', 'change', 'reopen'],
  },
  'with numbers dialled in': {
    ...deload, blocks: [{ ...squat, weight: 120 }], upTo: { supplemental: 2, warmups: 0, cross: 1, afterFailure: 1 }, also: ['fail', 'dial'],
  },
} : {
  'a working week': { ...week1, upTo: { supplemental: 1, warmups: 0, afterFailure: 2 }, also: ['fail', 'reopen'] },
  'with a cross-lift': { ...deload, blocks: [{ ...squat, weight: 120 }], upTo: { supplemental: 1, warmups: 0, cross: 1, afterFailure: 1 }, also: ['fail', 'reopen'] },
  'with changes': { ...deload, upTo: { supplemental: 1, warmups: 0, afterFailure: 1 }, also: ['fail', 'change'] },
  'with numbers dialled in': { ...deload, upTo: { supplemental: 1, warmups: 0, afterFailure: 1 }, also: ['fail', 'dial'] },
}

it.each(Object.entries(PLANS))('%s: every action after something was not saved, in every state', async (_, plan) => {
  expect(await walk(workoutRules(plan), workoutPage(plan))).toBeGreaterThan(50)
}, 1_800_000)
