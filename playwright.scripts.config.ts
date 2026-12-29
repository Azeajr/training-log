import { defineConfig } from 'playwright/test'

// Not a test suite: scripts/browser.mjs runs the project's other browser scripts through this, in
// the same container as the E2E suite. No retry: these scripts either pass or fail.
export default defineConfig({
  testDir: './scripts',
  testMatch: 'in-container.mjs',
  // verify-notify-hardening.js stops itself after 200 seconds.
  timeout: 240_000,
})
