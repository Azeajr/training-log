import { Toggle } from '@ui-sdk/solid/toggle'
import type { JSX } from '@solidjs/web'
import { CHIP, CHIP_PRESSED } from './styles'

interface Props {
  active: boolean
  onChange: (active: boolean) => void
  children: JSX.Element
  class?: string
  disabled?: boolean
  // Accessible name, for chips whose visible content is a bare glyph.
  ariaLabel?: string
}

// A chip that is on or off by itself: any number of them can be on. For one of
// N use ChoiceChips, and for a setting that is ON or OFF, SwitchRow.
export default function ToggleChip(props: Props) {
  return (
    <Toggle
      pressed={props.active}
      onPressedChange={active => props.onChange(active)}
      disabled={props.disabled}
      aria-label={props.ariaLabel}
      class={`${CHIP} ${CHIP_PRESSED} ${props.class ?? ''}`}
    >
      {props.children}
    </Toggle>
  )
}
