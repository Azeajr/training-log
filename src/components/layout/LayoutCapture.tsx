import { createSignal, onCleanup, onSettled, Show } from 'solid-js'
import { useLocation } from '@solidjs/router'
import { isTraceEnabled, subscribeTraceEnabled } from '../../lib/trace'
import { captureLayout } from '../../lib/layout-trace'
import { showToast } from '../../store/toast-store'
import Button from '../ui/Button'

// One tap can reach us as pointerdown and then a click; two captures would
// spend the log's byte budget on the same moment.
const DEDUPE_MS = 500
// Settings hosts the controls (stopping included); the wizard has no workout
// layout to diagnose.
const HIDDEN_ON = ['/settings', '/setup']

export default function LayoutCapture() {
  const location = useLocation()
  const [enabled, setEnabled] = createSignal(isTraceEnabled())
  onCleanup(subscribeTraceEnabled(setEnabled))
  let lastCapture = -Infinity
  let button: HTMLElement | undefined
  const capture = () => {
    const now = performance.now()
    if (now - lastCapture < DEDUPE_MS) return
    lastCapture = now
    showToast(captureLayout()
      ? 'Issue captured — stop and share the trace in Settings → Diagnostics'
      : 'Capture failed — see the trace for layout.unavailable')
  }
  const available = () => enabled() && !HIDDEN_ON.includes(location.pathname)
  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!available() || event.repeat || event.ctrlKey || event.metaKey || !event.altKey || !event.shiftKey || event.code !== 'KeyC') return
      event.preventDefault()
      capture()
    }
    // A dialog opens above everything already on the page, this control included,
    // and dialogs are part of what it exists to capture. Go back on top.
    const onToggle = (event: Event) => {
      if (event.target === button || (event as ToggleEvent).newState !== 'open' || !button?.isConnected) return
      button.hidePopover()
      button.showPopover()
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('toggle', onToggle, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('toggle', onToggle, true)
    }
  })
  // Kept to one small button in the corner: every screen's top row sits under
  // it, and at full width it swallowed taps meant for the Workout lift header.
  // 24px tall — the minimum tap target — leaves most of the gap above each
  // screen's first control (History's Records tab starts at 17px) uncovered.
  return <Show when={available()}>
    <Button
      ref={el => { button = el; queueMicrotask(() => { if (el.isConnected) el.showPopover() }) }}
      popover="manual"
      data-layout-anchor="capture-control"
      // Starts with the visible "REC", so speaking the label activates it.
      aria-label="REC: capture issue"
      aria-keyshortcuts="Alt+Shift+C"
      title="Capture issue (Alt+Shift+C), including while a dialog is open"
      class="fixed inset-auto top-[env(safe-area-inset-top,0px)] right-0 h-6 bg-bg border border-accent text-accent px-2 text-xs leading-none"
      // Keep focus where it was (e.g. inside a focus-trapped modal): a mouse
      // press would otherwise move it onto this button.
      onMouseDown={event => event.preventDefault()}
      // Pointer capture precedes focus/blur (and possible keyboard dismissal).
      // Main button only: a right-click is a context menu, not a capture.
      onPointerDown={event => { if (event.isPrimary && event.button === 0) capture() }}
      // Keyboard activation has no pointerdown, so capture here instead.
      onClick={event => { if (event.detail === 0) capture() }}
    ><span class="text-danger" aria-hidden="true">●</span> REC</Button>
  </Show>
}
