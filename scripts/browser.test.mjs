import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { browserPlace, withWorkers } from './browser.mjs'

test('the container runs on this machine unless the clone or the run names a host', () => {
  expect(browserPlace({})).toMatchObject({ host: null, workers: 1, env: { WEB_HARNESS_REMOTE: '' } })
  expect(browserPlace({}, 'me@box')).toMatchObject({ host: 'me@box', env: { WEB_HARNESS_REMOTE: 'me@box' } })
  expect(browserPlace({ TRAINING_LOG_BROWSER_HOST: 'me@other' }, 'me@box').host).toBe('me@other')
})

test('local overrides the configured host, and an inherited WEB_HARNESS_REMOTE', () => {
  const place = browserPlace({ TRAINING_LOG_BROWSER_HOST: 'local', WEB_HARNESS_REMOTE: 'me@box' }, 'me@box')
  expect(place).toMatchObject({ host: null, env: { WEB_HARNESS_REMOTE: '' } })
})

test("the caller's worker count wins", () => {
  expect(withWorkers(['a.spec.ts'], 6)).toEqual(['--workers=6', 'a.spec.ts'])
  expect(withWorkers(['--workers=2'], 6)).toEqual(['--workers=2'])
  expect(withWorkers(['-j', '2'], 6)).toEqual(['-j', '2'])
})

test('CI runs its browsers on its own runners, not through browser.mjs', async () => {
  const [workflow, pkg] = await Promise.all(
    ['.github/workflows/ci.yml', 'package.json'].map((file) => readFile(file, 'utf8')),
  )
  const viaBrowser = Object.entries(JSON.parse(pkg).scripts)
    .filter(([, command]) => command.includes('browser.mjs'))
    .map(([name]) => name)
  expect(viaBrowser).toContain('smoke')
  const called = [...workflow.matchAll(/pnpm (?:run )?([\w:-]+)/g)].map((match) => match[1])
  expect(called.filter((name) => viaBrowser.includes(name))).toEqual([])
  expect(workflow).not.toContain('browser.mjs')
})
