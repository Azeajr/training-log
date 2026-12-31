import { expect, it } from 'vitest'
import { persistPtRuns, ptPage, ptRules, type PtPlan } from '../test/pt-walk'
import { FULL } from '../test/short-plan'
import { settleAfterEach, walk, walkPairs } from '../test/walk'

// Everything a PT run can go through, from START to FINISH, and what becomes of it when its routine
// is put away.
persistPtRuns()
settleAfterEach()

const one: PtPlan = { routines: { Knee: 2 }, upTo: { sets: 2, finished: 1 }, also: ['archive', 'fail', 'set list', 'together'] }
const two: PtPlan = { routines: { Knee: 1, Hip: 1 }, upTo: { sets: 1, finished: 2 }, also: ['archive', 'together'] }

/** How many pairs there are. A new action or a new limit on one changes this. */
it.each([['one routine', one, 377], ['two routines', two, 223]] as const)('%s: every action right after every other', async (_, plan, pairs) => {
  expect(await walkPairs(ptRules(plan), ptPage(plan), action => action, pairs)).toBe(pairs)
}, 1_800_000)

if (FULL) it.each([['one routine', one], ['two routines', two]] as const)('%s: every action in every state', async (_, plan) => {
  expect(await walk(ptRules(plan), ptPage(plan))).toBeGreaterThan(1000)
}, 1_800_000)
