import { test, expect } from './fixtures'
import {
  completeSetupWizard, startWorkout, logSet, getWorkoutState,
  advanceThroughWarmups, advanceToAmrap,
} from './helpers'

test.beforeEach(async ({ page }) => {
  await completeSetupWizard(page)
})

test.describe('workout flow', () => {
  test('START WORKOUT navigates to workout screen', async ({ page }) => {
    await page.getByRole('button', { name: 'START WORKOUT' }).click()
    await expect(page.getByRole('button', { name: /^(FINISH|COMPLETE SESSION)$/ })).toBeVisible()
    await expect(page.getByText('WARM UP')).toBeVisible()
    // `.first()`: the session bar lists its segments by the same labels as the
    // section headings, so a bare getByText is a strict-mode violation now.
    await expect(page.getByText('MAIN').first()).toBeVisible()
  })

  test('active set shows weight and reps steppers and a LOG button', async ({ page }) => {
    await startWorkout(page)
    await expect(page.getByRole('button', { name: 'LOG' })).toBeVisible()
    await expect(
      page.getByTestId('stepper-reps').getByRole('button', { name: /Increase/ })
    ).toBeVisible()
  })

  test('logging a set starts the rest timer', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 10)
    await expect(page.getByRole('button', { name: 'SKIP REST' })).toBeVisible()
  })

  test('SKIP REST dismisses the timer', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 10)
    await page.getByRole('button', { name: 'SKIP REST' }).click()
    await expect(page.getByRole('button', { name: 'SKIP REST' })).not.toBeVisible()
  })

  test('logged set appears as completed row', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 8)
    await expect(page.getByText('× 8')).toBeVisible()
    await expect(page.getByText('done')).toBeVisible()
  })
})

test.describe('session persistence across refresh', () => {
  test('workout screen survives a page reload', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 10)
    await page.reload()
    // Not the finish control: logging a set starts the rest timer, and the
    // timer owns the bottom strip it shares with the session bar, so there is
    // no FINISH button on screen in this state at all. What this test is
    // actually about is that the session survived — the screen and the set.
    await expect(page).toHaveURL(/\/workout/)
    await expect(page.getByText('WARM UP')).toBeVisible()
    await expect(page.getByRole('button', { name: /45lb × 10/ })).toBeVisible()
  })

  test('logged sets are still shown after reload', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 8)
    await page.reload()
    await expect(page.getByText('× 8')).toBeVisible()
    await expect(page.getByText('done')).toBeVisible()
  })

  test('set index position is restored after reload', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 10)
    await page.getByRole('button', { name: 'SKIP REST' }).click()
    await expect(page.getByRole('button', { name: 'LOG' })).toBeVisible()
    await page.reload()
    // Still on next set after reload — LOG button visible again
    await expect(page.getByRole('button', { name: 'LOG' })).toBeVisible()
  })
})

test.describe('rest timer persistence across refresh', () => {
  test('rest timer is still running after reload', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 10)
    await expect(page.getByRole('button', { name: 'SKIP REST' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'SKIP REST' })).toBeVisible()
  })

  test('timer shows elapsed time from original start, not from reload', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 10)

    // Wait for timer to advance past zero (event-driven, no arbitrary sleep)
    await expect(page.getByTestId('rest-timer-display')).not.toHaveText('0:00')
    const restStartedAt = (await getWorkoutState(page))?.restStartedAt

    await page.reload()
    await expect(page.getByRole('button', { name: 'SKIP REST' })).toBeVisible()

    // restStartedAt must be the same original timestamp (not reset on reload)
    expect((await getWorkoutState(page))?.restStartedAt).toBe(restStartedAt)

    // Timer should hydrate from worker and show >= 1 second elapsed
    await expect.poll(async () => {
      const text = await page.getByTestId('rest-timer-display').textContent() ?? ''
      const [, mm, ss] = text.match(/(\d+):(\d+)/) ?? []
      return parseInt(mm ?? '0') * 60 + parseInt(ss ?? '0')
    }).toBeGreaterThanOrEqual(1)
  })
})

