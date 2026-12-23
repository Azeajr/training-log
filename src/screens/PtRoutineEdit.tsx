import { Field, FieldDescription, FieldLabel } from '@ui-sdk/solid/field'
import { NumberInput, NumberInputControl } from '@ui-sdk/solid/number-input'
import { createEffect, createSignal, For, Show, onSettled } from 'solid-js'
import { useNavigate, useParams } from '@solidjs/router'
import { db } from '../db/index'
import {
  archivePtRoutine,
  formatPtPrescription,
  getPtRoutine,
  savePtRoutine,
  PT_DISTANCE_UNITS,
  PT_MEASURES,
  PT_MEASURE_LABEL,
  PT_RESISTANCE_KINDS,
  PT_RESISTANCE_LABEL,
  type PtExerciseDraft,
} from '../lib/pt'
import { createAsyncRead } from '../lib/async-read'
import { useConfirmation } from '../hooks/use-confirmation'
import { useSingleFlight } from '../hooks/use-single-flight'
import { showToast } from '../store/toast-store'
import {
  clearPtRoutineDraft,
  ptRoutineDraftKey,
  ptRoutineFingerprint,
  readPtRoutineDraft,
  writePtRoutineDraft,
} from '../store/pt-routine-draft'
import Rule from '../components/layout/Rule'
import AsyncErrorBox from '../components/ui/AsyncErrorBox'
import NotesField from '../components/forms/NotesField'
import SectionLabel from '../components/layout/SectionLabel'
import SubLabel from '../components/layout/SubLabel'
import Stepper from '../components/forms/Stepper'
import DurationInput from '../components/forms/DurationInput'
import ChoiceChips from '../components/ui/ChoiceChips'
import Fold from '../components/ui/Fold'
import MoveButtons from '../components/ui/MoveButtons'
import TextField from '../components/ui/TextField'
import { FIELD } from '../components/ui/styles'
import InlineConfirm from '../components/ui/InlineConfirm'
import Button from '../components/ui/Button'

const message = (err: unknown): string =>
  err instanceof Error ? err.message : 'something went wrong'

const MEASURES = PT_MEASURES.map(value => ({ value, label: PT_MEASURE_LABEL[value] }))
const DISTANCE_UNITS = PT_DISTANCE_UNITS.map(value => ({ value, label: value }))
const RESISTANCE_KINDS = PT_RESISTANCE_KINDS.map(value => ({ value, label: PT_RESISTANCE_LABEL[value] }))
const HEIGHT_UNITS = [{ value: 'in', label: 'in' }, { value: 'cm', label: 'cm' }] as const

const title = (draft: PtExerciseDraft, index: number) => draft.name.trim() || `Exercise ${index + 1}`

const emptyDraft = (): PtExerciseDraft => ({
  name: '',
  description: '',
  videoUrl: '',
  sets: 3,
  measure: 'reps',
  targetReps: 10,
  targetSeconds: 30,
  targetDistance: 25,
  distanceUnit: 'yd',
  resistanceKind: 'none',
  // A real number, not null: the stepper below renders `resistanceWeight ?? 10`,
  // so a null draft showed 10 on screen while validation rejected the save as
  // "must be more than 0" — an error about a value the user could see was fine.
  // Every branch of the draft carries a usable value; validatePtExercise is
  // what nulls the ones the chosen kind does not use.
  resistanceWeight: 10,
  resistanceBand: '',
})

/**
 * Build or edit a PT routine.
 *
 * The whole form is a draft: nothing reaches the database until SAVE ROUTINE,
 * which writes the routine and its full exercise list in one transaction.
 * Leaving early — BACK, the back gesture, a killed tab — leaves the database
 * exactly as it was, so a new routine cannot exist half-built and an edit cannot
 * be half-applied.
 *
 * Leaving early no longer costs the work, either. The form parks itself in
 * localStorage whenever it differs from what is saved, so tapping Today and
 * coming back with the browser's Back button finds the routine as it was left.
 * The parked copy is dropped by a successful save or an explicit DISCARD DRAFT,
 * and by nothing else — a save rejected by validation is the moment the draft is
 * worth the most.
 *
 * The drafts keep every target field populated regardless of the selected
 * measure (a reps exercise still carries `targetSeconds: 30`), so toggling
 * between measures does not wipe what the user typed under the other one.
 * `validatePtExercise` is what nulls the irrelevant columns on the way out.
 */
