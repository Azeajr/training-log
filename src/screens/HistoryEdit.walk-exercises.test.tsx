import { expect, it } from 'vitest'
import { historyEditPage, historyEditRules, type EditPlan } from '../test/history-edit-walk'
import { FULL } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'

// The exercises, in EDIT: swapped, taken away, added and changed, in every order, and then one SAVE.
// Two that changed places used to delete each other's sets.
settleAfterEach()

const plan: EditPlan = {
  cards: [
    { exercise: 'Dips', was: null, sets: [{ weight: 60, reps: 10 }, { weight: 60, reps: 9 }], note: 'old note' },
    { exercise: 'Row', was: null, sets: [{ weight: 90, reps: 12 }], note: '' },
  ],
  exercises: { names: ['Dips', 'Row', 'Plank'], upTo: 3 },
  most: FULL ? 3 : 2,
  also: ['BACK', 'fail'],
}

it(`everything that ${plan.most} taps and a SAVE can come to`, async () => {
  expect(await walk(historyEditRules(plan), historyEditPage(plan))).toBeGreaterThan(300)
}, 1_800_000)
