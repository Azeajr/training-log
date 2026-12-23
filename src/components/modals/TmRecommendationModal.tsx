import { createSignal, untrack } from 'solid-js'
import Modal from './Modal'
import { useSingleFlight } from '../../hooks/use-single-flight'
import Button from '../ui/Button'

interface Props {
  liftName: string
  currentTm: number
  suggestedTm: number
  onAccept: (newTm: number) => void | Promise<void>
  onDismiss: () => void | Promise<void>
}

export default function TmRecommendationModal(props: Props) {
  // Single-flight: these callbacks write training maxes, which are not
  // idempotent, and Modal owns close paths a call site cannot gate.
  const { busy, guard } = useSingleFlight()
  const [value, setValue] = createSignal(untrack(() => props.suggestedTm))

  return (
    // Escape keeps the current TM — the same outcome as the KEEP CURRENT button.
    <Modal
      title="TM ADJUSTMENT"
      label={`Training max adjustment for ${props.liftName}`}
      onClose={() => { void guard(props.onDismiss)() }}
      busy={busy()}
      class="border-accent max-w-sm"
    >
      <div>
        <div class="text-muted text-xs -mt-3 mb-4 uppercase tracking-widest">{props.liftName}</div>
        <div class="mb-4 space-y-1 text-sm">
          <div class="flex justify-between">
            <span class="text-muted">Current TM</span>
            <span class="text-text">{props.currentTm} lbs</span>
          </div>
          <div class="flex justify-between">
            <span class="text-muted">Suggested</span>
            <span class="text-accent">{props.suggestedTm} lbs</span>
          </div>
        </div>
        <div class="flex items-center justify-between border border-border px-3 py-2 mb-6">
          <Button
            onClick={() => setValue(v => Math.max(45, v - 5))}
            aria-label="Decrease training max"
            class="text-muted text-lg leading-none px-2 hover:text-text"
          >−</Button>
          <span class="text-text text-sm tracking-widest" aria-live="polite">{value()} lbs</span>
          <Button
            onClick={() => setValue(v => v + 5)}
            aria-label="Increase training max"
            class="text-muted text-lg leading-none px-2 hover:text-text"
          >+</Button>
        </div>
        <Button
          onClick={() => { void guard(() => props.onAccept(value()))() }}
          disabled={busy()}
          class="w-full border border-accent text-accent py-3 text-xs tracking-widest font-mono mb-2 disabled:opacity-40"
        >
          UPDATE TM
        </Button>
        <Button
          onClick={() => { void guard(props.onDismiss)() }}
          disabled={busy()}
          class="w-full border border-border text-muted py-3 text-xs tracking-widest font-mono hover:border-accent hover:text-muted disabled:opacity-40"
        >
          KEEP CURRENT
        </Button>
      </div>
    </Modal>
  )
}
