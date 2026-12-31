// System notifications for rest-timer thresholds and stalled sessions.
//
// In-app cues (audio-cues.ts) are silent when the tab is backgrounded or the
// screen locks, and the tick worker loses CPU. Notifications are scheduled
// page-side by default (see COMMON_MISTAKES #11: a service worker's own
// setTimeout does not keep the worker alive, so the SW path is best-effort),
// with the SW armed in parallel as a bonus background path.
//
// Fire policy: the page ALWAYS fires, whether or not a service worker controls
// it and whatever the tab's visibility. It does not stand aside for the SW,
// because `navigator.serviceWorker.controller` reports control, not aliveness:
// it stays non-null across a termination, while the SW's schedule is plain
// in-memory setTimeouts that die with the worker and are never re-armed. A bell
// 90 s out therefore had nothing left to defer to, and nobody fired (F107).
// Firing both sides is what the shared `tag` is for — see below.
//
// Catch-up: targets whose fireAt has passed while the page was dead fire
// immediately when the page re-arms them on load (RestTimer mounts with the
// persisted restStartedAt / session date). A fully closed browser can never
// wake the SW on its own — serverless ceiling, documented in ROADMAP.
//
// Protocol spoken to the SW (see src/service-worker.ts):
//   { type: 'schedule', tag, fireAt, title, body }   — arm a one-shot
//   { type: 'cancel',   tag }                        — drop a pending one
//
// `tag` is the coalescing key: a new rest checkpoint replaces a stale one rather
// than stacking, and that is also what makes the page and the SW firing the same
// target harmless — the second replaces the first, and a replacement does not
// re-alert (`renotify` defaults to false). Rest-phase and stalled-session
// notifications use distinct tags.

import { DEFAULT_REST_THRESHOLDS } from './calc'
import type { RestPhase, RestThresholds } from './calc'
import { createNotifyTimers, type NotifyTarget } from './notify-timers'
import { trace } from './trace'

const REST_TAG = 'rest-timer'
const STALLED_TAG = 'stalled-session'
const STALLED_BODY = 'Did you finish your session?'
export const STALLED_DELAY_MS = 120 * 60 * 1000

// Mixed-case bodies (the in-app restStatus().message is uppercase).
const PHASE_BODY: Record<Exclude<RestPhase, 'idle'>, string> = {
  nudge: 'First bell — go if ready',
  warning: 'Second bell — go if ready',
  critical: 'Failed-set rest complete',
}

// Bell thresholds (seconds). A completed set always arms both checkpoints; a
// failed set arms only its longer recovery checkpoint. Lengths come from the
// user's settings so notifications cannot drift from the on-screen timer.
function checkpoints(
  restType: 'normal' | 'fail',
  t: RestThresholds,
): Array<{ at: number; phase: Exclude<RestPhase, 'idle'> }> {
  return restType === 'fail'
    ? [{ at: t.failedBell, phase: 'critical' }]
    : [
        { at: t.firstBell, phase: 'nudge' },
        { at: t.secondBell, phase: 'warning' },
      ]
}

export { type NotifyTarget }

// Pure: the notification targets for one rest period. Testable without a DOM/SW.
export function restNotificationTargets(
  restStartedAt: number,
  restType: 'normal' | 'fail',
  t: RestThresholds = DEFAULT_REST_THRESHOLDS,
): NotifyTarget[] {
  return checkpoints(restType, t).map(({ at, phase }) => ({
    fireAt: restStartedAt + at * 1000,
    title: 'Rest complete',
    body: PHASE_BODY[phase],
    tag: REST_TAG,
  }))
}

// Pure: the stalled-session target.
export function stalledSessionTarget(sessionStartedAt: number): NotifyTarget {
  return {
    fireAt: sessionStartedAt + STALLED_DELAY_MS,
    title: 'Session idle',
    body: STALLED_BODY,
    tag: STALLED_TAG,
  }
}

// ── side-effecting scheduler ──────────────────────────────────────────────

function swController(): ServiceWorker | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  return navigator.serviceWorker.controller
}

/**
 * Fire through the service-worker registration. The page constructor is not the
 * supported path everywhere — notably it is unavailable in several mobile
 * contexts — and this module designates the page as the RELIABLE path, so
 * without a fallback the reliability story inverts on exactly the platform this
 * PWA targets (F67).
 *
 * `navigator.serviceWorker.ready` rather than `.controller`: a page that is not
 * yet controlled (a first load, or a hard reload) still has a registration, and
 * this is the last resort — it should not also require control.
 */
