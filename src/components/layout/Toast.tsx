import { Toast as ToastItem, ToastClose, ToastRegion, ToastTitle } from '@ui-sdk/solid/toast'
import { toaster } from '../../store/toast-store'
import { workout } from '../../store/workout-store'

export default function Toast() {
  // RestTimer and SessionBar both occupy the strip just above the BottomNav,
  // one or the other, whenever a session is active. Raise the toast above
  // whichever is showing so the text isn't hidden behind it.
  const bottom = () => workout.isResting
    ? 'calc(var(--nav-h) + 6.5rem)'
    : workout.activeSession
      ? 'calc(var(--nav-h) + 5rem)'
      : 'calc(var(--nav-h) + 0.75rem)'

  return (
    <ToastRegion
      toaster={toaster}
      aria-label="Messages"
      maxVisible={1}
      class="fixed inset-x-4 top-auto mx-auto w-fit max-w-md bg-transparent"
      style={{ bottom: bottom() }}
    >
      {() => (
        <ToastItem class="flex items-center gap-1 bg-surface border border-accent text-accent font-mono text-xs tracking-widest uppercase pl-4 motion-safe:transition-[opacity,translate] motion-reduce:transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-safe:data-starting-style:translate-y-2 translate-x-(--toast-swipe-x,0px)">
          <ToastTitle class="py-3 min-w-0 wrap-break-word" />
          <ToastClose
            aria-label="Dismiss message"
            class="shrink-0 min-w-11 min-h-11 text-muted hover:text-text active:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          >
            ✕
          </ToastClose>
        </ToastItem>
      )}
    </ToastRegion>
  )
}
