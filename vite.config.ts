import { defineConfig } from 'vitest/config'
import solid from '@solidjs/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { webHarness } from '@azeajr/web-harness/vite'
// Extension included deliberately: Vite's native config loader, which becomes
// the default in a later major, cannot resolve an extensionless import here.
import { PWA_MANIFEST } from './src/pwa-manifest.ts'

export default defineConfig(() => {
  return {
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    exclude: [
      '**/node_modules/**', '**/dist/**', 'tests/e2e/**', 'src-solid/**', '.stryker-tmp/**',
      // `pnpm test:walk`, and a CI job of their own. With coverage they take longer than the rest together.
      ...(process.env.WALK ? [] : ['**/*.walk-*.test.tsx']),
    ],
    alias: [
      // In tests, swap the worker-backed SQLite client for an in-process one
      // (sqlite-wasm, no Worker, no OPFS). lib/* and screens/* keep importing
      // from `db/index` and the same SQLiteTable layer — only the underlying
      // RPC target changes. The pattern matches both `./sqlite-client` (from
      // within db/) and `../db/sqlite-client` (from tests).
      { find: /\/sqlite-client$/, replacement: '/sqlite-test-client' },
    ],
    coverage: {
      provider: 'v8' as const,
      reporter: ['text', 'html', 'lcov'],
      // Everything under src/, not three directories. The old include was
      // lib + screens + store, so src/components, src/db, src/hooks,
      // service-worker.ts and src/workers were not measured AT ALL — of the 23
      // findings this review opened in those areas, 22 lived where the gate
      // could not see them, and eleven component files with no test file cost
      // it nothing (F69).
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.*',
        '**/seed.ts',
        // Entry points and test scaffolding: no logic worth a denominator.
        'src/main.tsx',
        'src/test-setup.ts',
        'src/test/**',
        'src/db/sqlite-test-client.ts',
        'src/vite-env.d.ts',
        'src/types/**',
      ],
      // Re-baselined against the wider scope rather than kept at a number that
      // only ever held for a third of the tree. Each threshold sits just under
      // its actual value, so the gate bites on every metric instead of leaving
      // most of them with points of slack. Ratchet these UP as coverage
      // improves; do not widen the gap, and do not narrow the scope.
      //
      // Now 90.35 / 81.11 / 89.19 / 92.88, up from 88.79 / 78.27 / 88.18 /
      // 91.17 — mostly PtSetList, whose per-set time, distance, band and
      // equipment-height editors had no test driving them at all.
      thresholds: { statements: 90, branches: 81, functions: 89, lines: 92 },
    },
  },
  optimizeDeps: {
    // UI SDK keeps shared state in its core module; pre-bundling would give the
    // app and @ui-sdk/solid separate copies of it in dev.
    exclude: ['@sqlite.org/sqlite-wasm', '@ui-sdk/core'],
  },
  plugins: [
    solid(),
    tailwindcss(),
    // Dev-server identity for the agent harness; serve-only, never in a build.
    webHarness(),
    VitePWA({
      // injectManifest mode: use the audited custom SW in src/service-worker.ts
      // instead of an auto-generated one. srcDir/filename tell the plugin where
      // to read it; `self.__WB_MANIFEST` is injected with the precache list.
      // The generateSW-only flags now live IN the SW file:
      //   - stale-precache eviction on activate — hand-rolled in the SW, NOT
      //     workbox's cleanupOutdatedCaches(): no workbox runtime is imported,
      //     so that function does not exist here. The SW deletes caches whose
      //     key starts with `precache-` and is not the current one.
      //   - clientsClaim skipped  → a new SW never takes over a live tab
      //   - skipWaiting only when the user takes an update (SKIP_WAITING message)
      srcDir: 'src',
      filename: 'service-worker.ts',
      strategies: 'injectManifest',
      // The app registers the SW itself (src/lib/sw-update.ts), which is where
      // the update prompt lives. `registerType: 'prompt'` was set here, but it
      // only configures the plugin's virtual:pwa-register module, which nothing
      // imported: the generated registerSW.js just called register(), and there
      // was no prompt at all.
      injectRegister: false,
      injectManifest: {
        // index.html is precached so the SW's navigation fallback can serve
        // the shell offline (src/service-worker.ts fetch handler).
        // `svg` is in the list because favicon.svg is the sharpest icon the app
        // has and PRECACHE_PATHS is derived from this manifest — without it the
        // SW's fetch handler passed the file straight through, so the only icon
        // that actually existed failed to load offline (F72).
        globPatterns: ['**/*.{html,js,css,ico,png,svg,wasm}'],
        // The bridge to a browser's own agent: 60 KB that few browsers ever ask for.
        globIgnores: ['**/agent-*.js'],
        // wasm is precached via globPatterns above and served cache-first in
        // the SW fetch handler (src/service-worker.ts); no runtimeCaching here
        // because vite-plugin-pwa only supports runtimeCaching under generateSW.
      },
      // The manifest lives in src/pwa-manifest.ts as data, so a test can hold
      // it against the filesystem. It named two icons that did not exist for
      // the whole life of the project and nothing ever noticed (F70).
      manifest: PWA_MANIFEST,
    })
  ]
  }
})
