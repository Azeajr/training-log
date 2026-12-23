import { Field, FieldDescription, FieldLabel } from '@ui-sdk/solid/field'
import { Switch } from '@ui-sdk/solid/switch'
import { Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { CHIP, CHIP_CHECKED } from './styles'

interface Props {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** What on and off mean, under the row. */
  children?: JSX.Element
  class?: string
}

/** A setting that is ON or OFF. */
export default function SwitchRow(props: Props) {
  return (
    <Field class={props.class}>
      <div class="flex items-center justify-between gap-3 py-1">
        <FieldLabel class="flex-1 text-muted text-xs uppercase tracking-widest">{props.label}</FieldLabel>
        <Switch
          checked={props.checked}
          onCheckedChange={checked => props.onChange(checked)}
          disabled={props.disabled}
          class={`${CHIP} ${CHIP_CHECKED}`}
        >
          <span aria-hidden="true">{props.checked ? 'ON' : 'OFF'}</span>
        </Switch>
      </div>
      <Show when={props.children}>
        <FieldDescription class="text-muted text-xs mt-1">{props.children}</FieldDescription>
      </Show>
    </Field>
  )
}
