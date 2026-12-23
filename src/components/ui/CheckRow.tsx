import { Checkbox, CheckboxIndicator } from '@ui-sdk/solid/checkbox'
import type { JSX } from '@solidjs/web'

export const CHECKBOX = 'shrink-0 inline-flex items-center justify-center size-6 min-h-0 min-w-0 border-2 border-border bg-surface text-on-accent text-sm leading-none '
  + 'data-checked:border-accent data-checked:bg-accent data-disabled:opacity-40'

interface Props {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** When the visible text beside the box doesn't identify it on its own. */
  ariaLabel?: string
  class?: string
  children: JSX.Element
}

/** A checkbox and its label, all of it a tap target. */
export default function CheckRow(props: Props) {
  return (
    <label class={`flex items-center gap-3 min-h-11 ${props.class ?? ''}`}>
      <Checkbox
        checked={props.checked}
        onCheckedChange={checked => props.onChange(checked === true)}
        disabled={props.disabled}
        aria-label={props.ariaLabel}
        class={CHECKBOX}
      >
        <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
      </Checkbox>
      {props.children}
    </label>
  )
}
