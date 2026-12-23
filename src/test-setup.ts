import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/dom'
import { render } from '@solidjs/testing-library'
import { flush } from 'solid-js'
import { afterEach, beforeEach } from 'vitest'
import Toast from './components/layout/Toast'
import { toaster } from './store/toast-store'
import { createRestTimer, type RestTimerMessage } from './workers/rest-timer-protocol'

// Solid applies writes in a microtask. A browser runs that checkpoint after every
// event it dispatches; an event fired from script does not get one until the
// caller yields, so a test would read the DOM from before its own click.
configure({
  eventWrapper: cb => {
    const result = cb()
    flush()
    return result
  },
})

// jsdom has no Worker. The only Worker the app constructs under test is the
// rest timer (workers/timer.worker.ts) — the SQLite worker is aliased away by
// the /sqlite-client$/ → sqlite-test-client swap.
//
// This drives the REAL protocol rather than re-implementing it. It used to be a
// second implementation, and it was the only one any test exercised, so the two
// had silently diverged on `pause` and on `start` without restStartedAt (F87).
// Only message DELIVERY differs now: this calls onmessage synchronously, where
// a real Worker delivers through a port.
class MockWorker {
  onmessage: ((e: MessageEvent) => void) | null = null
  private timer = createRestTimer(
    (tick) => { this.onmessage?.(new MessageEvent('message', { data: tick })) },
    (beat) => { this.onmessage?.(new MessageEvent('message', { data: beat })) },
  )

  postMessage(data: unknown) {
    this.timer.handle(data as RestTimerMessage)
  }

  terminate() {
    this.timer.terminate()
  }
}

Object.defineProperty(globalThis, 'Worker', { value: MockWorker, writable: true, configurable: true })

// Components start async DB chains on mount. Test assertions can pass
// mid-chain, leaving pending awaits that would hit a cleared table in the next
// beforeEach. One setTimeout(0) drains those pending continuations before the
// DB is reset.
afterEach(async () => {
  await new Promise(r => setTimeout(r, 0))
})

// Vitest's jsdom doesn't always expose a functional localStorage.
const makeLocalStorage = () => {
  const store: Record<string, string> = {}
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = String(value) },
    removeItem: (key: string) => { delete store[key] },
    clear: () => { Object.keys(store).forEach(k => delete store[k]) },
    get length() { return Object.keys(store).length },
    key: (i: number) => Object.keys(store)[i] ?? null,
  }
}

Object.defineProperty(globalThis, 'localStorage', {
  value: makeLocalStorage(),
  writable: true,
})

declare global {
  var __UI_SDK_STRICT__: boolean | undefined
}
// UI SDK's development warnings fail the test that caused them.
globalThis.__UI_SDK_STRICT__ = true

// What UI SDK's popups and lists call that jsdom lacks, or has only as a stub
// that answers "invisible" for everything. Assigned, not `??=`, for that reason.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true
Element.prototype.getClientRects = () => [] as unknown as DOMRectList
document.elementFromPoint = () => null
document.elementsFromPoint = () => []
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
document.head.append(Object.assign(document.createElement('style'), {
  // UI SDK's announcer is an empty alert on every page. Hidden, so that a role
  // query finds the app's own.
  textContent: '[popover] { display: block !important } [data-ui-sdk-announcer] { display: none }',
}))

// AppShell mounts the toast region once; a toast with nowhere to show is an
// error, and most tests render a screen without its shell. Off the page, so its
// empty live regions don't answer a test's queries.
beforeEach(() => {
  render(Toast, { container: document.createElement('div') })
})
afterEach(() => {
  toaster.dismiss()
})
