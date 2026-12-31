# CLAUDE.md

**Quick-start guide for Claude Code**

---

## Project Overview

5/3/1 strength training log — offline-first PWA. Tracks cycles, sessions, sets, cross-lift and
accessory work, and training maxes. Also carries **PT checklists** (`/pt`) — rehab routines ticked
off set by set, on their own tables, feeding none of the training math.

**Tech Stack**: Solid 2 — **not React** (signals, no re-render, no hooks rules), and not Solid 1
either: `node_modules/solid-js/CHEATSHEET.md` is the current API. TypeScript, Vite,
Tailwind 4, Vitest. Package manager is **pnpm**.

**Database**: `@sqlite.org/sqlite-wasm` runs in a Web Worker + OPFS in prod, but in-process under vitest.

**Deployment**: Cloudflare Pages (static, no server), from the `deploy` job in
`.github/workflows/ci.yml`. `checks` runs `pnpm run check:ci` (`lint` + `test:coverage` + `build`)
and uploads `dist/`; `e2e`, `smoke` and `verify-sw` test that artifact, and `walk` runs
`pnpm test:walk` (the workout, PT and History's editor in every order of taps, not in `pnpm test`); `deploy` ships the same
bytes (digest-checked) on `main` once `checks` + `smoke` pass. Note `test:coverage`, not plain
`test` — the coverage thresholds only ever run in CI, which is why their `include` scope matters.
`verdict` is the one required status check and always reports; prose-only changes skip the suites.

**Agent harness**: `harness.config.mjs` + [web-harness](https://github.com/Azeajr/web-harness).
`pnpm harness start` gives an owned dev server and an iPhone 13 Mini WebKit session in Docker;
`run FILE` batches a journey, `state` reads `src/dev/harness.ts` (dev-only, read-only),
`restart` relaunches on the same profile. E2E uses the same fault policy
(`createHarnessTest` in `tests/e2e/fixtures.ts`): a console error fails a passing test.
The `web-harness` skill (`.claude/skills/web-harness`) is the shared how-to; after bumping
web-harness, reinstall it with `pnpm harness skill install`.

**Browser commands**: `test:e2e`, `smoke`, `verify:sw` and `icons` run in a container
(`scripts/browser.mjs`), on the machine named in `git config training-log.browserHost`, else in local
Docker. `TRAINING_LOG_BROWSER_HOST=local` forces local Docker for one run. CI does not use them.

## Gotchas that cost time

- `tsc -p tsconfig.json` checks nothing (the root config is a solution file). Use `pnpm typecheck`.
- Cycle length is a setting: `cycleFinalWeek(hasDeloadWeek)` → 3 or 4. Never hardcode week 4.
- e1RM is **Wathan**, not Epley.
- A PT run writes nothing until FINISH — ticks live in `store/pt-store`, not the DB.
- A signal still reads its old value right after you set it — see Common Mistakes #14.
- `typescript` is TypeScript 6 for typescript-eslint; `tsc` is TypeScript 7 (`@typescript/native`).
- Controls come from UI SDK (`@ui-sdk/solid`), through the app's own wrappers in `components/ui`:
  `Button`, `ChoiceChips` (one of N), `ToggleChip` (on or off by itself), `SwitchRow` (a setting),
  `TextField`, `CheckRow`, `Fold`, plus `Modal` and `Stepper`. Use those before a raw element. State is
  in `aria-checked`, `aria-disabled` and `data-*`, not native `checked` / `disabled`.
- Theme colours are held to 4.5:1 for text and 3:1 for borders by `settings-store.test.ts`.
- The look has four utilities in `index.css`: `panel` (a readout), `action` (the one main button on a
  screen), `lit` and `cells`. Read `docs/ui-rewrite.md` before adding to them.
- The `ui-sdk` and `modern-web-guidance` skills are in `.claude/skills/`; refresh them with
  `npx skills@latest add`.
- A schema change touches six files — see Common Mistakes #1 before starting one.

---

## Key Docs

- **Common Mistakes**: `.claude/COMMON_MISTAKES.md` ⚠️
- **Commands and setup**: `README.md`
- **Open work**: `ROADMAP.md`
- **Look and screen decisions**: `docs/ui-rewrite.md`
- **Rest/audio diagnostic procedure**: `docs/diagnostic-trace.md`
- **Band loading behavior**: `docs/design/band-loading.md`

---

**Last Updated**: 2026-12-30
