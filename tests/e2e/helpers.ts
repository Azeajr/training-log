import { type Locator, type Page, expect } from 'playwright/test'

/**
 * A clean install for this test.
 *
 * This used to call `window.__e2eResetDb`, which is defined behind
 * `import.meta.env.DEV` — so the suite was structurally bound to the dev server
 * and hung against a production build. Exposing that hook in production was not
 * the answer either: it is a destructive global.
 *
 * Playwright gives every test its own browser context, and a context has its own
 * storage partition — fresh OPFS, fresh localStorage, fresh service worker. That
 * is already a clean install, and it is what `scripts/verify-notify-hardening.js`
 * relies on for exactly the same reason. So all this does is open the app.
 *
 * It used to clear localStorage and reload as well. There was nothing to clear,
 * and the reload cancelled the SQLite worker mid-download, which Chromium
 * reports as a failed request and the fault policy fails the test for.
 */
export async function freshStart(page: Page) {
  await page.goto('/')
}

async function fillStepper(locator: Locator, value: number) {
  const input = locator.getByTestId('stepper-input')
  await input.fill(String(value))
  await input.press('Enter')
}

const TM_LIFT_NAMES = ['ohp', 'deadlift', 'bench', 'squat']

export async function completeSetupWizard(page: Page, tms = [95, 95, 135, 135]) {
  // Step 1: lift roster — just advance. The first start on a busy machine can take a while.
  await expect(page.getByRole('heading', { name: /STEP 1/ })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'NEXT' }).click()

  // Step 2: training maxes
  await expect(page.getByRole('heading', { name: /STEP 2/ })).toBeVisible()
  for (let i = 0; i < tms.length; i++) {
    await fillStepper(page.getByTestId(`stepper-tm-${TM_LIFT_NAMES[i]}`), tms[i] ?? 100)
  }
  // Step 2 is also the review; onboarding no longer has a read-only step 3.
  await page.getByRole('button', { name: 'START TRAINING' }).click()
  await expect(page.getByText('WEEK 1')).toBeVisible()
}

export async function startWorkout(page: Page) {
  await page.getByRole('button', { name: 'START WORKOUT' }).click()
  await expect(page.getByRole('button', { name: /^(FINISH|COMPLETE SESSION)$/ })).toBeVisible()
  // The rest timer's worker starts a moment after the screen. A test that leaves in that
  // moment cancels its download, which counts as a failed request.
  await expect.poll(() => page.workers().some(worker => worker.url().includes('timer.worker')),
    { message: 'the rest timer has its worker' }).toBe(true)
}

export async function logSet(page: Page, reps: number) {
  await fillStepper(page.getByTestId('stepper-reps'), reps)
  await page.getByRole('button', { name: 'LOG' }).click()
  await expect(page.getByRole('button', { name: 'SKIP REST' })).toBeVisible()
}

/**
 * How far the next set's LOG clears the rest bar; negative if any of it is hidden.
 * The first one on the page, or in `block`.
 *
 * Read once the page has stopped moving. LOG passes through plain sight on its way
 * to wherever it ends up, so a check that settles for the first good frame passes
 * on a page that goes on to cover it.
 */
export async function roomUnderLog(page: Page, block: Page | Locator = page) {
  await expect(page.getByRole('button', { name: 'SKIP REST' })).toBeVisible()
  const log = block.getByRole('button', { name: 'LOG', exact: true }).first()
  const bar = page.locator('[data-layout-anchor="session-bar"]')
  let room = NaN
  await expect.poll(async () => {
    const [l, b] = [await log.boundingBox(), await bar.boundingBox()]
    if (!l || !b) return false
    const before = room
    room = Math.min(l.y, b.y - (l.y + l.height))
    return room === before
  }, { intervals: [300], message: 'the page stops moving' }).toBe(true)
  return room
}

export async function getWorkoutState(page: Page) {
  return page.evaluate(() => {
    const stored = localStorage.getItem('workout-store')
    return stored ? (JSON.parse(stored).state as Record<string, unknown>) : null
  })
}

// Logs all 3 warmup sets and dismisses rest after each — leaves cursor at the
// first main set.
export async function advanceThroughWarmups(page: Page) {
  await logSet(page, 5)
  await page.getByRole('button', { name: 'SKIP REST' }).click()
  await logSet(page, 5)
  await page.getByRole('button', { name: 'SKIP REST' }).click()
  await logSet(page, 3)
  await page.getByRole('button', { name: 'SKIP REST' }).click()
}

// Advances through 3 warmups + 2 main sets to reach the AMRAP set.
// With TM=95 / OHP week 1: warmups 45/50/55lb, main 60/70/80(AMRAP)lb.
export async function advanceToAmrap(page: Page) {
  await advanceThroughWarmups(page)
  await logSet(page, 5)  // main set 1
  await page.getByRole('button', { name: 'SKIP REST' }).click()
  await logSet(page, 5)  // main set 2
  await page.getByRole('button', { name: 'SKIP REST' }).click()
}
