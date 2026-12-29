// Project scripts that need a browser but are not E2E tests, wrapped as Playwright tests so that
// `web-harness e2e` can run them in its container (scripts/browser.mjs selects one by title).
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'playwright/test'

/** Run a script to the end and show what it printed, passed or not. */
const node = (script) =>
  new Promise((resolve, reject) => {
    execFile(process.execPath, [script], (error, stdout, stderr) => {
      console.log(stdout + stderr)
      if (error) reject(new Error(`${script} exited with ${error.code ?? error.signal}`))
      else resolve(stdout)
    })
  })

test('verify-sw', () => node('scripts/verify-notify-hardening.js'))

test('icons', async () => {
  const written = await node('scripts/generate-icons.mjs')
  for (const [, name] of written.matchAll(/^wrote public\/(\S+)/gm))
    await test.info().attach(name, { body: await readFile(`public/${name}`), contentType: 'image/png' })
})
