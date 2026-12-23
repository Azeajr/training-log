import {
  AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from '@ui-sdk/solid/alert-dialog'
import { Show } from 'solid-js'
import { useConfirmation, type ConfirmResult } from '../../hooks/use-confirmation'
import { BACKDROP_CLASS, CARD_CLASS, CARD_TITLE_CLASS, PERSISTENT_ELEMENTS } from './Modal'

const BUTTON = 'min-h-11 border py-3 text-xs tracking-widest font-mono active:bg-surface-high '
  + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

export default function ConfirmationDialog() {
  const { pending, respond } = useConfirmation()

  return (
    <Show when={pending()}>
      {req => (
        <AlertDialog
          open
          persistentElements={PERSISTENT_ELEMENTS}
          onOpenChange={(open, details) => {
            if (!open) respond((details.returnValue as ConfirmResult | undefined) ?? 'cancel')
          }}
        >
          <AlertDialogBackdrop class={BACKDROP_CLASS} />
          {/* CONFIRM comes first on screen, so focus is sent to CANCEL: otherwise
              the dialog opens with "delete everything" one Enter away. */}
          <AlertDialogContent
            initialFocus="[data-cancel]"
            aria-label={req().opts.title ? undefined : 'Confirm'}
            class={`${CARD_CLASS} border-border max-w-sm`}
          >
            <Show when={req().opts.title}>
              <AlertDialogTitle class={CARD_TITLE_CLASS}>{req().opts.title}</AlertDialogTitle>
            </Show>
            {/* pre-line: a message may carry a list (one lift per line). */}
            <AlertDialogDescription class="text-text-dim text-sm mb-6 whitespace-pre-line wrap-break-word">
              {req().message}
            </AlertDialogDescription>
            <div class="flex flex-col gap-3">
              <div class="flex gap-3">
                <AlertDialogClose
                  value="confirm"
                  data-agent-confirm={req().opts.destructive ? req().message : undefined}
                  class={`${BUTTON} flex-1 ${req().opts.destructive ? 'border-danger text-danger' : 'border-accent text-accent'}`}
                >
                  {req().opts.confirmLabel ?? 'CONFIRM'}
                </AlertDialogClose>
                <AlertDialogClose value="cancel" data-cancel class={`${BUTTON} flex-1 border-border text-muted hover:text-text`}>
                  {req().opts.cancelLabel ?? 'CANCEL'}
                </AlertDialogClose>
              </div>
              <Show when={req().opts.secondaryLabel}>
                <AlertDialogClose
                  value="secondary"
                  data-agent-confirm={req().message}
                  class={`${BUTTON} w-full border-danger text-danger`}
                >
                  {req().opts.secondaryLabel}
                </AlertDialogClose>
              </Show>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Show>
  )
}
