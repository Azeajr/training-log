import { createSignal, untrack } from 'solid-js'
import ChoiceChips from '../ui/ChoiceChips'
import Button from '../ui/Button'
import TextField from '../ui/TextField'
import Stepper from './Stepper'
import type { DraftLiftFields } from '../modals/LiftSetupModal'

export const NEW_LIFT: DraftLiftFields = { name: '', progressionIncrement: 5, baseWeight: 95, liftType: 'upper' }

const LIFT_TYPES = [{ value: 'upper', label: 'upper' }, { value: 'lower', label: 'lower' }] as const
const PRIMARY = 'border border-accent text-accent px-3 py-2 text-xs tracking-widest uppercase'
const QUIET = 'text-muted px-3 py-2 text-xs tracking-widest uppercase hover:text-text'

// Pressing the button with no name says what is missing, where a disabled
// button would leave you to work it out.
function nameCheck() {
  const [missing, setMissing] = createSignal(false)
  let input: HTMLInputElement | undefined
  return {
    ref: (el: HTMLInputElement) => { input = el },
    error: () => missing() ? 'Enter a name for the lift.' : null,
    clear: () => setMissing(false),
    passes: (name: string) => {
      if (name.trim()) return true
      setMissing(true)
      input?.focus()
      return false
    },
  }
}

function IncrementRow(props: { value: number; onChange: (value: number) => void }) {
  return (
    <div class="flex items-center gap-2">
      <span class="text-muted text-xs w-20" aria-hidden="true">increment</span>
      <Stepper value={props.value} onChange={props.onChange} step={5} min={0} max={50} fieldLabel="progression increment" />
      <span class="text-muted text-xs">lb</span>
    </div>
  )
}

/**
 * The fields of a lift that doesn't exist yet. The draft lives with the screen,
 * which gets it back when the setup modal that follows is cancelled.
 */
export function AddLiftForm(props: {
  draft: DraftLiftFields
  onChange: (changes: Partial<DraftLiftFields>) => void
  onAdd: () => void
  onCancel: () => void
}) {
  const name = nameCheck()
  const add = () => { if (name.passes(props.draft.name)) props.onAdd() }
  return (
    <div class="flex flex-col gap-3 mt-2">
      <TextField
        ref={name.ref}
        label="Lift name"
        value={props.draft.name}
        onChange={value => { name.clear(); props.onChange({ name: value }) }}
        onEnter={add}
        error={name.error()}
        autofocus
      />
      <IncrementRow value={props.draft.progressionIncrement} onChange={progressionIncrement => props.onChange({ progressionIncrement })} />
      <div class="flex items-center gap-2">
        <span class="text-muted text-xs w-20" aria-hidden="true">base wt</span>
        <Stepper value={props.draft.baseWeight} onChange={baseWeight => props.onChange({ baseWeight })} step={5} min={0} max={500} fieldLabel="base weight" />
        <span class="text-muted text-xs">lb</span>
      </div>
      <ChoiceChips label="body" value={props.draft.liftType} onChange={liftType => props.onChange({ liftType })} options={LIFT_TYPES} />
      <div class="flex gap-3">
        <Button onClick={add} class={PRIMARY}>ADD</Button>
        <Button onClick={() => props.onCancel()} class={QUIET}>cancel</Button>
      </div>
    </div>
  )
}

/** A roster row's name and increment, in place of the row. */
export function EditLiftForm(props: {
  lift: { name: string; progressionIncrement: number }
  onSave: (changes: { name: string; progressionIncrement: number }) => Promise<void>
  onCancel: () => void
}) {
  const [draft, setDraft] = createSignal(untrack(() => ({
    name: props.lift.name, progressionIncrement: props.lift.progressionIncrement,
  })))
  const name = nameCheck()
  const save = async () => {
    if (name.passes(draft().name)) await props.onSave({ ...draft(), name: draft().name.trim() })
  }
  return (
    <div class="flex flex-col gap-3 py-2">
      <TextField
        ref={name.ref}
        label="Lift name"
        value={draft().name}
        onChange={value => { name.clear(); setDraft(d => ({ ...d, name: value })) }}
        onEnter={() => void save()}
        error={name.error()}
        autofocus
      />
      <IncrementRow value={draft().progressionIncrement} onChange={progressionIncrement => setDraft(d => ({ ...d, progressionIncrement }))} />
      <div class="flex gap-3">
        <Button onClick={save} class={PRIMARY}>SAVE</Button>
        <Button onClick={() => props.onCancel()} class={QUIET}>cancel</Button>
      </div>
    </div>
  )
}
