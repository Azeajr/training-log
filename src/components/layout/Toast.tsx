import { Toast as ToastItem, ToastClose, ToastRegion, ToastTitle } from '@ui-sdk/solid/toast'
import { toaster } from '../../store/toast-store'

export default function Toast() {
  return (
    <ToastRegion
      toaster={toaster}
      aria-label="Messages"
      maxVisible={1}
      class="fixed inset-x-4 top-auto bottom-[calc(var(--nav-h)+var(--bar-h,0px)+0.75rem)] mx-auto w-fit max-w-md bg-transparent"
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
