import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/solid/collapsible'
import { Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import FoldGlyph from './FoldGlyph'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What the trigger shows before the fold glyph. */
  trigger: JSX.Element
  /** The trigger's name, when what it shows is not enough. */
  ariaLabel?: string
  triggerClass?: string
  glyphClass?: string
  class?: string
  panelClass?: string
  /** Controls that share the trigger's row. */
  actions?: JSX.Element
  /** Wraps the trigger in a heading, for a fold that is a section of its page. */
  heading?: boolean
  /** Unmount the closed panel: for content that loads or resets when opened. */
  unmount?: boolean
  children: JSX.Element
}

/** The app's one disclosure. A closed panel can still be found with the browser's search, which opens it. */
export default function Fold(props: Props) {
  const trigger = () => (
    <CollapsibleTrigger
      aria-label={props.ariaLabel}
      class={`${props.triggerClass ?? 'w-full flex items-center gap-2 text-left min-h-11'}`}
    >
      {props.trigger}
      <FoldGlyph expanded={props.open} class={props.glyphClass} />
    </CollapsibleTrigger>
  )
  const head = () => (
    <Show when={props.heading} fallback={trigger()}>
      <h2 class="flex-1 min-w-0">{trigger()}</h2>
    </Show>
  )
  return (
    <Collapsible open={props.open} onOpenChange={open => props.onOpenChange(open)} class={props.class}>
      <Show when={props.actions} fallback={head()}>
        <div class="flex items-center justify-between gap-2">
          {head()}
          {props.actions}
        </div>
      </Show>
      <CollapsiblePanel hiddenUntilFound={!props.unmount} class={props.panelClass}>
        {props.children}
      </CollapsiblePanel>
    </Collapsible>
  )
}
