import { Separator } from '@ui-sdk/solid/separator'
import { Dynamic } from '@solidjs/web'
import { Show } from 'solid-js'

const FILL = '-'.repeat(80)

interface Props {
  label?: string
  class?: string
  // Classes for the label span only — e.g. an underline that should mark the
  // tappable label without underlining the dash fill too.
  labelClass?: string
  // Trailing info rendered after the label but outside the labelClass span —
  // e.g. ". WEEK 2" stays plain while the lift name carries the underline.
  labelSuffix?: string
  // Set when a caller supplies the accessible name some other way and this
  // instance is pure decoration (the dashes read as noise otherwise).
  'aria-hidden'?: 'true' | 'false'
  /** Its heading level. 0 inside a button or a heading, where one can't nest. */
  level?: 0 | 2 | 3
}

export default function Rule(props: Props) {
  const look = () => `flex overflow-hidden whitespace-pre text-xs tracking-widest uppercase ${props.class ?? 'text-muted'}`
  return (
    <Show
      when={props.label}
      fallback={<Separator class={look()}><span aria-hidden="true">{FILL}</span></Separator>}
    >
      <Dynamic component={props.level === 0 ? 'div' : `h${props.level ?? 2}`} aria-hidden={props['aria-hidden']} class={look()}>
        {/* The dashes are the look; they are not the name (F64). */}
        <span aria-hidden="true" class="shrink-0 text-accent">--- </span>
        {/* The label gives way before anything after it: a long name must not
            clip a lift's ". WEEK 4 . DELOAD" or a PT run's "1/3" off a phone
            with nothing to say anything was missing. */}
        <span class={`truncate ${props.labelClass ?? ''}`}>{props.label}</span>
        <Show when={props.labelSuffix}><span class="shrink-0">{` ${props.labelSuffix}`}</span></Show>
        <span aria-hidden="true" class="flex-1 min-w-0 overflow-hidden opacity-50 mask-r-from-20%"> {FILL}</span>
      </Dynamic>
    </Show>
  )
}
