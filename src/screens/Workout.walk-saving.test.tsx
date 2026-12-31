import { expect, it, vi } from 'vitest'
import { FULL, SUPPLEMENTAL_SETS } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'
import { persistWorkout, workoutPage } from '../test/workout-page'
import { workoutRules, type Plan, type State } from '../test/workout-rules'

// Two taps, the second while the first is still being saved: every pair, with the first one saved
// and with it refused. A tap means the set it was made on. LOG twice used to save a set twice, and
// undoing a set that was then refused took the one before it.
vi.mock('../lib/calc', async original => (await import('../test/short-plan')).shortPlan(await original()))
persistWorkout()
settleAfterEach()

const week1 = { week: 1, supplementalWeek: 1, supplemental: SUPPLEMENTAL_SETS } as const
const deload = { week: 4, supplementalWeek: 4, supplemental: SUPPLEMENTAL_SETS } as const
const squat = { liftId: 2, name: 'Squat', sets: 2, weight: 120, reps: 5 }
const upTo = { supplemental: 1, warmups: 0, afterFailure: 0 }
const twoMainSetsDone = (state: State) => state.logged.length === 2 && state.current === 'main 3'

// On demand in every state. Each time in the ones where it is most likely to go wrong.
const PLANS: Record<string, Plan> = FULL ? {
  'a working week': { ...week1, upTo: { ...upTo, takenBack: [2] }, also: ['change'], whileSaving: () => true },
  'with an added set': { ...week1, upTo: { ...upTo, supplemental: 3 }, also: [], whileSaving: () => true },
  'with a cross-lift': { ...deload, blocks: [squat], upTo: { ...upTo, cross: 1 }, also: ['change'], whileSaving: () => true },
} : {
  'the last main set is next': { ...week1, upTo: { ...upTo, takenBack: [2] }, also: [], whileSaving: twoMainSetsDone },
  'the last main set is next, with changes': { ...deload, upTo, also: ['change'], whileSaving: twoMainSetsDone },
  'a joker waits': { ...week1, upTo: { ...upTo, takenBack: [2] }, also: [], whileSaving: state => state.logged.length === 3 && state.jokerWaits },
  'an added set waits': { ...week1, upTo: { ...upTo, supplemental: 2 }, also: [], whileSaving: state => state.logged.length === 4 && state.extraWaits },
  'a cross-lift is under way': {
    ...deload, blocks: [squat], upTo: { ...upTo, cross: 1 }, also: [],
    whileSaving: state => twoMainSetsDone(state) && state.cross[2].length === 1,
  },
}

it.each(Object.entries(PLANS))('%s: every two taps', async (_, plan) => {
  expect(await walk(workoutRules(plan), workoutPage(plan), { only: action => action.includes('before it is') })).toBeGreaterThan(30)
}, 1_800_000)
