import { test as base, expect, type Request } from 'playwright/test'
import { createHarnessTest } from '@azeajr/web-harness/playwright'
import harness from '../../harness.config.mjs'
import { freshStart } from './helpers'

// The shared fault guard (web-harness): page errors, console errors, failed or
// erroring same-origin requests and escaped external calls fail a passing
// test — the same policy an agent's harness session is judged by. A test that
// causes a fault on purpose declares it with `allowPageFaults` or
// `expectPageFault`, for that test alone.
const harnessTest = createHarnessTest(base, harness)

export const test = harnessTest.extend<{ _freshDb: void }>({
  // Leaving a page cancels whatever it was still downloading, and Chromium
  // reports each one as a failed request — a fault here, though nothing is
  // wrong. So a navigation first waits for the page it is leaving.
  page: async ({ page, context }, use) => {
    const inFlight = new Set<Request>()
    context.on('request', request => { inFlight.add(request) })
    context.on('requestfinished', request => { inFlight.delete(request) })
    context.on('requestfailed', request => { inFlight.delete(request) })
    const settled = () => expect.poll(() => inFlight.size, { message: 'requests in flight' }).toBe(0)

    const goto = page.goto.bind(page)
    const reload = page.reload.bind(page)
    page.goto = async (...args) => { await settled(); return goto(...args) }
    page.reload = async (...args) => { await settled(); return reload(...args) }
    await use(page)
  },
  // Reset OPFS DB + localStorage before every test so each starts on a fresh
  // setup wizard. Tests that need a completed setup call `completeSetupWizard`
  // themselves in their own beforeEach.
  _freshDb: [async ({ page }, use) => {
    await freshStart(page)
    await use()
  }, { auto: true }],
})

export { expect }
