import { test, expect } from './fixtures'
import type { Locator, Page } from 'playwright/test'
import { advanceToAmrap, completeSetupWizard, logSet, roomUnderLog, startWorkout } from './helpers'

// An iPhone 13 mini, the narrowest phone this is used on. Layout is the one
// thing jsdom cannot check, so these read real boxes from a real build.
test.use({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })

// A text-xs line is 16px; anything past this has wrapped onto a second one.
const ONE_LINE = 24

async function box(locator: Locator) {
  const b = await locator.boundingBox()
  if (!b) throw new Error('not rendered')
  return b
}

async function renameLift(page: Page, from: string, to: string) {
  const row = page.locator('div.py-1').filter({ has: page.getByText(from, { exact: true }) })
  await row.getByRole('button', { name: 'rename' }).click()
  await page.locator('input[type="text"]').first().fill(to)
  await page.getByRole('button', { name: 'SAVE' }).click()
  await expect(page.getByText(to, { exact: true })).toBeVisible()
}

/** On the setup wizard's first step, or the lift list in Settings. */
async function addCrossBlock(page: Page, lift: string, movement: string) {
  const row = page.locator('div.py-1').filter({ has: page.getByText(lift, { exact: true }) })
  await row.getByRole('button', { name: 'advanced' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByRole('radio', { name: movement.toUpperCase(), exact: true }).click()
  await modal.getByRole('button', { name: 'ADD BLOCK' }).click()
  await modal.getByRole('button', { name: 'DONE' }).click()
  await expect(modal).toHaveCount(0)
}

test('long lift names keep workout headers whole on a 375px phone', async ({ page }) => {
  const main = 'Close-Grip Paused Bench Press'
  const cross = 'Close-Grip Bench Press'

  await expect(page.getByRole('heading', { name: /STEP 1/ })).toBeVisible()
  await renameLift(page, 'OHP', main)
  await renameLift(page, 'Bench', cross)
  await addCrossBlock(page, main, cross)

  await page.getByRole('button', { name: 'NEXT' }).click()
  for (const name of [main, 'Deadlift', cross, 'Squat']) {
    const stepper = page.getByTestId(`stepper-tm-${name.toLowerCase().replace(/\s+/g, '-')}`)
    await stepper.getByTestId('stepper-input').fill('135')
    await stepper.getByTestId('stepper-input').press('Enter')
  }
  await page.getByRole('button', { name: 'START TRAINING' }).click()
  await page.getByRole('button', { name: 'START WORKOUT' }).click()
  await expect(page.getByRole('button', { name: 'FINISH' })).toBeVisible()

  // The name gives way, not the week: it used to run the suffix off the edge
  // of the header, clipped. Measured on the text itself, whatever holds it.
  const header = page.getByRole('button', { name: /^View history for/ })
  const weekRight = await header.evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const at = n.textContent!.indexOf('WEEK 1')
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(n, at)
      range.setEnd(n, at + 'WEEK 1'.length)
      return range.getBoundingClientRect().right
    }
    return Infinity
  })
  const headerBox = await box(header)
  expect(weekRight).toBeLessThanOrEqual(headerBox.x + headerBox.width)

  // Work the whole cross block so it folds. Its header kept the name, the
  // prescription and "5 sets done" on one line and broke two of them in half.
  const block = page.locator('[data-section^="cross-"]')
  for (let set = 0; set < 5; set++) await block.getByRole('button', { name: 'LOG' }).click()
  const done = block.getByText('5 sets done')
  await expect(done).toBeVisible()
  expect((await box(done)).height).toBeLessThan(ONE_LINE)
  expect((await box(block.getByText('5 × 10 FSL'))).height).toBeLessThan(ONE_LINE)

  // A sheet's "← BACK" gave way beside its title rule and broke over two lines.
  await page.getByRole('button', { name: '+ ADD EXTRA ASSISTANCE' }).click()
  const back = page.getByRole('dialog').getByRole('button', { name: '← BACK' })
  // The button is a 44px target whatever its text does, so measure the text.
  const textHeight = await back.evaluate(el => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect().height
  })
  expect(textHeight).toBeLessThan(ONE_LINE)
})

