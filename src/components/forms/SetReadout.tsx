import type { BandLoad } from '../../types/domain'
import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { bandsLabel } from '../../lib/band-loading'
import Button from '../ui/Button'

interface Props {
  bandLoad?: BandLoad | null
  weight: number | null | undefined
  // Pre-formatted value: reps ("5"), AMRAP ("5+"), time ("30s"), distance
  // ("100ft"), or "" to omit the "× value" entirely.
  value: string
  /** xl: a screen's headline set. lg: the set being logged. sm: a row in a list. */
  size?: 'xl' | 'lg' | 'sm'
  leading?: JSX.Element // e.g. "Set 1:"
  badges?: JSX.Element // AMRAP / JOKER tags — tone owned by the caller
  trailing?: JSX.Element // e1RM, "done", undo — pushed right with ml-auto by caller
  onClick?: () => void
  weightTestId?: string
  // Fixed-width right-aligned weight, for stacked rows that need a column.
  alignWeight?: boolean
  // Row text tone; defaults to text-text (lg) / text-muted (sm).
  tone?: string
  class?: string
}

// The set "readout" — the `<weight>lb × <value>` line shown for every set in
// every logger (main, cross, accessory; active, upcoming, completed). One
// source of truth for the format so the loggers read identically; size + slots
// absorb the per-state differences. Weight and "lb" stay adjacent in the text
// (margin is CSS-only) so substring assertions like "135lb" keep working.
export default function SetReadout(props: Props) {
  const xl = () => props.size === 'xl'
  const lg = () => props.size === 'lg' || xl()
  const hover = () => (props.onClick ? 'hover:text-text-dim' : '')
  const rowClass = () =>
    `flex flex-wrap gap-3 ${lg() ? 'items-baseline' : 'items-center text-sm'} ${props.tone ?? (lg() ? 'text-text' : 'text-muted')} ${props.class ?? ''}`

  // The readout itself, without the trailing slot. Kept separate because the
  // trailing slot holds an InlineConfirm at the real call sites, and a <Button>
  // wrapping the whole row would nest interactive content — invalid, and the
  // inner control becomes unreachable.
  const readout = () => (
    <>
      {props.leading}
      <Show when={props.weight != null}>
        <span
          data-testid={props.weightTestId}
          class={`font-mono ${xl() ? 'text-6xl leading-none font-semibold tracking-tighter text-text lit' : lg() ? 'text-4xl leading-none font-semibold tracking-tight text-text' : ''} ${props.alignWeight ? 'w-16 text-right' : ''} ${hover()}`}
        >
          {props.weight}<span class={lg() ? 'text-base font-normal tracking-normal text-muted ml-1' : ''}>lb</span>
        </span>
      </Show>
      <Show when={props.value !== ''}>
        <span class={`${xl() ? 'text-3xl text-text' : lg() ? 'text-2xl text-text' : ''} ${hover()}`}>× {props.value}</span>
      </Show>
      <Show when={props.bandLoad}>
        <span class="text-faint text-xs">{bandsLabel(props.bandLoad!.bands) || 'Unassisted'} · raw {props.bandLoad!.rawLoad}lb · +{props.bandLoad!.addedWeight}lb</span>
      </Show>
      {props.badges}
    </>
  )

  return (
    <div class={rowClass()}>
      {/* A real <Button> when the row does something, not a div with
          cursor-pointer: this is the app's only affordance for editing an
          already logged set, so as a div it was pointer-only and unreachable by
          keyboard or switch access (WCAG 2.1.1). AccessoryLog.tsx:92-94 states
          the same standard — "keyboard support comes free". */}
      <Show
        when={props.onClick}
        fallback={readout()}
      >
        <Button
          onClick={() => props.onClick!()}
          class={`flex flex-wrap gap-3 ${lg() ? 'items-baseline' : 'items-center'} text-left cursor-pointer`}
        >
          {readout()}
        </Button>
      </Show>
      {props.trailing}
    </div>
  )
}
