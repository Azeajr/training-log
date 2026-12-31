# Common Mistakes

**⚠️ Read at session start**

---

### 1. Schema change applied to only one place

**Symptom**: New column missing at runtime; "no such column" errors *only* on already-deployed
(OPFS-persisted) DBs; or the column exists but is silently absent from every backup.
**Check**: a schema change touches six places, all in one commit:
- `src/db/schema.ts` — `SCHEMA` (fresh installs) **and** a matching `ALTER TABLE … ADD COLUMN` in
  `ADDITIVE_MIGRATIONS` (deployed installs); `ALL_TABLES` for a brand-new table.
- `src/types/domain.ts` — mirror the field, optional (`?`) unless every existing row is backfilled.
- `src/db/index.ts` — wire date/bool/JSON serialization into that table's `SQLiteTable` instance.
- `src/lib/export-import.ts` — add the column to that table's `COLS` allowlist, and a new table to
  both `COLS` and `importSpec`.
- Consumers: `SETTINGS_DEFAULTS` + `loadSettings` fallbacks, `src/db/seed.ts`, any resolver helper.

**Also**: `ADDITIVE_MIGRATIONS` is append-only — never edit or reorder a shipped entry. An index that
can *fail* against existing rows (a UNIQUE index over possible duplicates) belongs there, not in
`SCHEMA`: migrations run inside a swallowed try/catch, `SCHEMA` exec does not, so a failure in
`SCHEMA` breaks every boot for that user.

---

### 2. Import JSON wipes the entire DB before re-inserting

**Symptom**: User imports a partial backup and loses all data in tables absent from the file.
**Check**: `src/lib/export-import.ts` — `importFromRawData` runs `validateImportShape`, then clears
**every** table in `importSpec` inside one transaction before restoring only the tables present in the
payload. A parse or validation error rolls back; a *valid* JSON that omits a table still wipes it.
**Fix**: Treat import as destructive — warn users to export first. Don't add partial-merge logic
unless explicitly asked. Keep validation strictly before the first `clear()`.

---

### 3. Lift IDs are positional, not stable

**Symptom**: Seeded TMs or imported history reference the wrong lift after a DB reset or fresh seed.
**Check**: `src/db/seed.ts` inserts lifts via `bulkAdd` with `AUTOINCREMENT`, so IDs follow insertion
order (OHP=1, Deadlift=2, Bench=3, Squat=4).
**Fix**: Never assume lift IDs outside of seed order — look up by name.
**Note**: an import payload may carry table keys that no longer exist (older backups still contain
`liftAccessories`). Unknown keys are ignored — `validateImportShape` and
`importFromRawData` both iterate `COLS`/`importSpec`, never the payload — so they neither restore nor
error.

---

### 4. `workout-store` persists to localStorage — stale state survives refresh

**Symptom**: Workout screen shows a ghost session or the wrong `currentSetIndex` after reload.
**Check**: `src/store/workout-store.ts` — `loadFromStorage()` rehydrates from
`localStorage['workout-store']` at module init; `setupWorkoutPersistence()` registers a `createEffect`
that writes back on every change. The blob is gated by `STORAGE_VERSION` (mismatch → `{}`, never a
throw), and each key must be in `PERSISTED_KEYS` *and* pass its `PERSISTED_VALIDATORS` shape check.
**Fix**: Call `clearSession()` on session complete or abandon. Bump `STORAGE_VERSION` when changing
the persisted shape, and add a validator for any new key. Don't assume the store resets on page load.

---

### 5. The persisted store can point at a session the DB disagrees with

**Symptom**: A completed workout gets wiped by an EXIT/abandon, or the app resumes into a session
row that no longer exists.
**Check**: `handleComplete` updates status in the DB only, so `workout.activeSession` still reads
`'pending'` after completion. If the app is killed while a post-complete modal is open, the persisted
store resurrects that stale session.
**Fix**: Resume only through `reconcileActiveSession` and discard only through
`discardPendingSession` (`src/lib/session.ts`) — the latter re-reads status *inside* the transaction
so there is no await gap between the check and the deletes. Never trust the store's copy of status.

---

### 6. `<For>` over a rebuilt array remounts every row

