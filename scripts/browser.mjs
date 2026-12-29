// Every browser run started by hand goes through here, into the pinned Playwright image, so this
// machine needs no browser of its own:
//
//   pnpm test:e2e [playwright args]   the E2E suite, on a build made in the container
//   pnpm smoke [--dist DIR]           the production smoke (needs dist/)
//   pnpm verify:sw                    builds, then scripts/verify-notify-hardening.js
//   pnpm icons                        scripts/generate-icons.mjs, written to public/
//   pnpm browser:check                is the machine that runs the container ready?
//
// The container runs on another machine over SSH (web-harness's WEB_HARNESS_REMOTE) when this clone
// names one, and in this machine's Docker otherwise:
//
//   git config training-log.browserHost user@host     every worktree of this clone
//   TRAINING_LOG_BROWSER_HOST=local pnpm smoke        one run on this machine's Docker instead
//
// CI never comes here: its jobs call Playwright and web-harness directly (.github/workflows/ci.yml).
import { spawn, spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Where the container runs and what it may use. A remote's cores are assumed to be many and slow, so
 * the suite gets more cores than workers there; tests have 30 seconds each. Here web-harness's own
 * bounds hold: one worker, and the memory this machine can spare.
 */
export function browserPlace(env = process.env, configured = '') {
  const host = env.TRAINING_LOG_BROWSER_HOST || configured || 'local'
  if (host === 'local') return { host: null, workers: 1, env: { WEB_HARNESS_REMOTE: '' } }
  return {
    host,
    workers: 6,
    env: {
      WEB_HARNESS_REMOTE: host,
      WEB_HARNESS_E2E_MEMORY: env.WEB_HARNESS_E2E_MEMORY ?? '8g',
      WEB_HARNESS_E2E_CPUS: env.WEB_HARNESS_E2E_CPUS ?? '8',
    },
  }
}

/** The caller's own --workers wins. */
export const withWorkers = (args, workers) =>
  args.some((arg) => /^(--workers|-j)(=|$)/.test(arg)) ? args : [`--workers=${workers}`, ...args]

const configuredHost = () =>
  spawnSync('git', ['config', '--get', 'training-log.browserHost'], { cwd: root, encoding: 'utf8' }).stdout?.trim()

/** Resolves to the exit status. An interrupt is the child's to handle: it has a container to remove. */
function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })
    // Ctrl-C already reaches the child, which shares the terminal; SIGTERM reaches only this process.
    const wait = () => {}
    const pass = () => child.kill('SIGTERM')
    process.on('SIGINT', wait).on('SIGTERM', pass)
    child.once('error', reject)
    child.once('close', (code) => {
      process.off('SIGINT', wait).off('SIGTERM', pass)
      resolve(code ?? 1)
    })
  })
}

async function main([mode, ...args]) {
  const place = browserPlace(process.env, configuredHost())
  const harness = (...words) => run(path.join(root, 'node_modules/.bin/web-harness'), words, place.env)
  // A project script inside the container, as the one test playwright.scripts.config.ts selects.
  // A repeated --config replaces the suite's own.
  const script = (title, ...words) =>
    harness('e2e', ...words, '--workers=1', '--config=playwright.scripts.config.ts', `--grep=${title}`)

  const modes = {
    check: () => 0,
    e2e: () => harness('e2e', ...withWorkers(args, place.workers)),
    smoke: () => harness('smoke', '--container', ...args),
    'verify-sw': async () => (await run('pnpm', ['build'])) || script('verify-sw', '--prebuilt', 'dist'),
    icons: async () => (await script('icons')) || writeIcons(),
  }
  if (!Object.hasOwn(modes, mode)) throw new Error(`Usage: browser.mjs ${Object.keys(modes).join('|')} [args...]`)

  // Seconds, before a build or a copy that would be wasted.
  if (await harness('e2e', '--check')) {
    console.error(
      place.host
        ? `\n${place.host} is not ready for a browser run (see above). To use this machine's Docker instead:\n` +
            `  TRAINING_LOG_BROWSER_HOST=local pnpm ${process.env.npm_lifecycle_event ?? mode}`
        : "\nThis machine's Docker is not ready for a browser run (see above).",
    )
    return 1
  }
  return modes[mode]()
}

/** The container's files stay there; the rendered icons come back as attachments in the results. */
async function writeIcons() {
  const report = JSON.parse(await readFile(path.join(root, 'e2e-results.json'), 'utf8'))
  const tests = report.suites.flatMap((suite) => suite.specs).flatMap((spec) => spec.tests)
  const icons = tests.flatMap((test) => test.results.at(-1).attachments).filter((a) => a.contentType === 'image/png')
  if (!icons.length) throw new Error('No icons came back from the container.')
  for (const { name, body } of icons) {
    await writeFile(path.join(root, 'public', path.basename(name)), Buffer.from(body, 'base64'))
    console.log(`wrote public/${path.basename(name)}`)
  }
  return 0
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
