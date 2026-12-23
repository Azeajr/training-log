import { Radio, RadioGroup } from '@ui-sdk/solid/radio'
import { For, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { CHIP, CHIP_CHECKED } from './styles'

export interface Choice<T extends string> {
  value: T
  label: JSX.Element
}

interface Props<T extends string> {
  /** What is being chosen. Shown beside the chips unless `hideLabel`. */
  label: string
  hideLabel?: boolean
  /** null while nothing is chosen. */
  value: T | null
  onChange: (value: T) => void
  options: readonly Choice<T>[]
  // Set while the group's own value is not yet known — one seeded with defaults
  // and then overwritten by an awaited load must not accept a choice it is
  // about to undo (F49).
  disabled?: boolean
  class?: string
  chipClass?: string
}

// One of N, all of them in view: supplemental template, plate mode, lift type.
// Not a select, which opens the OS picker for a choice the rest of the app
// makes in place.
export default function ChoiceChips<T extends string>(props: Props<T>) {
  const group = () => (
    <RadioGroup<T>
      aria-label={props.label}
      value={props.value}
      onValueChange={value => { if (value !== null) props.onChange(value) }}
      disabled={props.disabled}
      class={props.class ?? 'flex gap-1.5 flex-wrap'}
    >
      <For each={props.options} keyed={false}>
        {option => (
          <Radio value={option().value} class={`${CHIP} ${CHIP_CHECKED} ${props.chipClass ?? ''}`}>
            {option().label}
          </Radio>
        )}
      </For>
    </RadioGroup>
  )
  return (
    <Show when={!props.hideLabel} fallback={group()}>
      <div class="flex items-center gap-2">
        <span aria-hidden="true" class="shrink-0 w-20 text-muted text-xs uppercase tracking-widest">{props.label}</span>
        {group()}
      </div>
    </Show>
  )
}