// The document never scrolls; <main> does (COMMON_MISTAKES #13). On iOS 27 a
// zero-height visual viewport let the layout viewport lag the page by up to a
// screen, and with the document as the scroller every fixed bar rode along.
// The browsers here report a real viewport, so this cannot reproduce that. It
// guards the layout that makes it harmless.
test('screens scroll inside main, never the document, and open at the top', async ({ page }) => {
  await completeSetupWizard(page)
  const scroll = () => page.evaluate(() => ({
    doc: scrollY,
    room: document.documentElement.scrollHeight - innerHeight,
    main: document.querySelector('main')!.scrollTop,
  }))

  // Settings is the longest screen. Reaching a control near its end moves
  // <main> and nothing else, and the nav stays on the bottom edge.
  await page.getByRole('link', { name: 'SETTINGS' }).click()
  await page.getByRole('button', { name: 'Start recording' }).scrollIntoViewIfNeeded()
  const settings = await scroll()
  expect(settings.doc).toBe(0)
  expect(settings.room).toBeLessThanOrEqual(0)
  expect(settings.main).toBeGreaterThan(0)
  const nav = await box(page.locator('[data-layout-anchor="bottom-nav"]'))
  expect(nav.y + nav.height).toBeCloseTo(812, 0)

  // A screen opens at its top. The router resets the window's scroll, which
  // never moves now, so the shell resets <main>'s. Without that, Settings
  // (already loaded, so no fallback in between) opened where Workout was left.
  await page.getByRole('link', { name: 'TODAY' }).click()
  await startWorkout(page)
  await page.getByPlaceholder('session notes...').scrollIntoViewIfNeeded()
  expect((await scroll()).main).toBeGreaterThan(0)
  await page.getByRole('link', { name: 'SETTINGS' }).click()
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeAttached()
  expect(await scroll()).toEqual({ doc: 0, room: 0, main: 0 })
})

// The rest starts once the set is saved, after the next row was put in place, and
// the bar it adds covered that row's LOG. The smallest phone has the least to spare.
test('the next set can be logged without scrolling while a rest runs', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await completeSetupWizard(page)
  await startWorkout(page)
  await logSet(page, 5)
  expect(await roomUnderLog(page)).toBeGreaterThanOrEqual(0)
})

// The lift's next set is centered above the rest bar. A cross-lift and an exercise keep their
// place on the page instead, so a LOG tapped just above the bar left the next one under it.
test.describe('the next LOG is not left under the rest bar', () => {
  test.use({ viewport: { width: 320, height: 568 } })

  const LOG = { name: 'LOG', exact: true } as const

  /** The next LOG has the least room there. The page may still be filling up, so it takes a few tries. */
  async function logJustAboveBar(page: Page, block: Locator) {
    const log = block.getByRole('button', LOG)
    await expect.poll(async () => {
      const [l, b] = [await box(log), await box(page.locator('[data-layout-anchor="session-bar"]'))]
      const above = b.y - l.y - l.height
      await page.evaluate(top => document.querySelector('main')!.scrollBy({ top, behavior: 'instant' }), 4 - above)
      return Math.round(above)
    }, { intervals: [200], message: 'LOG is just above the bar' }).toBe(4)
    await log.click()
  }

  test('in a cross-lift', async ({ page }) => {
    await addCrossBlock(page, 'OHP', 'Bench')
    await completeSetupWizard(page)
    await startWorkout(page)
    const block = page.locator('[data-section^="cross-"]')
    await logJustAboveBar(page, block)
    expect(await roomUnderLog(page, block)).toBeGreaterThanOrEqual(0)
  })

  test('in an exercise', async ({ page }) => {
    await completeSetupWizard(page)
    await startWorkout(page)
    await page.getByRole('button', { name: '+ CHOOSE PUSH' }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^Dips/i }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'SAVE' }).click()
    const block = page.locator('[data-section="assist-push"]')
    await logJustAboveBar(page, block)
    expect(await roomUnderLog(page, block)).toBeGreaterThanOrEqual(0)
  })

  // Its LOG comes further down the page with every set that is done.
  test('when the lift is done and hands over to a cross-lift that is under way', async ({ page }) => {
    await addCrossBlock(page, 'OHP', 'Bench')
    await completeSetupWizard(page)
    await startWorkout(page)
    const block = page.locator('[data-section^="cross-"]')
    const lift = page.locator('[data-section="main"], [data-section="supplemental"]')
    const skipRest = page.getByRole('button', { name: 'SKIP REST' })
    const logSets = async (where: Locator, sets: number) => {
      for (let set = 1; set <= sets; set++) {
        await where.getByRole('button', LOG).click()
        await expect(skipRest).toBeVisible()
        if (set < sets) await skipRest.click()
      }
    }
    await logSets(block, 4)
    await skipRest.click()
    await page.getByRole('button', { name: 'SKIP REMAINING WARMUPS' }).click()
    await logSets(lift, 8)
    await expect(lift.getByRole('button', LOG)).toHaveCount(0)
    expect(await roomUnderLog(page, block)).toBeGreaterThanOrEqual(0)
  })
})

