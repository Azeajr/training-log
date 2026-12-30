import { test, expect } from './fixtures'
import { completeSetupWizard } from './helpers'

test.describe('first run', () => {
  test('shows setup wizard on fresh DB', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /STEP 1/ })).toBeVisible()
    await expect(page.getByText('OHP')).toBeVisible()
    await expect(page.getByText('BENCH')).toBeVisible()
    await expect(page.getByText('SQUAT')).toBeVisible()
    await expect(page.getByText('DEADLIFT')).toBeVisible()
  })

  // Two steps, not three: the roster step and the training-max step, and the
  // latter carries START TRAINING itself. The spec still clicked a second NEXT
  // and waited for a STEP 3 heading that has not existed since the wizard was
  // reshaped — the helper was updated and this was not (F85).
  test('setup wizard navigates through both steps', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /STEP 1/ })).toBeVisible()
    await page.getByRole('button', { name: 'NEXT' }).click()
    await expect(page.getByRole('heading', { name: /STEP 2/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'START TRAINING' })).toBeVisible()
  })

  test('after setup lands on Today with WEEK 1', async ({ page }) => {
    await completeSetupWizard(page)
    await expect(page.getByText('WEEK 1')).toBeVisible()
    await expect(page.getByRole('radio', { name: /^OHP/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'START WORKOUT' })).toBeVisible()
  })

  test('second visit without refresh skips setup wizard', async ({ page }) => {
    await completeSetupWizard(page)
    await page.reload()
    await expect(page.getByText('WEEK 1')).toBeVisible()
    await expect(page.getByRole('heading', { name: /STEP 1/ })).not.toBeVisible()
  })
})

// On the production build, which is the point: the build rewrites `light-dark()` into
// variables that nothing here sets, so a glow written that way shows in development only.
test.describe('the build keeps the look', () => {
  test('the main action glows on a dark theme and not on a light one', async ({ page }) => {
    await completeSetupWizard(page)
    const main = page.getByRole('navigation', { name: 'Main' })
    const start = page.getByRole('button', { name: 'START WORKOUT' })
    /** Opacity of its shadow, 0 when it has none. */
    const glow = () => start.evaluate(el => Number(/\/ ([\d.]+)\)/.exec(getComputedStyle(el).boxShadow)?.[1] ?? 0))
    expect(await glow()).toBeGreaterThan(0)

    await main.getByRole('link', { name: 'SETTINGS' }).click()
    await page.getByRole('radio', { name: 'OLED Light', exact: true }).click()
    await main.getByRole('link', { name: 'TODAY' }).click()
    await expect(start).toBeVisible()
    expect(await glow()).toBe(0)
  })
})

test.describe('screens', () => {
  test('each has its own title and heading, and a new one takes focus', async ({ page }) => {
    await completeSetupWizard(page)
    await expect(page).toHaveTitle('Today | Training Log')
    for (const name of ['History', 'Settings', 'Today']) {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click()
      await expect(page).toHaveTitle(`${name} | Training Log`)
      await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeFocused()
    }
  })
})