// The resume banner is a button, not a link: it runs the same reconciliation
// START does, so it cannot be a plain href (F13).
test.describe('resume banner and abandon dialog', () => {
  test('Today shows resume banner when session is active', async ({ page }) => {
    await startWorkout(page)
    await page.goto('/today')
    await expect(page.getByRole('button', { name: /SESSION IN PROGRESS/ })).toBeVisible()
  })

  test('resume banner navigates to workout', async ({ page }) => {
    await startWorkout(page)
    await page.goto('/today')
    await page.getByRole('button', { name: /SESSION IN PROGRESS/ }).click()
    await expect(page.getByRole('button', { name: /^(FINISH|COMPLETE SESSION)$/ })).toBeVisible()
  })

  test('starting a different lift shows abandon confirm dialog', async ({ page }) => {
    await startWorkout(page) // starts OHP (first lift)
    await page.goto('/today')
    await page.getByRole('radio', { name: 'Deadlift' }).click()
    await page.getByRole('button', { name: 'START WORKOUT' }).click()
    await expect(page.getByText('Abandon OHP session?')).toBeVisible()
    await expect(page.getByRole('button', { name: 'YES' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'CANCEL' })).toBeVisible()
  })

  test('cancel closes the abandon dialog without changing session', async ({ page }) => {
    await startWorkout(page)
    await page.goto('/today')
    await page.getByRole('radio', { name: 'Deadlift' }).click()
    await page.getByRole('button', { name: 'START WORKOUT' }).click()
    await page.getByRole('button', { name: 'CANCEL' }).click()
    await expect(page.getByText('Abandon OHP session?')).not.toBeVisible()
    // Original session still active
    await expect(page.getByRole('button', { name: /SESSION IN PROGRESS/ })).toBeVisible()
  })

  test('START WORKOUT for the same lift resumes without wiping logged sets', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 8)
    await page.getByRole('button', { name: 'SKIP REST' }).click()

    await page.goto('/today')
    await page.getByRole('button', { name: 'START WORKOUT' }).click()

    // Should be back on the workout screen with the logged set still there
    await expect(page.getByRole('button', { name: /^(FINISH|COMPLETE SESSION)$/ })).toBeVisible()
    await expect(page.getByText('× 8')).toBeVisible()
    await expect(page.getByText('done')).toBeVisible()
  })
})

test.describe('joker sets', () => {
  test('joker button absent before AMRAP is logged', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).not.toBeVisible()
  })

  test('joker button appears after AMRAP logged at minimum reps (week 1 = 5)', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).toBeVisible()
  })

  test('joker button absent when AMRAP logged below minimum (4 < 5)', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 4)
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).not.toBeVisible()
  })

  test('joker button shows next weight — 80lb AMRAP → 85lb joker', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)
    await expect(page.getByRole('button', { name: '85lb' })).toBeVisible()
  })

  test('clicking joker button adds a JOKER SETS section with LOG button', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)
    await page.getByRole('button', { name: '+ JOKER SET' }).click()
    await expect(page.getByText('JOKER SETS')).toBeVisible()
    await expect(page.getByRole('button', { name: 'LOG' })).toBeVisible()
  })

  test('joker button hidden while joker set is pending (not yet logged)', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)
    await page.getByRole('button', { name: '+ JOKER SET' }).click()
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).not.toBeVisible()

    // Still pending after a reload. It is in no table yet, only in the saved session.
    await page.reload()
    await expect(page.getByText('JOKER SETS')).toBeVisible()
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).not.toBeVisible()
  })

  test('REMOVE takes a pending joker off again, for good', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)
    await page.getByRole('button', { name: '+ JOKER SET' }).click()
    await page.getByRole('button', { name: 'Remove joker set 1' }).click()
    await expect(page.getByText('JOKER SETS')).not.toBeVisible()
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).toBeVisible()
  })

  test('joker button reappears after joker logged at minimum reps', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)                           // AMRAP
    await page.getByRole('button', { name: '+ JOKER SET' }).click()
    await logSet(page, 5)                           // joker 1
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).toBeVisible()
  })

  test('second joker button shows escalated weight — 85lb joker → 90lb next', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)
    await page.getByRole('button', { name: '+ JOKER SET' }).click()
    await logSet(page, 5)
    await expect(page.getByRole('button', { name: '90lb' })).toBeVisible()
  })

  test('joker button does not reappear after joker logged below minimum', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 5)                           // AMRAP — good
    await page.getByRole('button', { name: '+ JOKER SET' }).click()
    await logSet(page, 4)                           // joker — below week 1 min of 5
    await expect(page.getByRole('button', { name: '+ JOKER SET' })).not.toBeVisible()
  })
})

