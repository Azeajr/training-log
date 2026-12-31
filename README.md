# Training Log

A progressive strength training tracker built for the **5/3/1 program**. Designed as a mobile-first PWA for use at the gym.

**Live app:** https://531-log.pages.dev

## Features

- **5/3/1 program logic** — calculates warmup, main, and supplemental sets from your training max each week; warmup follows Wendler's 40/50/60% TM prescription (3 sets × 5/5/3 reps)
- **AMRAP tracking** — logs the third main set as AMRAP; detects rep PRs (more reps at the same weight) and e1RM PRs (higher Wathan estimated 1RM than prior working sets) and shows a toast; shows a rep target derived from recent performance
- **Joker sets** — unlock extra sets after a strong AMRAP; weight increment scales with performance
- **Supplemental template** — global selector in Settings (defaults to FSL+BBB): FSL (5×5 at the first working weight), SSL (5×5 at the second), BBB (5×10 at 50% TM), FSL+BBB (5×10 at the first set weight), SSL+BBB (5×10 at the second set weight), BBS (10×5 at 60/70/80% TM), or None. Changed during a workout, it applies to the sets still to do
- **Cross-lift supplemental** — optional per-training-day blocks that run volume sets of *another* main lift's movement, loaded at that lift's FSL weight or a straight percentage of its TM
- **Assistance work** — three slots per session (push / pull / legs+core) with a per-lift default that follows your last pick; log reps, weight, duration, or distance, plus a free-text note per exercise; per-exercise TM progression rate
- **Equipment-aware plate math** — each lift and accessory is `none` / `paired` / `total` with its own implement base weight, so straight bars, hex bars, belt squats, and dip belts all read correctly
- **Rest timer** — every completed set gets configurable first and second recovery bells; a missed set gets one longer bell; Screen Wake Lock keeps the countdown visible
- **Configurable cycle shape** — 3-week (no deload) or 4-week (deload) cycles; on a deload week, supplemental volume can be skipped, run at deload percentages, or run at week-1 percentages. TMs progress and the next cycle opens automatically at the end; manual week override and SKIP DELOAD in Settings; the cycle-complete modal shows old → new TM per lift
- **History** — browse completed sessions by lift, by date, or on a calendar heatmap; editable after the fact; estimated-1RM history charted alongside TM
- **PT checklists** — build and run separate rehab routines with per-set results and dated history; PT records do not affect training-max calculations
- **Stats** — best estimated 1RM and heaviest actual lift per lift, plus training-max progression
- **Theming** — 11 themes (OLED, OLED Light, Rosé Pine, Frappé, Macchiato, Mocha, Latte, Solarized, Gruvbox, Nord, Dracula) driven by 14 CSS-variable tokens
- **Export / Import** — full JSON backup and restore; CSV export for training and PT history
- **PWA** — installable (INSTALL APP in Settings where the browser offers it), works offline

## Stack

| Layer | Library |
|---|---|
| UI | SolidJS 2, UI SDK, TypeScript 7, Tailwind CSS 4 |
| Routing | @solidjs/router 2 |
| State | SolidJS stores |
| Database | SQLite Wasm (dedicated Web Worker + OPFS) |
| Charts | Custom SVG |
| Build | Vite 8 + vite-plugin-pwa |
| Tests | Vitest 5 + @solidjs/testing-library + Playwright 1 |
| Mutation | Stryker 9 + @stryker-mutator/vitest-runner |