export default function PtRoutineEdit() {
  const params = useParams<{ routineId?: string }>()
  const navigate = useNavigate()
  const { confirm } = useConfirmation()

  const routineId = (): number | null => {
    const raw = params.routineId
    if (raw == null) return null
    const parsed = Number(raw)
    return Number.isInteger(parsed) ? parsed : null
  }
  const isNew = () => routineId() === null

  const [name, setName] = createSignal('')
  const [notes, setNotes] = createSignal('')
  const [drafts, setDrafts] = createSignal<PtExerciseDraft[]>([])
  const [openIndex, setOpenIndex] = createSignal<number | null>(null)

  const draftKey = () => ptRoutineDraftKey(routineId())

  /**
   * The form as the database has it, for two questions: is what is on screen a
   * change worth parking, and has the routine moved underneath a parked one.
   */
  const [baseline, setBaseline] = createSignal<string | null>(null)
  /**
   * Whether the form has finished deciding what it holds.
   *
   * Loading writes the saved routine into the same signals the parked draft is
   * about to be written into, and the effect below watches them. Without this
   * gate it fires on the loaded values, sees a form that matches what is saved,
   * and deletes the draft a line before it would have been restored.
   */
  const [hydrated, setHydrated] = createSignal(false)
  const current = () => ({ name: name(), notes: notes(), exercises: drafts() })
  const isDirty = () => baseline() !== null && ptRoutineFingerprint(current()) !== baseline()

  const read = createAsyncRead()

  /**
   * Put a parked draft back on screen, once the saved routine is loaded.
   *
   * A draft is written against a routine other screens can change — an import
   * replaces every table — so one taken against a different version asks first
   * rather than overwriting whatever happened since.
   */
  const restoreDraft = async (base: string) => {
    const parked = readPtRoutineDraft(draftKey())
    if (!parked) return
    if (parked.base !== null && parked.base !== base && !await confirm(
      'This routine has changed since your unsaved draft was taken. Restore the draft anyway?',
      { confirmLabel: 'RESTORE', cancelLabel: 'DISCARD' },
    )) {
      clearPtRoutineDraft(draftKey())
      return
    }
    setName(parked.name)
    setNotes(parked.notes)
    setDrafts(parked.exercises)
    setOpenIndex(parked.exercises.length === 1 ? 0 : null)
  }

  const load = async (isCurrent: () => boolean) => {
    setHydrated(false)
    const id = routineId()
    if (id === null) {
      if (!isCurrent()) return
      const exercises = [emptyDraft()]
      setDrafts(exercises)
      setOpenIndex(0)
      // A routine that does not exist yet has nothing behind it to change, so
      // its baseline is simply the blank form.
      const blank = ptRoutineFingerprint({ name: name(), notes: notes(), exercises })
      setBaseline(blank)
      await restoreDraft(blank)
      setHydrated(true)
      return
    }
    const detail = await getPtRoutine(db, id)
    if (!isCurrent()) return
    if (!detail) {
      showToast('That routine no longer exists.')
      navigate('/pt', { replace: true })
      return
    }
    const saved = { name: detail.routine.name, notes: detail.routine.notes ?? '', exercises: detail.exercises.map(ex => ({
      id: ex.id,
      name: ex.name,
      description: ex.description ?? '',
      videoUrl: ex.videoUrl ?? '',
      sets: ex.sets,
      measure: ex.measure,
      // Falling back to the empty draft's values, not to null: an exercise
      // stored as reps has no seconds, and a stepper needs a number to open on
      // if the user switches it to time.
      targetReps: ex.targetReps ?? 10,
      targetSeconds: ex.targetSeconds ?? 30,
      targetDistance: ex.targetDistance ?? 25,
      distanceUnit: ex.distanceUnit ?? 'yd',
      resistanceKind: ex.resistanceKind,
      resistanceWeight: ex.resistanceWeight ?? 10,
      equipmentHeight: ex.equipmentHeight ?? null,
      equipmentHeightUnit: ex.equipmentHeightUnit ?? 'in',
      resistanceBand: ex.resistanceBand ?? '',
    })) }
    setName(saved.name)
    setNotes(saved.notes)
    setDrafts(saved.exercises)
    const base = ptRoutineFingerprint(saved)
    setBaseline(base)
    await restoreDraft(base)
    setHydrated(true)
  }

  onSettled(() => { void read.run(load) })

  // Parked only while it differs from what is saved, so "a draft exists" means
  // "there is unsaved work" — which is what makes the stale check above worth
  // asking about. Matching the saved routine again takes the draft away.
  createEffect(() => {
    const base = baseline()
    if (base === null || !hydrated()) return null
    return { key: draftKey(), draft: isDirty() ? { ...current(), base } : null }
  }, parked => {
    if (!parked) return
    if (parked.draft) writePtRoutineDraft(parked.key, parked.draft)
    else clearPtRoutineDraft(parked.key)
  })

  const patch = (index: number, changes: Partial<PtExerciseDraft>) => {
    setDrafts(prev => prev.map((d, i) => i === index ? { ...d, ...changes } : d))
  }

  const addExercise = () => {
    // Read before the write: the new exercise lands at the end of this list.
    setOpenIndex(drafts().length)
    setDrafts(prev => [...prev, emptyDraft()])
  }

  const removeExercise = (index: number) => {
    setDrafts(prev => prev.filter((_, i) => i !== index))
    setOpenIndex(null)
  }

  const move = (index: number, delta: number) => {
    const next = index + delta
    setDrafts(prev => {
      if (next < 0 || next >= prev.length) return prev
      const copy = [...prev]
      const [row] = copy.splice(index, 1)
      copy.splice(next, 0, row)
      return copy
    })
    // Follow the row that moved, so the open card stays the one being edited.
    if (openIndex() === index) setOpenIndex(next)
    else if (openIndex() === next) setOpenIndex(index)
  }

  const { busy: saving, guard } = useSingleFlight()
  const handleSave = guard(async () => {
    try {
      await savePtRoutine(db, {
        id: routineId() ?? undefined,
        name: name(),
        notes: notes(),
        exercises: drafts(),
      })
      clearPtRoutineDraft(draftKey())
      showToast(isNew() ? 'Routine created.' : 'Routine saved.')
      navigate('/pt')
    } catch (err) {
      // Validation errors are the common case and name the offending exercise,
      // so the message is shown as-is rather than wrapped in a generic prefix.
      showToast(message(err))
    }
  })

  /**
   * Throw the parked draft away and put the saved routine back on screen.
   *
   * The only thing other than a successful save that drops a draft, and it is
   * spelled out because everything else now preserves it: BACK parks the work
   * rather than discarding it, which is the whole point, but it also means
   * leaving is no longer a way to change your mind.
   */
  const handleDiscard = async () => {
    if (!await confirm(
      'Discard your unsaved changes to this routine?',
      { destructive: true, confirmLabel: 'DISCARD' },
    )) return
    clearPtRoutineDraft(draftKey())
    setBaseline(null)
    setOpenIndex(null)
    await read.run(load)
    showToast('Unsaved changes discarded.')
  }

  // Archive, not delete: deleting a routine takes every run of it, and the
  // record of having done the rehab is usually the part worth keeping. Not a
  // button on the list row, which already carries START/EDIT/✕ and wraps on a
  // phone with a fourth control — that row's ✕ offers it in its confirm instead.
  const handleArchive = guard(async () => {
    const id = routineId()
    if (id === null) return
    if (!await confirm(
      `Archive ${name().trim() || 'this routine'}? It leaves the start list; its history is kept.`,
      { confirmLabel: 'ARCHIVE' },
    )) return
    try {
      await archivePtRoutine(db, id)
      showToast(`${name().trim() || 'Routine'} archived.`)
      navigate('/pt')
    } catch (err) {
      showToast(`Could not archive that routine: ${message(err)}`)
    }
  })

  return (
    <Show
      when={!read.error()}
      fallback={
        <div class="p-4 md:p-8 font-mono max-w-5xl mx-auto">
          <AsyncErrorBox
            title="Could not load routine"
            error={read.error()!}
            onRetry={() => void read.retry()}
          />
        </div>
      }
    >
      <div class="p-4 md:p-8 font-mono max-w-5xl mx-auto">
        <Rule label={isNew() ? 'NEW PT ROUTINE' : 'EDIT PT ROUTINE'} class="text-muted mb-4" />

        <TextField
          class="mb-4"
          label={<><span class="sr-only">Routine </span>name</>}
          value={name()}
          onChange={setName}
          placeholder="Shoulder rehab"
        />

        <div class="mb-6">
          <SectionLabel class="mb-1">NOTES</SectionLabel>
          <NotesField
            value={notes()}
            onInput={setNotes}
            rows={2}
            placeholder="From the clinic, 3x/week"
            ariaLabel="Routine notes"
          />
        </div>

        <Rule label="EXERCISES" class="text-muted mb-3" />

        <For keyed={false} each={drafts()}>
          {(draft, index) => (
            <Fold
              class="border border-border mb-2"
              open={openIndex() === index}
              onOpenChange={open => setOpenIndex(open ? index : null)}
              unmount
              triggerClass="flex-1 text-left min-w-0 min-h-14 px-3 py-2 flex flex-row-reverse items-center justify-end gap-2"
              glyphClass="text-muted text-xs shrink-0"
              panelClass="border-t border-border px-3 py-3 space-y-3"
              trigger={
                <span class="min-w-0">
                  <span class="block text-text text-sm uppercase tracking-widest wrap-break-word">{title(draft(), index)}</span>
                  <span class="block text-muted text-xs">{formatPtPrescription(draft())}</span>
                </span>
              }
              actions={
                <div class="flex items-center gap-1 shrink-0 pr-3">
                  <MoveButtons name={title(draft(), index)} index={index} count={drafts().length} onMove={delta => move(index, delta)} />
                  <InlineConfirm
                    label="✕"
                    ariaLabel={`Remove ${title(draft(), index)}`}
                    confirmText="remove?"
                    onConfirm={() => removeExercise(index)}
                  />
                </div>
              }
            >
              <TextField
                label={<><span class="sr-only">Exercise {index + 1} </span>name</>}
                value={draft().name}
                onChange={name => patch(index, { name })}
                placeholder="Band pull-apart"
              />
              <TextField
                label={<><span class="sr-only">Exercise {index + 1} </span>description</>}
                value={draft().description ?? ''}
                onChange={description => patch(index, { description })}
                rows={2}
                placeholder="Elbows locked, squeeze the shoulder blades"
              />
              <TextField
                label={<><span class="sr-only">Exercise {index + 1} </span>video link</>}
                type="url"
                value={draft().videoUrl ?? ''}
                onChange={videoUrl => patch(index, { videoUrl })}
                placeholder="https://…"
              />

              <div>
                <SubLabel class="mb-1">SETS</SubLabel>
                <Stepper
                  value={draft().sets}
                  onChange={v => patch(index, { sets: v })}
                  step={1}
                  min={1}
                  max={99}
                  fieldLabel={`exercise ${index + 1} sets`}
                />
              </div>

              <div>
                <SubLabel class="mb-1">EACH SET IS</SubLabel>
                <ChoiceChips
                  hideLabel
                  label={`Exercise ${index + 1}: each set is`}
                  class="flex gap-2 mb-2"
                  chipClass="flex-1"
                  value={draft().measure}
                  onChange={measure => patch(index, { measure })}
                  options={MEASURES}
                />

                <Show when={draft().measure === 'reps'}>
                  <Stepper
                    value={draft().targetReps ?? 10}
                    onChange={v => patch(index, { targetReps: v })}
                    step={1}
                    min={1}
                    fieldLabel={`exercise ${index + 1} reps`}
                  />
                </Show>
                <Show when={draft().measure === 'time'}>
                  <DurationInput
                    value={draft().targetSeconds ?? 30}
                    onChange={v => patch(index, { targetSeconds: v })}
                    fieldLabel={`exercise ${index + 1} hold`}
                  />
                </Show>
                <Show when={draft().measure === 'distance'}>
                  <div class="flex items-center gap-2 flex-wrap">
                    <Stepper
                      value={draft().targetDistance ?? 25}
                      onChange={v => patch(index, { targetDistance: v })}
                      step={5}
                      min={1}
                      fieldLabel={`exercise ${index + 1} distance`}
                    />
                    <ChoiceChips
                      hideLabel
                      label={`Exercise ${index + 1} distance unit`}
                      value={draft().distanceUnit ?? 'yd'}
                      onChange={distanceUnit => patch(index, { distanceUnit })}
                      options={DISTANCE_UNITS}
                    />
                  </div>
                </Show>
              </div>

              <Field>
                <FieldLabel class="block text-muted text-xs uppercase tracking-widest mb-1">
                  <span class="sr-only">Exercise {index + 1} </span>equipment height (optional)
                </FieldLabel>
                <FieldDescription class="text-text-dim text-xs mb-2">Box or step height. Leave blank when it doesn't apply.</FieldDescription>
                <div class="flex gap-2">
                  <NumberInput
                    class="flex-1 min-w-0"
                    value={draft().equipmentHeight ?? null}
                    min={0}
                    step={0.01}
                    format={{ maximumFractionDigits: 2, useGrouping: false }}
                    onValueChange={equipmentHeight => patch(index, { equipmentHeight })}
                  >
                    <NumberInputControl class={FIELD} />
                  </NumberInput>
                  <ChoiceChips
                    hideLabel
                    label={`Exercise ${index + 1} equipment height unit`}
                    value={draft().equipmentHeightUnit ?? 'in'}
                    onChange={equipmentHeightUnit => patch(index, { equipmentHeightUnit })}
                    options={HEIGHT_UNITS}
                  />
                </div>
              </Field>

              <div>
                <SubLabel class="mb-1">RESISTANCE</SubLabel>
                <ChoiceChips
                  hideLabel
                  label={`Exercise ${index + 1} resistance`}
                  class="flex gap-2 mb-2"
                  chipClass="flex-1"
                  value={draft().resistanceKind}
                  onChange={resistanceKind => patch(index, { resistanceKind })}
                  options={RESISTANCE_KINDS}
                />

                <Show when={draft().resistanceKind === 'weight'}>
                  <Stepper
                    value={draft().resistanceWeight ?? 10}
                    onChange={v => patch(index, { resistanceWeight: v })}
                    step={5}
                    min={1}
                    fieldLabel={`exercise ${index + 1} resistance weight`}
                  />
                </Show>
                <Show when={draft().resistanceKind === 'band'}>
                  <TextField
                    label={<><span class="sr-only">Exercise {index + 1} </span>band</>}
                    value={draft().resistanceBand ?? ''}
                    onChange={resistanceBand => patch(index, { resistanceBand })}
                    placeholder="red"
                  />
                </Show>
              </div>
            </Fold>
          )}
        </For>

        <Button
          onClick={addExercise}
          class="w-full border border-border text-muted hover:border-accent hover:text-accent px-4 py-2 text-xs tracking-widest uppercase mb-6"
        >
          + ADD EXERCISE
        </Button>

        <Show when={isDirty()}>
          <Button
            onClick={() => void handleDiscard()}
            disabled={saving()}
            class="w-full border border-border text-muted hover:border-danger hover:text-danger px-4 py-2 text-xs tracking-widest uppercase mb-6 disabled:opacity-40"
          >
            DISCARD DRAFT
          </Button>
        </Show>

        <Show when={!isNew()}>
          <Button
            onClick={() => void handleArchive()}
            disabled={saving()}
            class="w-full border border-border text-muted hover:border-warn hover:text-warn px-4 py-2 text-xs tracking-widest uppercase mb-6 disabled:opacity-40"
          >
            ARCHIVE ROUTINE
          </Button>
        </Show>

        <div class="flex gap-2">
          {/* Not "CANCEL": leaving keeps the draft now, so a word that
              promises to undo would be a lie about where the work went. */}
          <Button
            onClick={() => navigate('/pt')}
            class="flex-1 border border-border text-muted hover:text-text px-4 py-3 text-xs tracking-widest uppercase"
          >
            BACK
          </Button>
          <Button
            onClick={() => void handleSave()}
            disabled={saving()}
            class="flex-1 border border-accent text-accent px-4 py-3 text-xs tracking-widest uppercase disabled:opacity-40 disabled:cursor-not-allowed"
          >
            SAVE ROUTINE
          </Button>
        </div>
      </div>
    </Show>
  )
}
