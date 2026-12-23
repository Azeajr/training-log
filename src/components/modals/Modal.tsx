import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/solid/dialog'
import { Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import Rule from '../layout/Rule'

// The one place the app's dialogs are built: UI SDK owns the role, focus, the
// trap, Escape and the top layer; the call sites supply only their content.
//
// ── Which variant ────────────────────────────────────────────────────────────
// Both were already in the codebase and both are right for what they were doing,
// so neither was thrown away — but the choice is now made here, deliberately,
// rather than re-decided from scratch by whoever writes the next overlay:
//
//   card   — a bounded decision the user can answer without scrolling: a
//            confirmation, a short form, a summary. Centered over a scrim so the
//            page stays visible behind it and the modal reads as a detour.
//   sheet  — a list or form long enough to scroll. Full-bleed, because a
//            scrolling card inside a scrim is two nested scroll regions on a
//            phone, and the page behind it is not context the user needs.
//
// If neither fits, widen one of these two rather than adding a third.
type Variant = 'card' | 'sheet'

// What stays usable while a dialog makes the rest of the page inert.
export const PERSISTENT_ELEMENTS = ['[data-layout-anchor="capture-control"]']

// Shared with ConfirmationDialog, which is an alert dialog and so has its own parts.
export const BACKDROP_CLASS = 'fixed inset-0 bg-black/80 motion-safe:transition-opacity duration-150 data-starting-style:opacity-0'
export const CARD_CLASS = 'fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain bg-surface border text-text p-6 font-mono focus:outline-none'
export const CARD_TITLE_CLASS = 'uppercase tracking-widest text-sm mb-4 wrap-break-word text-balance'

const SHEET_CLASS = 'fixed inset-0 m-0 w-full h-full max-w-none max-h-none border-0 bg-bg text-text px-4 overflow-y-auto overscroll-contain focus:outline-none'

interface Props {
  /**
   * Visible title. Rendered per variant (a sheet header row, a card heading) and
   * wired to `aria-labelledby`, so the accessible name can't drift from what's
   * on screen. Prefer this over `label`.
   */
  title?: string
  /**
   * Accessible name. Needed when there is no visible title, or when the title is
   * too terse to identify the dialog on its own ("TM ADJUSTMENT" — for which
   * lift?). Precedence is explicit-wins: `labelledBy`, then `label`, then the
   * rendered `title`.
   */
  label?: string
  /** Id of an element inside the dialog that already names it. */
  labelledBy?: string
  onClose: () => void
  variant?: Variant
  /**
   * Where focus lands on open. `first` (default) is the ordinary case. `container`
   * is for dialogs whose first control is destructive — landing on it would arm
   * a delete under the next Enter keypress.
   */
  initialFocus?: 'first' | 'container'
  /**
   * A handler owned by this dialog is in flight. Suppresses every close path
   * Modal itself owns — Escape and "← BACK" — so the dialog cannot be dismissed
   * into a second, concurrent run of the same work.
   *
   * This belongs here rather than at the call site: Modal owns Escape, so a
   * dialog's own buttons have no way to gate it. Tapping ACCEPT and then pressing Escape while the
   * handler awaited fired both callbacks, which is one tap and one keypress away
   * from running a non-idempotent write twice.
   *
   * Call sites pass the same flag to their buttons' `disabled`; this covers only
   * the paths Modal controls.
   */
  busy?: boolean
  /** Card headings are accent by default; `text` is for a neutral confirm. */
  titleTone?: 'accent' | 'text'
  /**
   * Sheets get a "← BACK" control in the header by default. Set false for a
   * sheet that already offers its own way out lower down.
   */
  backButton?: boolean
  /** Extra classes for the panel: a card's border color and width, mostly. */
  class?: string
  children: JSX.Element
}

export default function Modal(props: Props) {
  const sheet = () => props.variant === 'sheet'
  const titled = () => !!props.title && !props.labelledBy && !props.label

  // Keeps the title from being announced twice when the dialog is named another
  // way: only the title part that names the dialog is a UI SDK title.
  const Heading = (p: { class: string }) => (
    <Show when={titled()} fallback={<h2 class={p.class}>{props.title}</h2>}>
      <DialogTitle class={p.class}>{props.title}</DialogTitle>
    </Show>
  )

  // The sheet header — "← BACK", the title, and a spacer that keeps the title
  // optically centered against the back button. Three call sites hand-rolled
  // this identically; it lives here now so a fourth can't drift.
  const header = () => (
    <Show when={props.title}>
      <div class="flex items-center justify-between gap-2 mb-4">
        <Show when={props.backButton !== false} fallback={<div class="w-14 shrink-0" />}>
          {/* Never shrinks: as a flex item it gave way beside the rule on a
              375px phone and broke "← BACK" over two lines, into the dashes. */}
          <DialogClose
            disabled={props.busy}
            class="shrink-0 whitespace-nowrap min-h-11 text-muted hover:text-text active:text-text text-xs tracking-widest disabled:opacity-40"
          >
            ← BACK
          </DialogClose>
        </Show>
        {/* The sr-only heading is what names the dialog, so the drawn one is hidden. */}
        <Heading class="sr-only" />
        <Rule level={0} label={props.title!} class="text-muted" aria-hidden="true" />
        <div class="w-14 shrink-0" />
      </div>
    </Show>
  )

  return (
    // Open for as long as it is mounted: the caller decides when it goes, so a
    // refused close (Escape on an unsaved form) simply leaves it where it is.
    <Dialog
      open
      onOpenChange={open => { if (!open) props.onClose() }}
      dismissible={!props.busy}
      closeOnOutsidePress={false}
      persistentElements={PERSISTENT_ELEMENTS}
    >
      <Show when={!sheet()}>
        <DialogBackdrop class={BACKDROP_CLASS} />
      </Show>
      <DialogContent
        initialFocus={props.initialFocus === 'container' ? 'content' : 'auto'}
        aria-label={props.labelledBy ? undefined : props.label}
        aria-labelledby={props.labelledBy}
        class={`${sheet() ? SHEET_CLASS : CARD_CLASS} ${props.class ?? ''}`}
        style={sheet()
          ? {
              'padding-top': 'max(1rem, env(safe-area-inset-top, 0px))',
              'padding-bottom': 'max(1rem, env(safe-area-inset-bottom, 0px))',
            }
          : undefined}
      >
        <Show
          when={sheet()}
          fallback={
            <>
              <Show when={props.title}>
                <Heading class={`${CARD_TITLE_CLASS} ${props.titleTone === 'text' ? 'text-text' : 'text-accent'}`} />
              </Show>
              {props.children}
            </>
          }
        >
          {header()}
          {props.children}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
