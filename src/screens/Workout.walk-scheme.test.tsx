import { expect, it, vi } from 'vitest'
import { FULL } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'
import { persistWorkout, workoutPage } from '../test/workout-page'
import { workoutRules, type Plan } from '../test/workout-rules'

// The supplemental scheme changed in Settings, at any point of a workout and back again. Sets done
// under the first one used to vanish from the page, and the undo button with them.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original(), 2))
persistWorkout()
settleAfterEach()

const week1 = { week: 1, supplementalWeek: 1, supplemental: 2 } as const
const deload = { week: 4, supplementalWeek: 4, supplemental: 2 } as const
const PLANS: Record<string, Plan> = {
  'between the sets': { ...week1, upTo: { supplemental: FULL ? 4 : 3, warmups: 0 }, also: FULL ? ['another scheme', 'change', 'reopen'] : ['another scheme', 'change'] },
  'after a set that was not saved': { ...deload, upTo: { supplemental: FULL ? 3 : 2, warmups: 0, afterFailure: FULL ? 2 : 1 }, also: ['another scheme', 'fail'] },
  'while a set is being saved': {
    ...deload, upTo: { supplemental: FULL ? 3 : 2, warmups: 0, afterFailure: 0 }, also: ['another scheme'],
    whileSaving: state => FULL || state.current === 'supplemental 2',
  },
}

it.each(Object.entries(PLANS))('%s: every action in every state', async (_, plan) => {
  expect(await walk(workoutRules(plan), workoutPage(plan))).toBeGreaterThan(50)
}, 1_800_000)
