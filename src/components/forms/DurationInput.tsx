import { createSignal } from 'solid-js'
import { toSeconds, fromSeconds } from '../../lib/calc'
import Stepper from './Stepper'

interface Props {
  value: number | null
  onChange: (seconds: number) => void
  // Prefixed onto the mm/ss steppers' accessible names so two duration inputs
  // on one screen don't both announce as bare "minutes"/"seconds".
  fieldLabel?: string
}

export default function DurationInput(props: Props) {
  // Derived from the value and still writable: typing moves one field at once,
  // and a new value from the parent (a set logged, another row opened) resets
  // both.
  const parts = () => props.value != null ? fromSeconds(props.value) : { mm: 0, ss: 0 }
  const [mm, setMm] = createSignal(() => parts().mm)
  const [ss, setSs] = createSignal(() => parts().ss)

  const prefix = () => props.fieldLabel ? `${props.fieldLabel} ` : ''

  return (
    <div class="flex flex-wrap items-center gap-1 font-mono">
      <Stepper
        value={mm()}
        onChange={v => { setMm(v); props.onChange(toSeconds(v, ss())) }}
        step={1}
        min={0}
        fieldLabel={`${prefix()}minutes`}
      />
      <span class="text-muted">:</span>
      <Stepper
        value={ss()}
        onChange={v => { setSs(v); props.onChange(toSeconds(mm(), v)) }}
        step={1}
        min={0}
        max={59}
        fieldLabel={`${prefix()}seconds`}
      />
    </div>
  )
}
