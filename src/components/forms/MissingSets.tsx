import { For } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { SessionGap } from '../../store/save-failure-store'

interface Props {
  gaps: SessionGap[]
  /** What can be done about one, beside it. */
  actions?: (gap: SessionGap) => JSX.Element
  class?: string
  children?: JSX.Element
}

/** The sets of a finished session the database refused. History says so, and EDIT puts them back. */
export default function MissingSets(props: Props) {
  return (
    <div class={`border border-danger px-2 py-1.5 text-xs ${props.class ?? ''}`}>
      <div class="text-danger uppercase tracking-widest text-[0.625rem] mb-1">
        {props.gaps.length} set{props.gaps.length === 1 ? '' : 's'} failed to save
      </div>
      <For each={props.gaps}>
        {gap => (
          <div class={`flex items-center gap-2 ${props.actions ? 'py-0.5' : ''}`}>
            <span class="text-text-dim flex-1 min-w-0">{gap.describe}</span>
            {props.actions?.(gap)}
          </div>
        )}
      </For>
      {props.children}
    </div>
  )
}
