import { Show } from 'solid-js'
import Stepper from './Stepper'
import ChoiceChips from '../ui/ChoiceChips'
import TextField from '../ui/TextField'
import type { ExerciseCategory, PlateMode } from '../../types/domain'
import { EXERCISE_CATEGORIES, CATEGORY_LABEL } from '../../lib/assistance'
import { PLATE_MODE_LABEL, PLATE_MODES } from '../../lib/plate-loading'
import Button from '../ui/Button'

const CATEGORIES = EXERCISE_CATEGORIES.map(value => ({ value, label: CATEGORY_LABEL[value].toUpperCase() }))
const MODES = PLATE_MODES.map(value => ({ value, label: PLATE_MODE_LABEL[value] }))

interface Props {
  name: string
  onNameChange: (v: string) => void
  nameError?: string | null
  increment: number | null
  onIncrementChange: (v: number) => void
  category?: ExerciseCategory
  onCategoryChange?: (v: ExerciseCategory) => void
  plateMode?: PlateMode
  onPlateModeChange?: (v: PlateMode) => void
  implementBase?: number
  onImplementBaseChange?: (v: number) => void
  onSave: () => void
  onCancel: () => void
  fullWidth?: boolean
}

export default function ExerciseEditor(props: Props) {
  return (
    <div onKeyDown={e => { if (e.key === 'Escape') props.onCancel() }} class={`flex flex-col gap-3${props.fullWidth ? ' flex-1' : ''}`}>
      <TextField
        label="Exercise name"
        value={props.name}
        onChange={v => props.onNameChange(v)}
        onEnter={() => props.onSave()}
        error={props.nameError}
        autofocus
      />
      <Show when={props.onCategoryChange}>
        <ChoiceChips label="Category" value={props.category ?? 'push'} onChange={c => props.onCategoryChange!(c)} options={CATEGORIES} />
      </Show>
      <Show when={props.onPlateModeChange}>
        <ChoiceChips label="Plates" value={props.plateMode ?? 'none'} onChange={m => props.onPlateModeChange!(m)} options={MODES} />
        <Show when={(props.plateMode ?? 'none') !== 'none' && props.onImplementBaseChange}>
          <div class="flex items-center gap-2">
            <span class="text-muted text-xs uppercase tracking-widest w-20">Base lb</span>
            <Stepper value={props.implementBase ?? 0} onChange={props.onImplementBaseChange!} step={5} min={0} max={200} fieldLabel="implement base weight" />
          </div>
        </Show>
      </Show>
      <Show when={props.increment !== null}>
        <div class="flex items-center gap-2">
          <span class="text-muted text-xs uppercase tracking-widest w-20">Increment</span>
          <Stepper value={props.increment!} onChange={props.onIncrementChange} step={2.5} min={0} fieldLabel="increment" />
          <span class="text-muted text-xs">lb</span>
        </div>
      </Show>
      <div class="flex gap-3">
        <Button onClick={props.onSave} class="border border-accent text-accent px-3 py-2 text-sm font-mono tracking-widest">SAVE</Button>
        <Button onClick={props.onCancel} class="text-muted px-3 text-sm hover:text-text">cancel</Button>
      </div>
    </div>
  )
}
