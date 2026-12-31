import { announce } from '@ui-sdk/core'
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/solid/progress'
import { createSignal, createEffect, onCleanup, Show, untrack } from 'solid-js'
import { workout, stopRest } from '../../store/workout-store'
import { settings } from '../../store/settings-store'
import {
  formatDuration, restStatus, restTarget, restThresholds,
  REST_TYPE_LABEL, type RestPhase, type RestThresholds,
} from '../../lib/calc'
import { playCue, unlockAudio, ensureAudioCtx } from '../../lib/audio-cues'
import { getTimerWorker } from '../../lib/rest-timer-worker'
import { trace, isTraceEnabled } from '../../lib/trace'
import type { RestTimerTick, RestTimerBeat } from '../../workers/rest-timer-protocol'
import {
  scheduleRest,
  cancelRest,
  scheduleStalledSession,
  cancelStalled,
  cancelAll,
} from '../../lib/notifications'
import Button from '../ui/Button'

// Seconds one tap of the extend button buys.
const BONUS_STEP = 30

export default function RestTimer() {
  // Derived from the rest's start, so it is right at once. The worker's first tick takes a
  // second, and until then an undo would show the rest that is gone.
  const [elapsed, setElapsed] = createSignal(() => {
    const startedAt = workout.restStartedAt
    return startedAt === null ? 0 : Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  })
  // Time added to a rest by the extend button, by when it started. So a new rest always
  // begins unextended, and one that an undo goes back to is as long as it was.
  const [bonuses, setBonuses] = createSignal<Record<number, number>>({})
  const bonus = () => bonuses()[workout.restStartedAt ?? 0] ?? 0
  let prevElapsed = -1
  let wakeLock: WakeLockSentinel | null = null

  // One sentinel, one owner. Two effects request on a single rest start and one
  // async function cleared them, so sentinels were dropped without being
  // released: the second request overwrote the first, and a release that nulled
  // the variable only AFTER its own await clobbered anything assigned meanwhile
  // (which is what tapping +30s produces, since the scheduling effect re-runs).
  // The screen then stayed awake after the session ended, on a phone, for as
  // long as the page lived.
  //
  // `pending` makes a concurrent caller await the in-flight request rather than
  // start a second one; the release nulls both BEFORE awaiting, so a request
  // that lands during a release cannot be stranded.
  let pending: Promise<void> | null = null

  const requestWakeLock = async (): Promise<void> => {
    if (!('wakeLock' in navigator)) return
    // `released` is set by the browser when it drops the lock on its own.
    if (wakeLock !== null && wakeLock.released !== true) return
    wakeLock = null
    if (pending) return pending
    pending = (async () => {
      try {
        const sentinel = await navigator.wakeLock.request('screen')
        // Released while this was in flight: let it go rather than hold a
        // sentinel nothing will ever release.
        if (pending === null) await sentinel.release().catch(() => {})
        else wakeLock = sentinel
      } catch {
        // denied or not supported
      } finally {
        pending = null
      }
    })()
    return pending
  }

  const releaseWakeLock = async (): Promise<void> => {
    const held = wakeLock
    wakeLock = null
    pending = null
    if (held !== null) await held.release().catch(() => {})
  }

  document.addEventListener('touchstart', unlockAudio, { passive: true })
  onCleanup(() => document.removeEventListener('touchstart', unlockAudio))

  const [isVisible, setIsVisible] = createSignal(!document.hidden)
  const visibilityHandler = () => {
    trace('page.visibility', { hidden: document.hidden, elapsed: elapsed() })
    setIsVisible(!document.hidden)
  }
  document.addEventListener('visibilitychange', visibilityHandler)
  onCleanup(() => document.removeEventListener('visibilitychange', visibilityHandler))

  // The user's configured lengths, shifted by whatever this rest has been
  // extended by. Everything downstream — the countdown, the audio cue phases and
  // the scheduled notifications — reads this one set, so they cannot disagree.
  const activeThresholds = (): RestThresholds => {
    const base = restThresholds(settings)
    const b = bonus()
    if (b === 0) return base
    return {
      firstBell: base.firstBell + b,
      secondBell: base.secondBell + b,
      failedBell: base.failedBell + b,
    }
  }

  const target = () => restTarget(workout.restType, activeThresholds())
  const remaining = () => target() - elapsed()
  createEffect(() => ({
    isResting: workout.isResting,
    restStartedAt: workout.restStartedAt,
    restType: workout.restType,
    notify: settings.restTimerNotifications,
    t: activeThresholds(),
  }), ({ isResting, restStartedAt, restType, notify, t }, last) => {
    if (!isResting || restStartedAt == null) {
      prevElapsed = -1
      if (notify) cancelRest()
      getTimerWorker().postMessage({ type: 'stop' })
      return
    }
    const worker = getTimerWorker()
    worker.onmessage = (e: MessageEvent<RestTimerTick | RestTimerBeat>) => {
      const data = e.data
      // `lag` is the measurement: the worker stamps `at` when it emits, so a
      // large lag means the PAGE was not running when the message arrived.
      // `elapsed` alone cannot show that — it is computed from `Date.now()` at
      // emit time, so it looks correct no matter how late it is read.
      const lag = Date.now() - data.at
      if ('hb' in data) {
        trace('worker.beat', { seq: data.seq, at: data.at, lag, paused: data.paused }, 'worker')
        return
      }
      trace('worker.tick', { seq: data.seq, at: data.at, lag, elapsed: data.elapsed }, 'worker')
      setElapsed(data.elapsed)
    }
    worker.postMessage({ type: 'trace', on: isTraceEnabled() })
    worker.postMessage({ type: 'start', restStartedAt })
    trace('rest.start', {
      restStartedAt, type: restType, thresholds: t,
      hidden: document.hidden, notify,
    })
    // A bell that was due while the screen was closed still rings when it opens. After that it
    // has rung, and going back to an earlier rest does not ring it again.
    if (notify) scheduleRest(restStartedAt, restType, t, { late: last === undefined })
    void requestWakeLock()
    ensureAudioCtx()
    // The page's own liveness, independent of message delivery. Worker beats
    // arriving in a burst while these show a hole is the signature of a frozen
    // page; both stopping together is the signature of a dead process. Only
    // created while tracing, so normal use carries no extra timer.
    const beat = isTraceEnabled()
      ? setInterval(() => trace('page.beat', { elapsed: elapsed(), hidden: document.hidden }), 1000)
      : undefined
    return () => {
      clearInterval(beat)
      trace('rest.end', { elapsed: untrack(elapsed) })
      worker.postMessage({ type: 'stop' })
      void releaseWakeLock()
    }
  })

  // null while no rest is running, so a rest starting counts as a change.
  createEffect(() => workout.isResting ? isVisible() : null, visible => {
    if (visible === null) return
    getTimerWorker().postMessage({ type: visible ? 'resume' : 'pause' })
    // Symmetric on purpose. A hidden page does not need the screen kept awake,
    // and the browser releases the sentinel itself when the page hides — so
    // holding our reference past that point means believing we still own a lock
    // we do not, and never re-requesting on the way back.
    if (visible) void requestWakeLock()
    else void releaseWakeLock()
  })

  createEffect(() => {
    const session = workout.activeSession
    return session && settings.restTimerNotifications ? new Date(session.date).getTime() : null
  }, startedAt => {
    if (startedAt === null) cancelStalled()
    else scheduleStalledSession(startedAt)
  })

  onCleanup(() => cancelAll())

  // Each checkpoint is one equal bell. The phase still drives the distinct
  // on-screen copy, but it no longer implies escalating multi-pulse alarms.
  const phaseToCue: Record<RestPhase, 'nudge' | null> = {
    idle: null, nudge: 'nudge', warning: 'nudge', critical: 'nudge',
  }

  createEffect(() => ({
    isResting: workout.isResting,
    startedAt: workout.restStartedAt,
    e: elapsed(),
    type: workout.restType,
    t: activeThresholds(),
  }), ({ isResting, startedAt, e, type, t }, last) => {
    if (startedAt !== last?.startedAt) prevElapsed = -1
    if (!isResting || e === 0) return
    const prev = prevElapsed
    prevElapsed = e
    if (prev < 0) return
    const prevPhase = restStatus(prev, type, t).phase
    const currPhase = restStatus(e, type, t).phase
    if (prevPhase !== currPhase) {
      const cue = phaseToCue[currPhase]
      trace('cue.phase', { prev: prevPhase, curr: currPhase, elapsed: e, cue, hidden: document.hidden })
      if (cue) playCue(cue)
      // The bell for someone who has it muted and is not looking.
      const { message } = restStatus(e, type, t)
      if (message) announce(message)
    }
  })

  const status = () => restStatus(elapsed(), workout.restType, activeThresholds())
  const overrun = () => remaining() < 0

  return (
    <Show when={workout.isResting}>
      {/* A row inside `BottomBar`, not a bar of its own. It used to draw the
          whole strip and so replaced the session bar underneath it, taking
          FINISH and section navigation off screen for the length of a rest. */}
      <div class="pt-2.5 pb-1">
        <div class="flex flex-wrap items-baseline justify-between gap-x-2 mb-1 text-xs tracking-widest">
          {/* The countdown targets the first completed-set bell or the
              single failed-set bell; the label makes that distinction. A bell
              that has rung takes the label's place: on a line of its own it made
              the bar grow over LOG just as the next set was due. */}
          <div class={`uppercase min-w-0 ${status().message ? 'text-warn' : 'text-muted'}`}>
            {status().message || REST_TYPE_LABEL[workout.restType]}
          </div>
          <div class="text-faint whitespace-nowrap">
            {overrun() ? 'OVER' : `LEFT OF ${formatDuration(target())}`}
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {/* As wide as "+0:00" from the start, and small enough on a narrow
              phone to keep the buttons beside it, for the same reason. */}
          <div
            class={`font-mono text-[clamp(1.5rem,1rem+8vw,3rem)] min-w-[5ch] leading-none font-semibold tracking-tighter lit ${overrun() ? 'text-danger' : 'text-warn'}`}
            data-testid="rest-timer-display"
          >
            {overrun() ? `+${formatDuration(-remaining())}` : formatDuration(remaining())}
          </div>
          <div class="flex gap-2 shrink-0">
            <Button
              onClick={() => {
                trace('rest.extend', { by: BONUS_STEP, elapsed: elapsed() })
                const startedAt = workout.restStartedAt!
                setBonuses(all => ({ ...all, [startedAt]: (all[startedAt] ?? 0) + BONUS_STEP }))
              }}
              aria-label="+30s, add 30 seconds to this rest"
              class="border border-border px-3 py-3 font-mono text-text-dim text-xs tracking-widest hover:border-accent hover:text-accent"
            >
              +30s
            </Button>
            <Button
              onClick={() => { trace('rest.skip', { elapsed: elapsed() }); stopRest() }}
              aria-label="SKIP REST"
              class="border border-border px-4 py-3 font-mono text-text-dim text-xs tracking-widest hover:border-accent hover:text-accent"
            >
              SKIP
            </Button>
          </div>
        </div>
        {/* One depleting rule. Cheaper to read at arm's length than digits.
            Volatile: its per-tick width is not a layout change worth sampling. */}
        <Progress
          aria-label="Rest"
          value={Math.min(elapsed(), target())}
          max={Math.max(1, target())}
          getValueLabel={() => overrun() ? `${formatDuration(-remaining())} over` : `${formatDuration(remaining())} left of ${formatDuration(target())}`}
          class="mt-2"
        >
          <ProgressTrack data-layout-volatile class="cells block h-1.5 bg-border-dim [--cells:30]">
            <ProgressIndicator class={`block h-full ${overrun() ? 'bg-danger' : 'bg-warn'}`} />
          </ProgressTrack>
        </Progress>
      </div>
    </Show>
  )
}
