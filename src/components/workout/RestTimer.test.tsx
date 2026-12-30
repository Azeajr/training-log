import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, within } from '@solidjs/testing-library'
import RestTimer from './RestTimer'
import { startRest, stopRest, startSession, clearSession } from '../../store/workout-store'
import { updateSettings } from '../../store/settings-store'
import type { Session } from '../../types/domain'

const drain = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)) }
const drainMicro = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

const noopWakeLock = () =>
  Object.defineProperty(navigator, 'wakeLock', {
    value: { request: vi.fn().mockResolvedValue({ release: vi.fn().mockResolvedValue(undefined) }) },
    writable: true,
    configurable: true,
  })

describe('RestTimer — Screen Wake Lock', () => {
  let mockSentinel: { release: ReturnType<typeof vi.fn> }
  let wakeLockRequest: ReturnType<typeof vi.fn>

  beforeEach(() => {
    clearSession()
    mockSentinel = { release: vi.fn().mockResolvedValue(undefined) }
    wakeLockRequest = vi.fn().mockResolvedValue(mockSentinel)
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: wakeLockRequest },
      writable: true,
      configurable: true,
    })
    Object.defineProperty(document, 'hidden', { value: false, writable: true, configurable: true })
  })

  afterEach(async () => {
    stopRest()
    clearSession()
    await drain()
  })

  it('requests wake lock when rest starts', async () => {
    render(() => <RestTimer />)
    startRest('normal')
    await drain()
    expect(wakeLockRequest).toHaveBeenCalledWith('screen')
  })

  it('releases wake lock when rest stops', async () => {
    render(() => <RestTimer />)
    startRest('normal')
    await drain()
    stopRest()
    await drain()
    expect(mockSentinel.release).toHaveBeenCalled()
  })

  it('releases wake lock when rest is skipped', async () => {
    const { getByText } = render(() => <RestTimer />)
    startRest('normal')
    await drain()
    getByText('SKIP').click()
    await drain()
    expect(mockSentinel.release).toHaveBeenCalled()
  })

  it('re-requests wake lock when page becomes visible while resting', async () => {
    render(() => <RestTimer />)
    startRest('normal')
    await drain()

    Object.defineProperty(document, 'hidden', { value: true, writable: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await drain()

    const callsBefore = wakeLockRequest.mock.calls.length
    Object.defineProperty(document, 'hidden', { value: false, writable: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await drain()

    expect(wakeLockRequest.mock.calls.length).toBeGreaterThan(callsBefore)
  })

  it('does not throw when wake lock API is unavailable', async () => {
    Object.defineProperty(navigator, 'wakeLock', {
      value: undefined,
      writable: true,
      configurable: true,
    })
    render(() => <RestTimer />)
    expect(() => startRest('normal')).not.toThrow()
    await drain()
  })
})

describe('RestTimer — audio/vibration cues', () => {
  let vibrateMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    clearSession()
    vibrateMock = vi.fn()
    Object.defineProperty(navigator, 'vibrate', {
      value: vibrateMock,
      writable: true,
      configurable: true,
    })
    noopWakeLock()
    vi.useFakeTimers()
  })

  afterEach(async () => {
    stopRest()
    clearSession()
    vi.useRealTimers()
    await drainMicro()
  })

  it('fires the first completed-set cue at 90s', async () => {
    render(() => <RestTimer />)
    startRest('normal')
    await vi.advanceTimersByTimeAsync(91_000)
    expect(vibrateMock).toHaveBeenCalledWith(80)
  })

  it('fires a second completed-set cue at 180s', async () => {
    render(() => <RestTimer />)
    startRest('normal')
    await vi.advanceTimersByTimeAsync(91_000)
    expect(vibrateMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(vibrateMock).toHaveBeenNthCalledWith(2, 80)
    expect(vibrateMock).toHaveBeenCalledTimes(2)
  })

  it('does not fire a completed-set cue during a failed-set rest', async () => {
    render(() => <RestTimer />)
    startRest('fail')
    await vi.advanceTimersByTimeAsync(299_000)
    expect(vibrateMock).not.toHaveBeenCalled()
  })

  it('fires the single failed-set cue at 300s', async () => {
    render(() => <RestTimer />)
    startRest('fail')
    await vi.advanceTimersByTimeAsync(301_000)
    expect(vibrateMock).toHaveBeenCalledOnce()
    expect(vibrateMock).toHaveBeenCalledWith(80)
  })

  it('does not fire before threshold for normal rest', async () => {
    render(() => <RestTimer />)
    startRest('normal')
    await vi.advanceTimersByTimeAsync(89_000)
    expect(vibrateMock).not.toHaveBeenCalled()
  })
})

describe('RestTimer — what a bell says', () => {
  beforeEach(() => {
    clearSession()
    noopWakeLock()
    vi.useFakeTimers()
  })

  afterEach(async () => {
    stopRest()
    clearSession()
    vi.useRealTimers()
    await drainMicro()
  })

  // On a line of its own it made the bar taller, over the LOG of the next set.
  it('takes the place of the rest label', async () => {
    // Within the bar: the same words are announced, in a region outside it.
    const bar = within(render(() => <RestTimer />).container)
    startRest('normal')
    await vi.advanceTimersByTimeAsync(89_000)
    expect(bar.getByText('AFTER A COMPLETED SET')).toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(bar.getByText('FIRST BELL — GO IF READY')).toBeInTheDocument()
    expect(bar.queryByText('AFTER A COMPLETED SET')).not.toBeInTheDocument()
  })
})

describe('RestTimer — SW notification scheduling', () => {
  let postMessage: ReturnType<typeof vi.fn>
  let wakeLockRequest: ReturnType<typeof vi.fn>

  const mkSession = (): Session => ({
    cycleId: 1,
    liftId: 1,
    week: 1,
    date: new Date(),
    notes: null,
    status: 'pending',
  })

  beforeEach(async () => {
    clearSession()
    await updateSettings({ restTimerNotifications: true })
    postMessage = vi.fn()
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { controller: { postMessage } },
      writable: true,
      configurable: true,
    })
    wakeLockRequest = vi.fn().mockResolvedValue({ release: vi.fn().mockResolvedValue(undefined) })
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: wakeLockRequest },
      writable: true,
      configurable: true,
    })
    Object.defineProperty(document, 'hidden', { value: false, writable: true, configurable: true })
  })

  afterEach(async () => {
    await updateSettings({ restTimerNotifications: false })
    stopRest()
    clearSession()
    await drain()
  })

  it('posts schedule for the rest nudge when rest starts', async () => {
    render(() => <RestTimer />)
    await drain()
    postMessage.mockClear()
    startRest('normal')
    await drain()
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'schedule',
      tag: 'rest-timer',
      title: 'Rest complete',
    }))
  })

  it('posts cancel when rest stops', async () => {
    render(() => <RestTimer />)
    await drain()
    startRest('normal')
    await drain()
    postMessage.mockClear()
    stopRest()
    await drain()
    expect(postMessage).toHaveBeenCalledWith({ type: 'cancel', tag: 'rest-timer' })
  })

  it('posts cancel when rest is skipped', async () => {
    const { getByText } = render(() => <RestTimer />)
    await drain()
    startRest('normal')
    await drain()
    postMessage.mockClear()
    getByText('SKIP').click()
    await drain()
    expect(postMessage).toHaveBeenCalledWith({ type: 'cancel', tag: 'rest-timer' })
  })

  it('posts nothing when rest notifications are disabled, but rest still runs', async () => {
    await updateSettings({ restTimerNotifications: false })
    render(() => <RestTimer />)
    await drain()
    postMessage.mockClear()
    startRest('normal')
    await drain()
    expect(postMessage).not.toHaveBeenCalled()
    expect(wakeLockRequest).toHaveBeenCalledWith('screen')
  })

  it('schedules the stalled-session timer when a session starts', async () => {
    render(() => <RestTimer />)
    await drain()
    postMessage.mockClear()
    startSession(mkSession())
    await drain()
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'schedule',
      tag: 'stalled-session',
      title: 'Session idle',
    }))
  })

  it('cancels the stalled-session timer when the session is cleared', async () => {
    render(() => <RestTimer />)
    await drain()
    startSession(mkSession())
    await drain()
    postMessage.mockClear()
    clearSession()
    await drain()
    expect(postMessage).toHaveBeenCalledWith({ type: 'cancel', tag: 'stalled-session' })
  })

  it('posts two schedules for a completed-set rest', async () => {
    render(() => <RestTimer />)
    await drain()
    postMessage.mockClear()
    startRest('normal')
    await drain()
    const schedules = postMessage.mock.calls
      .map(c => c[0])
      .filter(c => c.type === 'schedule' && c.tag === 'rest-timer')
    expect(schedules).toHaveLength(2)
    expect(schedules.map(c => c.body)).toEqual([
      'First bell — go if ready',
      'Second bell — go if ready',
    ])
  })

  it('posts one schedule for a failed-set rest', async () => {
    render(() => <RestTimer />)
    await drain()
    postMessage.mockClear()
    startRest('fail')
    await drain()
    const schedules = postMessage.mock.calls
      .map(c => c[0])
      .filter(c => c.type === 'schedule' && c.tag === 'rest-timer')
    expect(schedules).toHaveLength(1)
    expect(schedules[0]).toEqual(expect.objectContaining({
      body: 'Failed-set rest complete',
    }))
  })

  it('re-starting rest replaces the pending schedule (cancel + re-arm)', async () => {
    render(() => <RestTimer />)
    await drain()
    startRest('normal')
    await drain()
    postMessage.mockClear()
    startRest('normal')
    await drain()
    const calls = postMessage.mock.calls.map(c => c[0])
    expect(calls.filter(c => c.type === 'cancel' && c.tag === 'rest-timer')).toHaveLength(1)
    expect(calls.filter(c => c.type === 'schedule' && c.tag === 'rest-timer')).toHaveLength(2)
  })

  it('stopping rest cancels only the rest timer; the stalled timer stays armed', async () => {
    render(() => <RestTimer />)
    await drain()
    startSession(mkSession())
    await drain()
    postMessage.mockClear()
    startRest('normal')
    await drain()
    stopRest()
    await drain()
    const cancels = postMessage.mock.calls.map(c => c[0]).filter(c => c.type === 'cancel')
    expect(cancels).toContainEqual({ type: 'cancel', tag: 'rest-timer' })
    expect(cancels.some(c => c.tag === 'stalled-session')).toBe(false)
  })
})

