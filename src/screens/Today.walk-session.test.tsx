import { expect, it } from 'vitest'
import { kindOf, sessionPage, sessionRules, type SessionPlan } from '../test/session-walk'
import { FULL } from '../test/short-plan'
import { settleAfterEach, walk, walkPairs } from '../test/walk'

// A workout from START to its end, in every way there is, and on a phone that lost its own copy.
settleAfterEach()

const plan: SessionPlan = { weeks: 1, attempts: 2, sets: 1, also: ['fail', 'lose'] }
/** A new action or a new limit on one changes this. */
const PAIRS = 283

it('every action right after every other', async () => {
  expect(await walkPairs(sessionRules(plan), sessionPage(), kindOf, PAIRS)).toBe(PAIRS)
}, 1_800_000)

if (FULL) it('every action in every state', async () => {
  expect(await walk(sessionRules(plan), sessionPage())).toBeGreaterThan(1000)
}, 1_800_000)