## Getting Started

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173` and enter your training maxes to begin.

## Running Tests

```bash
pnpm test               # unit + component integration (Vitest)
pnpm test:e2e           # end-to-end (Playwright) against the production build
pnpm test:coverage      # coverage report (v8)
pnpm test:mutation      # mutation score (Stryker, in a throwaway copy of the tree)
pnpm test:walk          # the workout, PT and History's editor in every order of taps (a minute)
pnpm smoke              # production smoke: headers, SW, persistence, offline (needs dist/)
pnpm verify:sw          # service-worker and notification legs (builds first)
pnpm icons              # public/*.png from favicon.svg, after editing it
pnpm browser:check      # is the machine that runs the browsers ready?
pnpm check:local        # fast cached lint + typecheck
pnpm check:ci           # lint + coverage + production build
```

### Where the browsers run

`test:e2e`, `smoke`, `verify:sw` and `icons` run in the pinned Playwright image
(`scripts/browser.mjs`), so no browser has to be installed. The container runs in this machine's
Docker, or over SSH in another machine's Podman when this clone names one:

```bash
git config training-log.browserHost user@host    # for every worktree of this clone
TRAINING_LOG_BROWSER_HOST=local pnpm smoke       # one run in this machine's Docker instead
```

Another machine gets 8 CPUs, 8 GB and 6 workers (`WEB_HARNESS_E2E_CPUS`, `WEB_HARNESS_E2E_MEMORY` and
`--workers` change them), and runs one container at a time: a second run waits its turn. If it is
unreachable the command stops within seconds and says so. CI does not use any of this; its jobs call
Playwright and web-harness directly on GitHub's runners.

### Agent harness

`harness.config.mjs` adapts this app to [web-harness](https://github.com/Azeajr/web-harness):
an owned dev or production server, a bounded browser in the pinned Playwright image, fixtures
applied through the real UI, and one fault policy shared with the E2E suite.

```bash
pnpm harness start                       # dev server + iPhone 13 Mini WebKit, `configured` fixture
pnpm harness start --target production   # the built bundle, served with public/_headers
pnpm harness run tests/harness/log-first-warmup.js   # batched journey → compact JSON
pnpm harness state                       # read-only app state (dev target only)
pnpm harness restart                     # same browser profile: durability across a relaunch
pnpm harness reset | check | stop
pnpm harness scenarios                   # critical journeys → the tests that prove them
```

Session evidence (screenshots, faults, events, batch reports) lands in `.web-harness/`.

**Arch Linux**: Playwright's bundled Chromium requires system libs not installed by default:

```bash
sudo pacman -S atk at-spi2-atk libxcomposite libxdamage libxfixes libxrandr alsa-lib nss cups
```

Tests are split into three layers:

| Layer | Location | Tools |
|---|---|---|
| Unit | `src/lib/*.test.ts`, `src/store/*.test.ts`, `src/db/*.test.ts` | Vitest + in-process `@sqlite.org/sqlite-wasm` |
| Component integration | `src/screens/*.test.tsx`, `src/components/**/*.test.tsx` | Vitest + @solidjs/testing-library + jsdom |
| End-to-end | `tests/e2e/*.spec.ts` | Playwright |

Component integration tests render the full component tree and interact through the DOM. Every screen exercises the full stack: UI event → SolidJS store → in-process SQLite (no Worker, no OPFS) → rendered output. The vitest alias `/sqlite-client$/` swaps the production worker-based client for the in-process one, which shares the rest of the query layer. No DB layer is mocked.

Some screens can be worked in any order, so their `src/screens/*.walk-*.test.tsx` do not list cases. Rules in `src/test` say what each tap should lead to, without using the app's code:

| What | Rules |
|---|---|
| The workout screen, and its assistance cards | `workout-rules.ts`, `assistance-walk.tsx` |
| A workout from START to its end, left, resumed or lost on the way | `session-walk.tsx` |
| EDIT in History | `history-edit-walk.tsx` |
| PT: the routines, a run, and a run that is over and gets corrected | `pt-walk.tsx` |

The walks do every action right after every other, or everything there is to do in every state of a small case, and compare the page, the database and what is stored on the phone with the rules after each tap. A failure prints the taps that lead to it. When a rule of a screen changes, change it there too. They are not part of `pnpm test`: run `pnpm test:walk` after changing one of these screens or its store. CI always runs it. `WALK=full pnpm test:walk` goes deeper and takes about twenty-five minutes.

Coverage gate: every file under `src/` with named exclusions (see `vite.config.ts` for the thresholds).
Mutation testing runs over `src/lib`; the Stryker run fails below a 40% score, with 80% as the target.

## Program Structure

A cycle runs across every active lift, either three weeks or four (a deload week, on by default — toggle in Settings):

| Week | Set 1 | Set 2 | Set 3 (AMRAP) |
|---|---|---|---|
| 1 | 65% × 5 | 75% × 5 | 85% × 5+ |
| 2 | 70% × 3 | 80% × 3 | 90% × 3+ |
| 3 | 75% × 5 | 85% × 3 | 95% × 1+ |
| 4 (deload, optional) | 40% × 5 | 50% × 5 | 60% × 5 |

The deload week has no AMRAP and no joker sets, and BBS is hidden.

The default supplemental template is FSL+BBB: 5 × 10 at the first working set weight (FSL's weight, BBB's volume). Alternatives (FSL, SSL, SSL+BBB, BBB, BBS, None) are selectable in Settings; the choice is global across lifts.

Warmup sets follow Wendler's prescription — 3 sets calculated from TM, not working weight:

| Set | Weight | Reps |
|---|---|---|
| 1 | 40% TM | 5 |
| 2 | 50% TM | 5 |
| 3 | 60% TM | 3 |

Any set at or above the first working weight is dropped. Weights below the bar weight are floored to it. Consecutive sets that round to the same weight are deduplicated.

TM progression at the end of each cycle is per-lift (`progressionIncrement`, seeded at +5 lb upper body / +10 lb lower). A strong AMRAP can prompt a mid-cycle TM bump, and a cycle where every working week cleared the threshold offers a one-time doubled increment.

## Deployment

One workflow, `.github/workflows/ci.yml`, proves and ships. `checks` (lint, coverage, production build) uploads the built `dist/`; `e2e`, `smoke` and `verify-sw` each test that same artifact (content digest checked). `walk` runs beside them. `verdict` always reports and is the one required status check, so prose-only pull requests still get a status. On `main`, when deployable paths changed, `deploy` publishes that exact artifact to Cloudflare Pages once `checks` and `smoke` pass — no second build.