**Symptom**: Page scroll jumps to the active set on an unrelated action; hold-to-repeat on a Stepper
dies mid-press; a row's `ref` callback re-fires for no reason.
**Check**: Solid's `<For>` keys by object reference. Recomputing a list into fresh objects — as
`composeAllSets` does — remounts every row even when the values are identical.
**Fix**: Use `<For keyed={false}>` for positional lists (the set list, the stepper rows). It updates
rows in place, so refs and effects fire only on a genuine value transition; the item is an accessor and
the index a plain number. Reserve the keyed default for lists whose identity is stable and whose order actually moves. For rows
that have an id and can be reordered, use `keyed={row => row.id}`; item and index are both accessors.
A remounted row also makes UI SDK's strict mode report a controlled checkbox that "didn't follow" its
click, and drops focus from it.

---

### 7. There is no demo data

**Symptom**: Expecting demo content on a fresh deploy and finding the DB empty.
**Check**: There is no demo history. Fresh installs seed lifts and an exercise library only.
**Fix**: Use `pnpm test:e2e` for a first-run state, or import a private JSON backup when
populated history is needed. Never put a personal backup under `public/`; Vite publishes it.

---

### 8. Tests cannot catch a missing migration

**Symptom**: Green suite, then "no such column" in production for existing users only.
**Check**: The vitest client builds every DB from a fresh `SCHEMA`, so the `ADDITIVE_MIGRATIONS` path
is never the one under test.
**Fix**: After any schema change, run the app against a database that already holds data and
confirm both the absent-column error is gone and existing rows resolve to the intended default. The
harness keeps a persistent profile across code changes: `pnpm harness start` (on the pre-change
code, so the fixture writes old-schema rows), make the change, then `pnpm harness restart` and
`pnpm harness check` / `pnpm harness state` against the same OPFS database.

---

### 9. iOS Safari back-swipe cannot be disabled from web code

**Symptom**: Swiping left-to-right in the PWA navigates back to the previous route.
**Check**: A native WebKit gesture, not triggered by app code. `overscroll-behavior-x: none` does not
suppress it on iOS.
**Fix**: None available. Apple exposes no disable API. Do not spend time on CSS, touch handlers, or
history manipulation to block it.

---

### 10. `<button>` silently drops inherited `text-transform`

**Symptom**: A label that rendered uppercase as a `<span>` comes back mixed-case after being
converted to a real `<button>` — even though the parent still has Tailwind's `uppercase`.
**Check**: Tailwind's preflight (modern-normalize) sets `button { text-transform: none }`, which
beats inheritance from an ancestor. `uppercase` on the parent row does nothing for a `<button>`
child.
**Fix**: Put `uppercase` explicitly on the button. Precedent: `AccessoryLog` exercise-name button.
Cheap live check: `getComputedStyle(el).textTransform` — class presence on the parent proves
nothing.

---

### 11. Service-worker `setTimeout` dies with the worker

**Symptom**: A notification (or any background task) scheduled from the service worker silently
never fires — no error, no crash. "It worked when I tested it" is usually DevTools open (devtools
keep the worker alive) or a short delay that happened to outlive the ~30 s idle kill.
**Check**: Browsers terminate an idle SW ~30 s after its last event; a pending `setTimeout` does
NOT keep it alive (Chrome, Firefox, Safari). Only page-side timers (or a backend push) are
reliable while the page lives; nothing wakes a fully closed browser without a backend
(Notification Triggers ended development; Web Push needs a server).
**Fix**: Timers that must fire run on the page; the SW mirrors them best-effort. Precedent:
`src/lib/notify-timers.ts` (shared tag-keyed scheduler) + `src/lib/notifications.ts` (page-primary,
hidden-tab fire gate, SW mirror).

---

### 12. A shell from the network can belong to another deploy than the SW

**Symptom**: After a deploy, the app works online but offline a screen not yet opened won't load,
or an offline launch hangs on LOADING. Nothing fails while online, so nobody notices.
**Check**: Is any navigation answered with, or caching, an `index.html` fetched from the network?
That shell names the newest deploy's hashed scripts, while the worker serving it may be the old
one (a waiting worker activates only when every window closes) and serves only its own precache
list. A cache name that never changes makes it worse: each deploy installs into the cache the
last one is still serving.
**Fix**: Navigations get the worker's own precached shell, cache-first, and nothing from the
network is written over it. One cache per deploy (`precacheVersion`). New deploys arrive through
the update hand-off in `src/lib/sw-update.ts`: SKIP_WAITING, then a reload on `controllerchange`.
Guarded by hardening legs F, I, J and K in `scripts/verify-notify-hardening.js`.