// ── F57 ─────────────────────────────────────────────────────────────────────
// The sentinel lived in one mutable variable that two effects assigned to and
// one async function cleared, so sentinels were dropped without being released.
// The existing wake-lock cases above cannot catch this: wakeLockRequest returns
// ONE shared mockSentinel, so "release was called" is true even when two other
// sentinels leaked. Here every request gets its own.
describe('RestTimer wake lock accounting', () => {
  function distinctSentinels() {
    const granted: Array<{ id: number; release: ReturnType<typeof vi.fn> }> = []
    let next = 0
    const request = vi.fn(async () => {
      const s = { id: ++next, release: vi.fn().mockResolvedValue(undefined) }
      granted.push(s)
      return s
    })
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request }, writable: true, configurable: true,
    })
    return {
      granted,
      unreleased: () => granted.filter(s => s.release.mock.calls.length === 0),
    }
  }

  it('never holds more than one sentinel at a time (F57)', async () => {
    const w = distinctSentinels()
    render(() => <RestTimer />)
    startRest('normal')
    await drain()
    // Both the scheduling effect and the visibility effect request on one rest
    // start, and the second assignment overwrote the first without releasing.
    expect(w.unreleased().length).toBeLessThanOrEqual(1)
  })

  it('releases every sentinel it took once rest stops (F57)', async () => {
    const w = distinctSentinels()
    render(() => <RestTimer />)
    startRest('normal')
    await drain()
    stopRest()
    await drain()
    // The screen must not stay awake after the session ends.
    expect(w.unreleased()).toHaveLength(0)
  })

  it('does not strand a sentinel when the rest is extended (F57)', async () => {
    const w = distinctSentinels()
    render(() => <RestTimer />)
    startRest('normal')
    await drain()
    // +30s re-runs the scheduling effect: it cleans up and re-requests, and the
    // release nulled the variable only AFTER its own await, so a sentinel
    // assigned meanwhile was clobbered and became unreachable.
    screen.getByRole('button', { name: 'Add 30 seconds to this rest' }).click()
    await drain()
    stopRest()
    await drain()
    expect(w.unreleased()).toHaveLength(0)
  })
})
