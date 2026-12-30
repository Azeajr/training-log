import { Show } from 'solid-js'
import { workout } from '../../store/workout-store'

// The router marks the tab whose path the location is at or under with
// `data-active`; there is no link component to hand the two states to.
const TAB = 'flex-1 inline-flex items-center justify-center text-[min(0.75rem,4vw)] tracking-wider transition-colors '
  + 'not-data-active:text-muted not-data-active:hover:text-text '
  + 'data-active:text-accent data-active:font-semibold data-active:border-t-2 data-active:border-accent data-active:-mt-px '
  + 'data-active:bg-linear-to-b data-active:from-accent/12 data-active:to-transparent'

export default function BottomNav() {
  return (
    <nav
      aria-label="Main"
      data-layout-anchor="bottom-nav"
      class="fixed bottom-0 left-0 right-0 bg-bg border-t border-border flex h-[var(--nav-h)]"
      style={{ 'padding-bottom': 'env(safe-area-inset-bottom, 0px)' }}
    >
      <a
        href="/today"
        class={TAB}
      >
        TODAY
      </a>
      <a
        href="/workout"
        class={`${TAB} gap-1`}
      >
        WORKOUT
        <Show when={workout.activeSession !== null}>
          <span class="w-1.5 h-1.5 rounded-full bg-accent inline-block"><span class="sr-only">, in progress</span></span>
        </Show>
      </a>
      {/* No STATS tab: records and TM progression live inside HISTORY, which
          already charted the same numbers per lift. One destination for
          progress, one for the log. /stats stays routable as the direct link to
          the whole-roster records view. */}
      <a
        href="/history"
        class={TAB}
      >
        HISTORY
      </a>
      <a
        href="/settings"
        class={TAB}
      >
        SETTINGS
      </a>
    </nav>
  )
}
