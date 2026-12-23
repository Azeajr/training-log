import { Dynamic, type JSX } from '@solidjs/web'

interface Props {
  children: JSX.Element
  // Text tone token; defaults to text-muted. text-faint for a dimmer sub-group.
  tone?: string
  /** Its heading level. 0 inside a button or a heading, where one can't nest. */
  level?: 0 | 3 | 4
  class?: string
}

// The plain section eyebrow — UPPERCASE, tracking-widest, muted. The lighter
// sibling of Rule (which draws the `--- LABEL ---` divider): use SectionLabel
// to head a set list or a form group where a full rule reads too heavy.
export default function SectionLabel(props: Props) {
  return (
    <Dynamic component={props.level === 0 ? 'div' : `h${props.level ?? 3}`} class={`${props.tone ?? 'text-muted'} uppercase text-xs tracking-widest ${props.class ?? ''}`}>
      {props.children}
    </Dynamic>
  )
}
