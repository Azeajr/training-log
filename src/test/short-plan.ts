/**
 * How far the walks go. `pnpm test:walk` goes further than every test run can afford.
 *
 * Both use a shorter plan than the app's five supplemental and three assistance sets. Which of
 * them it is makes no difference to any rule, and each one more multiplies the states.
 */
export const FULL = process.env.WALK === 'full'
export const SUPPLEMENTAL_SETS = FULL ? 2 : 1
export const ASSISTANCE_SETS = FULL ? 3 : 1

/** For `vi.mock('../lib/calc')`. */
export const shortPlan = (calc: typeof import('../lib/calc'), supplemental = SUPPLEMENTAL_SETS) => ({
  ...calc,
  ACCESSORY_SETS: ASSISTANCE_SETS,
  calcSupplementalSets: (...args: Parameters<typeof calc.calcSupplementalSets>) => calc.calcSupplementalSets(...args).slice(0, supplemental),
})
