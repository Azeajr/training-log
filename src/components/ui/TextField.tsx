import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/solid/field'
import { Input } from '@ui-sdk/solid/input'
import { Textarea } from '@ui-sdk/solid/textarea'
import { Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { FIELD } from './styles'

interface Props {
  /** Unique on the page: an sr-only prefix says which row this is. */
  label: JSX.Element
  /** Only where the label is already on screen right beside the field. */
  hideLabel?: boolean
  ref?: (el: HTMLInputElement) => void
  value: string
  onChange: (value: string) => void
  hint?: string
  error?: string | null
  placeholder?: string
  onEnter?: () => void
  onBlur?: () => void
  /** Focus the field as it appears: for one the user just asked for. */
  autofocus?: boolean
  type?: 'text' | 'url' | 'search'
  enterkeyhint?: JSX.InputHTMLAttributes<HTMLInputElement>['enterkeyhint']
  autocapitalize?: JSX.InputHTMLAttributes<HTMLInputElement>['autocapitalize']
  disabled?: boolean
  /** More than one line, growing with its text from this many. */
  rows?: number
  class?: string
}

export default function TextField(props: Props) {
  return (
    <Field invalid={props.error ? true : undefined} class={`min-w-0 ${props.class ?? ''}`}>
      <FieldLabel class={props.hideLabel ? 'sr-only' : 'block mb-1 text-muted text-xs uppercase tracking-widest'}>
        {props.label}
      </FieldLabel>
      <Show when={props.hint}>
        <FieldDescription class="text-muted text-xs mb-1">{props.hint}</FieldDescription>
      </Show>
      <Show
        when={props.rows}
        fallback={
          <Input
            ref={el => props.ref?.(el)}
            type={props.type ?? 'text'}
            value={props.value}
            onValueChange={value => props.onChange(value)}
            onKeyDown={e => {
              // Enter that only accepts an input method's suggestion is not a submit.
              if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || !props.onEnter) return
              e.preventDefault()
              props.onEnter()
            }}
            onBlur={() => props.onBlur?.()}
            autofocus={props.autofocus}
            placeholder={props.placeholder}
            disabled={props.disabled}
            autocomplete="off"
            autocapitalize={props.autocapitalize}
            enterkeyhint={props.enterkeyhint ?? 'done'}
            class={FIELD}
          />
        }
      >
        <Textarea
          value={props.value}
          onValueChange={value => props.onChange(value)}
          rows={props.rows}
          autoResize
          placeholder={props.placeholder}
          disabled={props.disabled}
          class={`${FIELD} max-h-[50dvh]`}
        />
      </Show>
      <Show when={props.error}>
        <FieldError match role="alert" class="text-danger text-xs mt-1">✕ {props.error}</FieldError>
      </Show>
    </Field>
  )
}
