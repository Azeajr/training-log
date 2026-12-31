import { expect, it } from 'vitest'
import { pastRunPage, pastRunRules, type PastPlan } from '../test/pt-walk'
import { FULL } from '../test/short-plan'
import { settleAfterEach, walk, walkPairs } from '../test/walk'

// A run that is over and gets corrected. An edit is not saved until SAVE CHANGES, and it is still
// there when the run is folded away and opened again.
settleAfterEach()

const plan: PastPlan = { sets: 1, upTo: 2, also: ['delete', 'fail'] }
/** A new action or a new limit on one changes this. */
const PAIRS = 250

it('every action right after every other', async () => {
  expect(await walkPairs(pastRunRules(plan), pastRunPage(plan), action => action, PAIRS)).toBe(PAIRS)
}, 1_800_000)

if (FULL) it('every action in every state, on one set', async () => {
  const less = { ...plan, upTo: 1 }
  expect(await walk(pastRunRules(less), pastRunPage(less))).toBeGreaterThan(1000)
}, 1_800_000)
