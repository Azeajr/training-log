import { announce } from '@ui-sdk/core'
import {
  NumberInput, NumberInputControl, NumberInputDecrement, NumberInputGroup, NumberInputIncrement,
} from '@ui-sdk/solid/number-input'

interface Props {
  value: number
  onChange: (v: number) => void
  step?: number
  min?: number
  max?: number
  // Test hook only — feeds `data-testid`, never announced.
  label?: string
  // What this stepper adjusts, in the user's words ("weight", "reps",
  // "bar weight"). Names the field and its −/+ buttons.
  fieldLabel?: string
  /** Withhold interaction entirely — e.g. while the real value is still loading. */
  disabled?: boolean
  // Marks the value as directly editable. Set this where the jump is large and
  // routine (an AMRAP's reps) and typing beats stepping.
  emphasized?: boolean
  /** Take the width of the row, for bigger targets between sets. */
  fill?: boolean
}

const fmt = (v: number) => v % 1 === 0 ? String(v) : v.toFixed(1)
const safeAdd = (a: number, b: number) => Math.round((a + b) * 10) / 10

// The NumberInput snaps every value to its own step, and a load is not on a
// grid: a 137.5 training max stepped by 5 goes to 142.5, and a typed 101.3 stays
// 101.3. So it steps by the smallest amount it can, which says which way and how
// far a press asked for, and `stepped` applies the real one.
const UNIT = 0.01
const LARGE = 10

const BUTTON = 'min-w-11 min-h-11 border border-border text-muted px-2 py-3 hover:text-text active:bg-surface-high '
  + 'data-disabled:opacity-30 select-none touch-manipulation'

export default function Stepper(props: Props) {
  const min = () => props.min ?? 0
  const max = () => props.max ?? Infinity

  const stepped = (asked: number) => {
    const moved = asked - props.value
    const size = Math.abs(moved) > UNIT * LARGE / 2 ? LARGE : 1
    const next = safeAdd(props.value, Math.sign(moved) * size * (props.step ?? 1))
    return Math.min(max(), Math.max(min(), next))
  }

  return (
    <NumberInput
      value={props.value}
      min={min()}
      max={max()}
      step={UNIT}
      largeStep={UNIT * LARGE}
      disabled={props.disabled}
      format={{ maximumFractionDigits: 1, useGrouping: false }}
      onValueChange={(value, details) => {
        // Half-typed text is not a value yet: it arrives as `input-commit`.
        if (value === null || details.reason === 'input-change') { details.cancel(); return }
        const jumped = value === min() || value === max()
        props.onChange(details.reason === 'input-commit' || (details.reason === 'step-key' && jumped) ? value : stepped(value))
      }}
      // Once a press ends, not on every repeat, which would queue up the values
      // scrubbed past. Focus stays out of the field, so nothing else reads it.
      onValueCommit={(_, details) => {
        if (details.reason === 'increment-press' || details.reason === 'decrement-press') {
          announce(`${props.fieldLabel ? `${props.fieldLabel} ` : ''}${fmt(props.value)}`)
        }
      }}
      class={`font-mono ${props.fill ? 'flex-1 min-w-36' : 'w-fit'}`}
      data-testid={props.label ? `stepper-${props.label}` : 'stepper'}
    >
      <NumberInputGroup class="flex items-stretch">
        <NumberInputDecrement aria-label={props.fieldLabel ? `Decrease ${props.fieldLabel}` : 'Decrease'} class={`${BUTTON} ${props.fill ? 'flex-1 max-w-20 text-lg' : ''}`}>
          −
        </NumberInputDecrement>
        <NumberInputControl
          data-testid="stepper-input"
          aria-label={props.fieldLabel ?? 'Value'}
          enterkeyhint="done"
          onFocus={e => e.currentTarget.select()}
          class={`bg-surface border-y text-text font-mono px-1 py-2 ${props.fill ? 'flex-1 min-w-14 text-xl' : 'w-14 text-base'} text-center focus:border-accent focus:outline-2 focus:-outline-offset-2 focus:outline-accent disabled:opacity-60 ${
            props.emphasized
              ? 'border-accent underline decoration-dotted decoration-faint underline-offset-4'
              : 'border-border'
          }`}
        />
        <NumberInputIncrement aria-label={props.fieldLabel ? `Increase ${props.fieldLabel}` : 'Increase'} class={`${BUTTON} ${props.fill ? 'flex-1 max-w-20 text-lg' : ''}`}>
          +
        </NumberInputIncrement>
      </NumberInputGroup>
    </NumberInput>
  )
}
