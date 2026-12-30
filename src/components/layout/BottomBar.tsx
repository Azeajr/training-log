import type { JSX } from '@solidjs/web'
import { onSettled } from 'solid-js'

/**
 * The fixed strip a logging screen keeps at the bottom of the viewport.
 *
 * Presentational only, and deliberately store-free: the PT run screen uses it
 * too, and PT has no `workout-store` and no rest state. It owns the position,
 * the background and the top border so its rows can stack without each one
 * drawing its own bar — which is what let the rest timer and the session strip
 * occupy the same slot and hide each other.
 *
 * It sits above the nav bar rather than at the very bottom, and anything it
 * covers has to be paid for in the page's own bottom padding.
 *
 * It leaves 4.75rem of the screen, room for a LOG button, and scrolls instead: with
 * text at 200% a rest would fill the phone and leave nothing to log with.
 */
export default function BottomBar(props: { children: JSX.Element }) {
  let bar: HTMLElement | undefined
  // Toasts sit above the bar and focus scrolls clear of it, both by `--bar-h`:
  // its height changes as a rest starts and ends.
  onSettled(() => {
    if (!bar || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const observer = new ResizeObserver(([entry]) => {
      root.style.setProperty('--bar-h', `${entry.borderBoxSize[0].blockSize}px`)
    })
    observer.observe(bar)
    return () => { observer.disconnect(); root.style.removeProperty('--bar-h') }
  })

  return (
    <div ref={el => { bar = el }} data-layout-anchor="session-bar" class="fixed bottom-[var(--nav-h)] left-0 right-0 max-h-[calc(100%-env(safe-area-inset-top,0px)-var(--nav-h)-4.75rem)] overflow-y-auto bg-bg border-t border-border">
      <div class="max-w-3xl mx-auto px-4">{props.children}</div>
    </div>
  )
}