function fireViaRegistration(title: string, body: string, tag: string): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    trace('notify.reg.absent', { tag })
    return
  }
  trace('notify.reg', { tag })
  void navigator.serviceWorker.ready
    .then((reg) => reg.showNotification(title, { body, tag, requireInteraction: false })
      .then(() => {
        trace('notify.reg.ok', { tag })
        void readBackDelivery(reg, tag)
      }))
    .catch((err: unknown) => {
      // Best effort by definition: there is nothing left to fall back to, and a
      // missed nudge must not take the rest timer down with it.
      trace('notify.reg.failed', { tag, error: String(err) })
    })
}

/**
 * Ask the registration what it is actually holding under this tag.
 *
 * `showNotification` resolving means the request was accepted, NOT that the OS
 * displayed anything — which is exactly the gap in the iOS reports. This is the
 * closest the platform comes to an answer, and it is a proxy, not proof: a
 * notification the user has already dismissed is gone from here too.
 */
async function readBackDelivery(reg: ServiceWorkerRegistration, tag: string): Promise<void> {
  try {
    const held = await reg.getNotifications({ tag })
    trace('notify.readback', { tag, held: held.length })
  } catch (err) {
    trace('notify.readback.failed', { tag, error: String(err) })
  }
}

function firePage(title: string, body: string, tag: string): void {
  // No page constructor at all: there is no permission to read here, so leave
  // that judgement to the registration, which enforces it itself.
  if (typeof Notification === 'undefined') {
    trace('notify.page.absent', { tag })
    fireViaRegistration(title, body, tag)
    return
  }
  // An explicit denial is a decision, not a failure — do not route around it.
  if (Notification.permission !== 'granted') {
    trace('notify.page.denied', { tag, permission: Notification.permission })
    return
  }
  try {
    new Notification(title, { body, tag, requireInteraction: false })
    trace('notify.page.ok', { tag })
  } catch (err) {
    trace('notify.page.threw', { tag, error: String(err) })
    // The constructor exists but the engine refuses it ("Illegal constructor").
    // Unwrapped, this TypeError escaped the timer tick uncaught: no
    // notification, and nothing in the module reporting that none had fired.
    fireViaRegistration(title, body, tag)
  }
}

function scheduleSw(targets: NotifyTarget[]): void {
  const ctrl = swController()
  if (!ctrl) {
    trace('notify.sw.uncontrolled', { count: targets.length })
    return
  }
  trace('notify.sw.schedule', { count: targets.length, tags: targets.map(t => t.tag) })
  for (const t of targets) {
    ctrl.postMessage({ type: 'schedule', tag: t.tag, fireAt: t.fireAt, title: t.title, body: t.body })
  }
}

function cancelSw(tag: string): void {
  const ctrl = swController()
  ctrl?.postMessage({ type: 'cancel', tag })
}

// Page-side registry: the reliable path while the tab lives. One instance for
// both tags — cancelRest/cancelStalled/cancelAll map onto tag-scoped cancels,
// so re-scheduling a rest never drops the stalled-session timer and vice-versa.
const pageTimers = createNotifyTimers({
  fire: (target) => firePage(target.title, target.body, target.tag),
  trace: (ev, d) => trace(ev, d),
})

function schedulePage(key: string, targets: NotifyTarget[]): void {
  pageTimers.cancelTag(key)
  for (const t of targets) pageTimers.arm(t)
}

export function scheduleRest(
  restStartedAt: number,
  restType: 'normal' | 'fail',
  t: RestThresholds = DEFAULT_REST_THRESHOLDS,
  /** Whether a bell that is past due rings at once, or not at all. */
  { late = true } = {},
): void {
  trace('notify.scheduleRest', {
    restStartedAt, restType, t,
    permission: typeof Notification === 'undefined' ? 'no-ctor' : Notification.permission,
    controlled: swController() != null,
  })
  cancelRest()
  const targets = restNotificationTargets(restStartedAt, restType, t).filter(({ fireAt }) => late || fireAt > Date.now())
  if (targets.length === 0) return
  schedulePage(REST_TAG, targets)
  scheduleSw(targets)
}

export function scheduleStalledSession(sessionStartedAt: number): void {
  cancelStalled()
  const targets = [stalledSessionTarget(sessionStartedAt)]
  schedulePage(STALLED_TAG, targets)
  scheduleSw(targets)
}

export function cancelRest(): void {
  cancelSw(REST_TAG)
  pageTimers.cancelTag(REST_TAG)
}

export function cancelStalled(): void {
  cancelSw(STALLED_TAG)
  pageTimers.cancelTag(STALLED_TAG)
}

export function cancelAll(): void {
  cancelRest()
  cancelStalled()
}
