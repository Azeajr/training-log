import { expect, it, vi } from 'vitest'
import { assistancePage, assistanceRules, type AssistancePlan } from '../test/assistance-walk'
import { ASSISTANCE_SETS, FULL } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'
import { persistWorkout } from '../test/workout-page'

// Everything an assistance card can go through. A swap used to keep the numbers of the exercise
// that left, so Flyes prescribed at 30lb were logged at the 60lb of Dips.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original()))
persistWorkout()
settleAfterEach()

const PLANS: Record<string, AssistancePlan> = {
  'one card': { exercises: { Dips: 60 }, sets: ASSISTANCE_SETS, upTo: ASSISTANCE_SETS + 1, also: ['change', 'dial', 'reopen', 'skip rest'] },
  'two that change places': { exercises: { Dips: 60, Flyes: 30 }, sets: 1, upTo: 1, also: ['dial'] },
}
if (FULL) PLANS['two that change places'] = { exercises: { Dips: 60, Flyes: 30 }, sets: ASSISTANCE_SETS, upTo: ASSISTANCE_SETS + 1, also: [] }

it.each(Object.entries(PLANS))('%s: every action in every state', async (_, plan) => {
  expect(await walk(assistanceRules(plan), assistancePage(plan))).toBeGreaterThan(50)
}, 1_800_000)