// Threshold timing (60/90/180/300s nudge & critical phases) is covered by
// restStatus unit tests in src/lib/calc.test.ts. The integration tests below
// verify only that the Workout screen sets the correct restType — the worker-
// driven UI text transitions live in the unit suite to avoid mocking our own
// timer worker.
test.describe('rest type wiring on log', () => {
  const pollRestType = (page: Parameters<typeof logSet>[0]) =>
    expect.poll(async () => (await getWorkoutState(page))?.restType)

  test('last warmup→main keeps the completed-set rest schedule', async ({ page }) => {
    await startWorkout(page)
    await logSet(page, 5)
    await page.getByRole('button', { name: 'SKIP REST' }).click()
    await logSet(page, 5)
    await page.getByRole('button', { name: 'SKIP REST' }).click()
    await logSet(page, 3) // exercise boundary does not change the bell schedule

    await expect.poll(async () => (await getWorkoutState(page))?.isResting).toBe(true)
    await pollRestType(page).toBe('normal')
  })

  test('main→main set sets restType to normal', async ({ page }) => {
    await startWorkout(page)
    await advanceThroughWarmups(page)
    await logSet(page, 5) // main set 1 → main set 2 = normal

    await pollRestType(page).toBe('normal')
  })

  test('successful AMRAP keeps the completed-set rest schedule before FSL', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 6) // 6 >= 5 minimum; next section does not change the schedule

    await pollRestType(page).toBe('normal')
  })

  test('AMRAP below program minimum sets restType to fail', async ({ page }) => {
    await startWorkout(page)
    await advanceToAmrap(page)
    await logSet(page, 3) // 3 < 5 (week 1 minimum)

    await pollRestType(page).toBe('fail')
  })
})

test.describe('session options reachable under the fixed session bar', () => {
  // SessionBar is `fixed` at `bottom-[var(--nav-h)]`, so the page needs bottom
  // padding to clear it. `md:p-8` is emitted after `pb-48` at equal specificity,
  // so the shorthand reset padding-bottom to 2rem at >=48rem and the last ~100px
  // of the page — which is exactly where "session options" lives — went under the
  // bar. Playwright's click actionability catches it: an occluded element fails
  // the hit-target check rather than silently doing nothing.
  for (const [label, width, height] of [['desktop', 1280, 800], ['mobile', 390, 844]] as const) {
    test(`${label}: session options opens SKIP LIFT and EXIT WITHOUT SAVING`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await startWorkout(page)

      const trigger = page.getByRole('button', { name: /session options/ })
      await trigger.scrollIntoViewIfNeeded()
      await trigger.click()

      await expect(page.getByRole('button', { name: 'EXIT WITHOUT SAVING' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'SKIP LIFT' })).toBeVisible()
      await page.getByRole('button', { name: 'EXIT WITHOUT SAVING' }).click()
      await expect(page.getByRole('button', { name: 'EXIT', exact: true })).toBeVisible()
    })
  }
})

// The record of a failed save outlives the workout and the app. So does the way to put it right,
// which History promised and its editor did not have.
test('EDIT in History puts back a set that failed to save', async ({ page }) => {
  await startWorkout(page)
  await page.getByRole('button', { name: 'SKIP REMAINING WARMUPS' }).click()
  await logSet(page, 5)
  await page.getByRole('button', { name: 'FINISH' }).click()
  await page.getByRole('button', { name: 'FINISH WITH 1 LOGGED' }).click()
  await expect(page.getByRole('button', { name: 'START WORKOUT' })).toBeVisible()
  await page.evaluate(() => {
    const set = { type: 'main', setNumber: 3, weight: 80, reps: 6, isAmrap: true, bandLoad: null }
    localStorage.setItem('session-gaps', JSON.stringify({ v: 1, gaps: [{ sessionId: 1, describe: 'Main set 3 · 80lb × 6', at: Date.now(), set }] }))
  })

  await page.goto('/history')
  const failed = page.getByRole('button', { name: /some sets failed to save/ })
  await failed.click()
  await expect(page.getByText('Main set 3 · 80lb × 6')).toBeVisible()
  await page.getByRole('button', { name: 'EDIT →' }).click()
  await page.getByRole('button', { name: 'ADD Main set 3 · 80lb × 6' }).click()
  await page.getByRole('button', { name: 'SAVE CHANGES' }).click()

  await expect(page).toHaveURL(/\/history\?/)
  await page.goto('/history')
  await page.getByRole('button', { name: /OHP/ }).last().click()
  await expect(page.getByText('80lb', { exact: true })).toBeVisible()
  await expect(page.getByText('AMRAP')).toBeVisible()
  await expect(failed).toHaveCount(0)
})
