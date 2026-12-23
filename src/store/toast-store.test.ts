// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flush } from 'solid-js'
import { showToast, toast } from './toast-store'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.runAllTimers()
  vi.useRealTimers()
})

describe('showToast', () => {
  it('sets toast message immediately', () => {
    showToast('hello')
    flush()
    expect(toast()).toBe('hello')
  })

  it('clears toast after default 2500 ms', () => {
    showToast('auto-dismiss')
    flush()
    vi.advanceTimersByTime(2499)
    flush()
    expect(toast()).toBe('auto-dismiss')
    vi.advanceTimersByTime(1)
    flush()
    expect(toast()).toBeNull()
  })

  it('replaces previous toast and resets timer', () => {
    showToast('first')
    flush()
    vi.advanceTimersByTime(1000)
    flush()
    showToast('second')
    flush()
    expect(toast()).toBe('second')
    // previous 'first' timer cancelled — 'second' still visible at 2499ms from its start
    vi.advanceTimersByTime(2499)
    flush()
    expect(toast()).toBe('second')
    vi.advanceTimersByTime(1)
    flush()
    expect(toast()).toBeNull()
  })

  it('respects custom duration', () => {
    showToast('quick', 1000)
    flush()
    vi.advanceTimersByTime(999)
    flush()
    expect(toast()).toBe('quick')
    vi.advanceTimersByTime(1)
    flush()
    expect(toast()).toBeNull()
  })
})
