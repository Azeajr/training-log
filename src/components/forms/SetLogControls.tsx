import type { JSX } from '@solidjs/web'
import Stepper from './Stepper'
import Button from '../ui/Button'

// Shared label + control row. One source of truth for how every weight/reps/
// duration field is labelled so the act of entering a set looks identical
// across the main, cross-lift, and accessory loggers.
export function FieldRow(props: { label: string; children: JSX.Element }) {
  return (
    // Wraps when large text or a narrow column leaves the field no room beside it.
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-xs text-muted uppercase tracking-widest w-10 shrink-0">{props.label}</span>
      {props.children}
    </div>
  )
}

interface Props {
  weight: number
  onWeightChange: (v: number) => void
  weightStep?: number
  weightMin?: number
  weightControls?: JSX.Element
  // Value FieldRow(s): reps for main/cross, reps|time|distance for accessory.
  children: JSX.Element
  onLog: () => void
  logLabel?: string
  /** The page's current set. Independent blocks log beside it with an outline. */
  primary?: boolean
}

// The active-set input cluster: an always-visible weight stepper, the value
// rows, and the LOG button — laid out identically across the main, cross-lift,
// and accessory loggers. The header readout + container chrome stay with each
// caller; only the input act is unified here.
export default function SetLogControls(props: Props) {
  return (
    <div class="mt-2.5 flex flex-col gap-2">
      {props.weightControls ?? <FieldRow label="wt">
        <Stepper
          value={props.weight}
          onChange={props.onWeightChange}
          step={props.weightStep ?? 2.5}
          min={props.weightMin ?? 0}
          label="weight"
          fieldLabel="weight"
          fill
        />
      </FieldRow>}
      {props.children}
      <Button
        onClick={props.onLog}
        class={`w-full py-3 font-mono text-sm tracking-widest ${props.primary ? 'action' : 'border border-accent text-accent'}`}
      >
        {props.logLabel ?? 'LOG'}
      </Button>
    </div>
  )
}
