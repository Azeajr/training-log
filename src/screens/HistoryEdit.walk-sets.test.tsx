import { expect, it } from 'vitest'
import { historyEditPage, historyEditRules, type EditPlan } from '../test/history-edit-walk'
import { FULL } from '../test/short-plan'
import { settleAfterEach, walk } from '../test/walk'

// The lift's own sets and its cross-lift's, in EDIT. A set that is missing can be put back or
// added, and it is saved, and what History says about it settled, by SAVE and by nothing else.
settleAfterEach()

const main1 = { block: 'MAIN', number: 1, weight: 130, reps: 5 } as const
const main2 = { block: 'MAIN', number: 2, weight: 150, reps: 5 } as const
const fsl1 = { block: 'FSL', number: 1, weight: 130, reps: 5 } as const

const main3 = { name: 'Main set 3', block: 'MAIN', number: 3, weight: 170, reps: 7 } as const
const changeToMain2 = { name: 'Edit to Main set 2', block: 'MAIN', number: 2, weight: 155, reps: 6 } as const

const PLANS: Record<string, EditPlan> = {
  'sets that failed to save': { sets: [main1, main2], lost: [main3, changeToMain2], change: ['MAIN 2', 'MAIN 3'], addTo: { MAIN: 3 }, also: ['BACK', 'fail'] },
  // The one that is put back leaves a hole for the one that is added by hand.
  'two of three are missing': { sets: [main1], lost: [main3], change: ['MAIN 2'], addTo: { MAIN: 3 }, also: ['BACK'] },
  'a set of every block': { sets: [fsl1], change: ['FSL 2', 'SQUAT 1'], addTo: { FSL: 2, SQUAT: 1, JOKER: 1 }, also: [] },
}
if (FULL) PLANS['a set of every block'] = {
  sets: [main1, main2, fsl1], change: ['MAIN 1', 'FSL 2', 'SQUAT 1', 'JOKER 1'], addTo: { FSL: 2, SQUAT: 1, JOKER: 1 }, also: ['BACK', 'fail'],
}

it.each(Object.entries(PLANS))('%s: every action in every state', async (_, plan) => {
  expect(await walk(historyEditRules(plan), historyEditPage(plan))).toBeGreaterThan(50)
}, 1_800_000)
