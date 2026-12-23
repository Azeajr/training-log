import type { JSX } from '@solidjs/web'
import Button from './Button'

interface Props {
  active: boolean
  onClick: () => void
  children: JSX.Element
  class?: string
  // Set while the chip's own value is not yet known — a group seeded with
  // defaults and then overwritten by an awaited load must not accept a choice
  // it is about to undo (F49).
  disabled?: boolean
  // Accessible name, for chips whose visible content is a bare glyph (the
  // list-indent arrows). Text chips carry their own name and leave this unset.
  ariaLabel?: string
}

// A selectable bordered chip — the app's one-of-N toggle idiom (supplemental
// template, deload mode, lift type). Sharp border, hard accent flip on select;
// an unselected chip invites with a hover→accent. One source of truth so every
// toggle group across Settings/Setup reads identically. The `class` slot carries
// per-site layout (e.g. `flex-1`); the color/state contract stays here.
export default function ToggleChip(props: Props) {
  return (
    <Button
      onClick={props.onClick}
      disabled={props.disabled}
      aria-label={props.ariaLabel}
      aria-pressed={`${props.active}`}
      class={`border px-2 py-1 text-xs font-mono tracking-widest transition-colors disabled:opacity-40 ${
        props.active
          ? 'border-accent text-accent'
          : 'border-border text-muted hover:border-accent hover:text-accent'
      } ${props.class ?? ''}`}
    >
      {props.children}
    </Button>
  )
}