// Two things could make it: a line for what the bell says, and "+0:01" being a digit
// wider than "0:01", which wraps the buttons. Either puts the bar over LOG at the
// moment the next set is due.
test('the rest bar grows no taller when a bell rings', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await completeSetupWizard(page)
  await startWorkout(page)
  await logSet(page, 5)
  const bar = page.locator('[data-layout-anchor="session-bar"]')
  const resting = await box(bar)

  // The first bell is 90 seconds in. Come back 88 seconds later.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('workout-store')!)
    saved.state.restStartedAt -= 88_000
    localStorage.setItem('workout-store', JSON.stringify(saved))
  })
  await page.reload()
  await expect(bar.getByText('FIRST BELL — GO IF READY')).toBeVisible()
  await expect(page.getByTestId('rest-timer-display')).toHaveText(/^\+/)
  expect((await box(bar)).height).toBeLessThanOrEqual(resting.height)
})

// A weight that gains a decimal took the room REMOVE stood in. That went to a line of
// its own, and the steppers went down 32px between one tap on "+" and the next.
test('dialling the weight of an added set leaves its steppers where they are', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await completeSetupWizard(page)
  await startWorkout(page)
  await advanceToAmrap(page)
  await logSet(page, 5)
  await page.getByRole('button', { name: '+ JOKER SET' }).click()
  const joker = page.locator('[data-section="joker"]')
  await expect(joker.getByRole('button', { name: 'Remove joker set 1' })).toBeVisible()
  const stepperTop = () => joker.locator('.panel').evaluate(panel =>
    panel.querySelector('[data-testid="stepper-weight"]')!.getBoundingClientRect().top - panel.getBoundingClientRect().top)

  const before = await stepperTop()
  await joker.getByRole('button', { name: 'Increase weight' }).click()
  await expect(joker.getByTestId('active-weight')).toHaveText('87.5lb')
  expect(await stepperTop()).toBeCloseTo(before, 0)
})

// Safari's own bars leave 629px of this phone's 812.
test('START WORKOUT is on the first screen of Today', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 629 })
  await completeSetupWizard(page)
  const start = await box(page.getByRole('button', { name: 'START WORKOUT' }))
  const nav = await box(page.locator('[data-layout-anchor="bottom-nav"]'))
  expect(start.y + start.height).toBeLessThanOrEqual(nav.y)
})

test('a message during a rest stays clear of the bottom bar', async ({ page }) => {
  await completeSetupWizard(page)
  await startWorkout(page)
  await advanceToAmrap(page)
  await logSet(page, 8)
  const toast = page.getByRole('region', { name: 'Messages' }).getByText(/E1RM/i)
  await expect(toast).toBeVisible()
  await expect.poll(async () => {
    const message = await toast.boundingBox()
    const bar = await page.locator('[data-layout-anchor="session-bar"]').boundingBox()
    return message && bar ? message.y + message.height <= bar.y : false
  }).toBe(true)
})