---

### 13. A `fixed` bar is only as fixed as the document is still

**Symptom**: On the phone, the bottom nav and the workout's session bar scroll with the page,
part way or right off the top, and settle again near the top. A layout trace shows
`visualViewport.height` 0 while `innerHeight` is 812, and the nav's top + `offsetTop` constant.
**Check**: Does the document scroll? Every `fixed` element is placed in WebKit's layout viewport,
which moves only when the visual viewport crosses its edge. iOS 27.0.1 was caught (2026-11-07)
with a zero-height visual viewport, most likely a stale keyboard frame, which travels a whole
screen before the layout viewport follows. Nothing in the app's CSS can see or correct that.
**Fix**: The document never scrolls. `AppShell` is `fixed inset-0` and `<main>` is the scroller; it
resets its own scroll on a route change, because the router only resets the window's. Don't
put `min-h-screen` back on the shell, and scroll `main`, not `window`, from code and tests.
Guarded by the "screens scroll inside main" test in `tests/e2e/narrow.spec.ts`.

---

### 14. Solid 2: a write is not readable until the next flush

**Symptom**: A handler sets a signal, then acts on its old value: the second of two edits undoes the
first, or a guard lets a second call through. Or a write throws `REACTIVE_WRITE_IN_OWNED_SCOPE`.
**Check**: Writes land in a microtask. Does anything read the signal back in the same tick? Does
anything write during a component body, a memo, an effect's compute, or `onCleanup`?
**Fix**: Compute the next value first and use that, or pass an updater (`set(prev => …)`), which does
see pending writes. The shared stores `flush()` in their own mutators, so `workout`, `ptRun` and
`settings` are current after a call; a new mutator has to do the same. From `onCleanup`, defer the
write (`PtSetList`). In tests, `fireEvent` flushes (`src/test-setup.ts`); call `flush()` after setting a
signal by hand. Vitest hides `STRICT_READ_UNTRACKED` warnings; the browser console shows them.

---

### 15. For a minute after a deploy, some servers are still on the last one

**Symptom**: After an update, one phone shows Loading… on most screens, through reloads and relaunches,
until the next deploy. The live files are all correct. Or a comparison of the live files with the build,
made right after a deploy, finds wrong ones.
**Check**: Is a script in the phone's `precache-` cache stored as `text/html`? Cloudflare Pages moves its
servers to a new deploy one by one (2026-12-30: up to a minute after the upload). One that has not moved
answers a script it has never heard of with the previous home page and status 200, and `/index.html` with
the same page. `cache.addAll()` only looks at the status, and what it stored was never fetched again.
**Fix**: Nothing is stored before `isFromThisDeploy` (`src/lib/precache.ts`) has looked at it. One wrong
file fails the install: the version in use stays, and the next update check tries again. Never tell anyone
to clear site data to get unstuck, which deletes the training log; ship a deploy. Guarded by hardening legs G
and L.

---

### 16. On the workout screen, any tap can follow any other

**Symptom**: A weight, an added set or an undo button is wrong, but only after a certain order of taps:
change a logged set, then look at the next one; swap an exercise after dialling its weight; undo while a
save is running. Every test is green, because each does one thing after a clean start. Counted on
2026-12-30, they made 61 of the 569 ways one action can follow another.
**Check**: Is something kept twice: a list copied into a signal that each handler has to renew, or a
card that keeps its numbers when another exercise moves in? Does a handler that waits in the queue say
"the last set" or "the set at this place", when that can be another one by the time it runs?
**Fix**: Derive what follows from the store (`composed` in `Workout.tsx`) instead of renewing a copy. Key a
card by its exercise. Let a tap name its set when it is made (`isSameSet`), and do nothing if that is gone.
Then run `pnpm test:walk`, which tries every order; the rules it goes by are in `src/test/workout-rules.ts`.
PT, History's editor and a workout's start and end have walks of their own (see `README.md`).

---

**Update when**: a bug took >1h, could cause data loss, or recurred across sessions.

**Last Updated**: 2026-12-31
