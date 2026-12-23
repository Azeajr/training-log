import { createSignal, onSettled, For, Show } from 'solid-js'
import { db } from '../../db/index'
import { useSingleFlight } from '../../hooks/use-single-flight'
import type { Exercise } from '../../types/domain'
import {
  workout,
  addAccessory,
  accessoryHasWork,
  removeAccessory,
  toActiveAccessory,
  type ActiveAccessory,
} from '../../store/workout-store'
import { useConfirmation } from '../../hooks/use-confirmation'
import { accessoryWeight, ACCESSORY_SETS, ACCESSORY_REPS, DEFAULT_ACCESSORY_INCREMENT_LB } from '../../lib/calc'
import { getLatestAccessoryTms } from '../../lib/training-max'
import { groupByAssistanceSection, sectionForCategory, accessoryRecencyRanks, setAssistanceDefault, ASSISTANCE_SECTIONS, ASSISTANCE_SUGGESTION_SESSIONS, CATEGORY_LABEL, EXERCISE_CATEGORIES, SECTION_LABEL, type AssistanceSlot } from '../../lib/assistance'
import { createExercise, ExerciseNameConflictError } from '../../lib/exercise'
import type { ExerciseCategory } from '../../types/domain'
import ToggleChip from '../ui/ToggleChip'
import Stepper from '../forms/Stepper'
import Modal from '../modals/Modal'

interface Props {
  // The slot being filled. A fixed section ('push'|'pull'|'legs_core')
  // shows only that section's exercises; 'extra' shows the whole library
  // grouped into sections.
  slot: AssistanceSlot
  // The session's main lift — used to rank exercises previously run for this
  // lift to the top of a slot picker.
  liftId: number
  onClose: () => void
  // 'session' (default): picking also adds/replaces the exercise in the
  // active workout session. 'default': picking only updates the lift's
  // persisted default for this section — used from the Today screen, where
  // there's no active session yet.
  mode?: 'session' | 'default'
  onSelected?: (exerciseId: number, exerciseName: string) => void
}

interface PickerRow {
  exercise: Exercise
  tm: number | null
  calculatedWeight: number | null
  // 0-based recency rank among accessories previously logged for this main
  // lift (0 = most recent). null = never used here.
  usedRank: number | null
}

export default function AccessoryPicker(props: Props) {
  const { confirmWithChoice } = useConfirmation()
  // Both commit paths are async handlers wired straight to onClick, and both
  // write: SAVE appends an accessoryTrainingMaxes row, row-select adds to the
  // session. Three taps used to mean three of each.
  const { busy, guard } = useSingleFlight()
  const [rows, setRows] = createSignal<PickerRow[]>([])
  const [settingTm, setSettingTm] = createSignal<Exercise | null>(null)
  const [tmWeight, setTmWeight] = createSignal(0)
  const [tmIncrement, setTmIncrement] = createSignal(DEFAULT_ACCESSORY_INCREMENT_LB)

  onSettled(() => { void load() })

  // Draws from the whole exercise library (not per-lift) so any session can
  // pick a push/pull/single-leg/core. Alphabetical; grouped into sections below.
  // Accessories previously logged for this main lift are ranked by recency so
  // the slot picker can float them above the alphabetical rest.
  const load = async () => {
    const exercises = (await db.exercises.toArray())
      .filter(e => !e.archived)
      .sort((a, b) => a.name.localeCompare(b.name))

    const latestAtmByExercise = await getLatestAccessoryTms(db, exercises.map(e => e.id!))

    // Recency of accessory use for this main lift, limited to the last few
    // sessions so suggestions reflect the current rotation. Only completed
    // sessions have persisted accessory rows — the in-progress (pending)
    // session and any skipped ones are dropped first, so they can't burn a
    // window slot and shrink the effective history below the cap. Sessions
    // newest first; rank by the most recent session each accessory appears in.
    const liftSessions = (await db.sessions.where('liftId').equals(props.liftId).toArray())
      .filter(s => s.status === 'completed')
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .slice(0, ASSISTANCE_SUGGESTION_SESSIONS)
    const accSets = liftSessions.length > 0
      ? await db.accessorySets.where('sessionId').anyOf(liftSessions.map(s => s.id!)).toArray()
      : []
    const bestRecency = accessoryRecencyRanks(liftSessions, accSets as Array<{ sessionId: number; exerciseId: number }>)

    setRows(exercises.map(ex => {
      const tmWeight = latestAtmByExercise.get(ex.id!) ?? null
      return {
        exercise: ex,
        tm: tmWeight,
        calculatedWeight: tmWeight != null ? accessoryWeight(tmWeight) : null,
        usedRank: bestRecency.get(ex.id!) ?? null,
      }
    }))
  }

  // Derived live, not baked into rows() at load time. As a snapshot this could
  // not see an add made by the previous tap, so two taps on one row added the
  // exercise twice (F55).
  //
  // In 'default' mode there is no live session, so a stale persisted session's
  // accessories must not disable rows in the Today picker.
  //
  // "Already added" means OCCUPIES A SLOT, not "is present anywhere". An
  // exercise displaced from a fixed slot is retained as an extra and so is
  // still in `activeAccessories` — reading presence alone greyed that row out
  // and made swapping back impossible, which is the whole point of retaining it.
  const occupiesASlot = (a: ActiveAccessory) =>
    a.slot != null && (a.slot !== 'extra' || props.slot === 'extra')

  const alreadyAdded = (exerciseId: number) =>
    props.mode !== 'default'
    && workout.activeAccessories.some(a => a.exerciseId === exerciseId && occupiesASlot(a))

  /** An entry kept from an earlier swap, offered back with what it is carrying. */
  const retained = (exerciseId: number): ActiveAccessory | undefined =>
    props.mode === 'default'
      ? undefined
      : workout.activeAccessories.find(a =>
          a.exerciseId === exerciseId && !occupiesASlot(a) && accessoryHasWork(a))

  const carriedLabel = (a: ActiveAccessory): string => {
    const sets = a.loggedSets.length
    if (sets > 0) return `${sets} logged set${sets === 1 ? '' : 's'}`
    return 'a note'
  }

  const grouped = () => groupByAssistanceSection(rows())
  // For a fixed-slot pick, only that section's exercises are offered. Previously
  // used ones float to the top by recency; the rest stay alphabetical.
  const slotRows = () => props.slot === 'extra' ? [] : rows().filter(r => sectionForCategory(r.exercise.category) === props.slot)
  const usedSlotRows = () => slotRows().filter(r => r.usedRank != null).sort((a, b) => a.usedRank! - b.usedRank!)
  const restSlotRows = () => slotRows().filter(r => r.usedRank == null)

  const renderRow = (row: PickerRow) => (
    <button
      onClick={() => { void guard(() => handleSelect(row))() }}
      disabled={alreadyAdded(row.exercise.id!) || busy()}
      class={`w-full text-left px-3 py-2 border font-mono text-sm flex justify-between ${
        alreadyAdded(row.exercise.id!)
          ? 'border-border-dim text-muted'
          : 'border-border text-text hover:border-accent hover:text-accent'
      }`}
    >
      {/* uppercase to match how the name renders once logged (AccessoryLog
          header) — the exercise should look the same before and after picking */}
      <span class="uppercase tracking-widest">
        {row.exercise.name}{alreadyAdded(row.exercise.id!) ? ' ✓' : ''}
        {/* What a retained row is carrying, so moving it back is an informed
            choice rather than a bare name among names. */}
        <Show when={retained(row.exercise.id!)}>
          {a => <span class="text-warn normal-case tracking-normal"> · {carriedLabel(a())}</span>}
        </Show>
      </span>
      <span class="text-muted">
        {row.calculatedWeight != null ? `${ACCESSORY_SETS}x${ACCESSORY_REPS} @ ${row.calculatedWeight}lb` : 'NOT SET'}
      </span>
    </button>
  )

  // Any pick for a fixed section (push/pull/legs_core) becomes that lift's new
  // default, in both modes — an in-session swap and a Today-screen pick are
  // the same "last one wins" action. 'extra' has no default to persist.
  // Best-effort: persisting the default must never block the pick itself. A
  // failed write just means the default doesn't update — the accessory is still
  // added to the session, as it was before defaults existed.
  const persistDefault = async (exerciseId: number) => {
    if (props.slot === 'extra') return
    try {
      await setAssistanceDefault(db, props.liftId, props.slot, exerciseId)
    } catch (err) {
      console.warn('[assistance] failed to persist default', err)
    }
  }

  /**
   * Always seed the sub-sheet's buffer when opening it. These are component
   * signals that outlive the sheet, and the documented way out — Escape, which
   * returns to the list rather than closing the picker — left them dirty. SAVE
   * then wrote the previous exercise's dialled number as the new one's training
   * max, and an accessory TM drives every prescribed weight for that exercise
   * from then on, so a wrong one does not correct itself (F54).
   */
  const openTmSheet = (exercise: Exercise) => {
    setTmWeight(0)
    setTmIncrement(DEFAULT_ACCESSORY_INCREMENT_LB)
    setSettingTm(exercise)
  }

  /**
   * The exercise this pick would displace, if it has anything worth keeping.
   *
   * `addAccessory` retains such an entry as an extra on its own. Discarding it
   * is the destructive choice and so is the one that has to be asked for.
   */
  const displaced = (exerciseId: number): ActiveAccessory | undefined => {
    if (props.mode === 'default' || props.slot === 'extra') return undefined
    return workout.activeAccessories.find(a =>
      a.slot === props.slot && a.exerciseId !== exerciseId && accessoryHasWork(a))
  }

  const handleSelect = async (row: PickerRow) => {
    if (alreadyAdded(row.exercise.id!)) return
    if (row.tm == null) {
      openTmSheet(row.exercise)
      return
    }

    // Three outcomes, not two: dismissing the dialog resolves 'cancel', and on
    // a two-button question Escape would land on whichever option cancel maps
    // to. Neither keeping nor discarding is what a dismissal means, so it
    // abandons the swap instead and nothing is lost either way.
    const outgoing = displaced(row.exercise.id!)
    if (outgoing) {
      const choice = await confirmWithChoice(
        `${row.exercise.name} replaces ${outgoing.exerciseName}. Keep its ${carriedLabel(outgoing)} as extra work?`,
        { confirmLabel: 'KEEP', secondaryLabel: 'DISCARD', cancelLabel: 'BACK' },
      )
      if (choice === 'cancel') return
      if (choice === 'secondary') removeAccessory(outgoing.exerciseId)
    }

    await persistDefault(row.exercise.id!)
    if (props.mode !== 'default') {
      addAccessory(toActiveAccessory({
        exerciseId: row.exercise.id!,
        exerciseName: row.exercise.name,
        tm: row.tm,
        calculatedWeight: row.calculatedWeight!,
      }, props.slot))
    }
    props.onSelected?.(row.exercise.id!, row.exercise.name)
    props.onClose()
  }

  /*
   * Creating an exercise without leaving the picker.
   *
   * The empty state used to say "Tag one in Settings", and exercise management
   * lives inside an initially-collapsed section of a long page — so choosing
   * an exercise for a slot became a separate configuration task: leave, find,
   * create, come back, select. Advanced equipment configuration stays in
   * Settings; this is the fields needed to log the thing.
   */
  const [creating, setCreating] = createSignal(false)
  const [newName, setNewName] = createSignal('')
  const [newType, setNewType] = createSignal<'reps' | 'timed' | 'distance'>('reps')
  const [newCategory, setNewCategory] = createSignal<ExerciseCategory>('push')
  const [createError, setCreateError] = createSignal('')

  const openCreate = () => {
    setNewName('')
    setNewType('reps')
    // Prefilled with a category that belongs to the slot being filled —
    // correctable, because the picker cannot know which of legs/core it is.
    setNewCategory(EXERCISE_CATEGORIES.find(c => sectionForCategory(c) === props.slot) ?? 'push')
    setCreateError('')
    setCreating(true)
  }

  const handleCreate = async () => {
    const name = newName().trim()
    if (!name) return
    setCreateError('')
    let id: number
    try {
      // The database has a case-insensitive unique index on the name, and
      // `createExercise` turns a collision into a typed error. Shown here
      // rather than swallowed, and nothing about the current selection has
      // changed at this point.
      id = await createExercise(db, name, newType(), newCategory())
    } catch (err) {
      if (err instanceof ExerciseNameConflictError) { setCreateError(err.message); return }
      throw err
    }
    await load()
    setCreating(false)
    const row = rows().find(r => r.exercise.id === id)
    // Straight on to selecting it, which goes through the same slot handling as
    // any other row — including the TM sheet, since a new exercise has none.
    if (row) await handleSelect(row)
  }

  const handleSaveTm = async () => {
    const ex = settingTm()
    if (!ex || tmWeight() < 0) return
    await db.accessoryTrainingMaxes.add({
      exerciseId: ex.id!,
      weight: tmWeight(),
      incrementLb: tmIncrement(),
      setAt: new Date(),
    })
    await persistDefault(ex.id!)
    if (props.mode !== 'default') {
      addAccessory(toActiveAccessory({
        exerciseId: ex.id!,
        exerciseName: ex.name,
        tm: tmWeight(),
        calculatedWeight: accessoryWeight(tmWeight()),
      }, props.slot))
    }
    props.onSelected?.(ex.id!, ex.name)
    props.onClose()
  }

  const newExerciseButton = () => (
    <button
      type="button"
      onClick={openCreate}
      class="w-full text-left px-3 py-2 border border-border-dim text-accent font-mono text-sm tracking-widest"
    >
      + NEW EXERCISE
    </button>
  )

  return (
    <Show
      when={settingTm()}
      fallback={
        <Show
          when={!creating()}
          fallback={
            <Modal variant="sheet" title="NEW EXERCISE" onClose={() => setCreating(false)} class="px-4 pb-4">
              <div class="space-y-5">
                <input
                  type="text"
                  value={newName()}
                  onInput={e => { setNewName(e.currentTarget.value); setCreateError('') }}
                  aria-label="New exercise name"
                  placeholder="Close-grip bench"
                  class="w-full bg-surface border border-border text-text px-2 py-2 text-sm focus:outline-none focus:border-accent"
                />
                <div class="flex flex-wrap gap-2">
                  <For each={['reps', 'timed', 'distance'] as const}>
                    {type => (
                      <ToggleChip active={newType() === type} onClick={() => setNewType(type)}>
                        {type.toUpperCase()}
                      </ToggleChip>
                    )}
                  </For>
                </div>
                <div class="flex flex-wrap gap-2">
                  <For each={EXERCISE_CATEGORIES}>
                    {category => (
                      <ToggleChip active={newCategory() === category} onClick={() => { setNewCategory(category) }}>
                        {CATEGORY_LABEL[category].toUpperCase()}
                      </ToggleChip>
                    )}
                  </For>
                </div>
                <Show when={createError()}><p role="alert" class="text-warn text-xs">{createError()}</p></Show>
                <div class="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    class="flex-1 border border-border text-muted px-3 py-3 text-xs tracking-widest uppercase"
                  >
                    BACK
                  </button>
                  <button
                    type="button"
                    disabled={busy() || newName().trim() === ''}
                    onClick={() => { void guard(handleCreate)() }}
                    class="flex-1 border border-accent text-accent px-3 py-3 text-xs tracking-widest uppercase disabled:opacity-40"
                  >
                    CREATE AND SELECT
                  </button>
                </div>
              </div>
            </Modal>
          }
        >
        <Modal
          variant="sheet"
          title={props.slot === 'extra' ? 'SELECT ASSISTANCE EXERCISE' : `CHOOSE ${SECTION_LABEL[props.slot]}`}
          onClose={props.onClose}
          class="px-4 pb-4 overflow-y-auto"
        >
          <Show
            when={props.slot === 'extra'}
            fallback={
              <div class="space-y-1">
                <Show when={slotRows().length === 0}>
                  <div class="text-faint text-xs py-2">No {SECTION_LABEL[props.slot as Exclude<AssistanceSlot, 'extra'>]} exercises yet.</div>
                </Show>
                <Show when={usedSlotRows().length > 0}>
                  <div class="text-faint text-[10px] uppercase tracking-widest pb-0.5">Used for this lift</div>
                  <For each={usedSlotRows()}>{row => renderRow(row)}</For>
                  <Show when={restSlotRows().length > 0}>
                    <div class="flex items-center gap-2 py-2">
                      <div class="flex-1 border-t border-border-dim" />
                      <span class="text-faint text-[10px] uppercase tracking-widest">all</span>
                      <div class="flex-1 border-t border-border-dim" />
                    </div>
                  </Show>
                </Show>
                <For each={restSlotRows()}>{row => renderRow(row)}</For>
                {/* Also in the empty state, which is where it is needed most. */}
                {newExerciseButton()}
              </div>
            }
          >
            <div class="space-y-4">
              <For each={ASSISTANCE_SECTIONS}>
                {section => (
                  <Show when={grouped()[section].length > 0}>
                    <div class="space-y-1">
                      <div class="text-muted text-xs uppercase tracking-widest">{SECTION_LABEL[section]}</div>
                      <For each={grouped()[section]}>{row => renderRow(row)}</For>
                    </div>
                  </Show>
                )}
              </For>
              <Show when={grouped().uncategorized.length > 0}>
                <div class="space-y-1">
                  <div class="text-faint text-xs uppercase tracking-widest">UNCATEGORIZED</div>
                  <For each={grouped().uncategorized}>{row => renderRow(row)}</For>
                </div>
              </Show>
              {newExerciseButton()}
            </div>
          </Show>
        </Modal>
        </Show>
      }
    >
      {ex => (
        // Escape backs out to the exercise list, matching the BACK button —
        // not all the way out of the picker, which would lose the selection.
        <Modal
          variant="sheet"
          title="SET TRAINING MAX"
          onClose={() => setSettingTm(null)}
          class="px-4 pb-4"
        >
          <div class="text-text mb-6 uppercase tracking-widest">{ex().name}</div>
          <div class="space-y-5">
            <div class="flex items-center gap-4">
              <label class="text-muted text-sm uppercase tracking-widest w-32">TM</label>
              <Stepper value={tmWeight()} onChange={setTmWeight} step={5} min={0} fieldLabel="training max" />
              <span class="text-muted text-sm">lb</span>
            </div>
            <Show when={tmWeight() >= 0}>
              <div class="flex items-center gap-4">
                <span class="text-muted text-sm uppercase tracking-widest w-32">{ACCESSORY_SETS}×{ACCESSORY_REPS} weight</span>
                <span class="text-accent font-mono text-lg">{accessoryWeight(tmWeight())} lb</span>
              </div>
            </Show>
            <div class="flex items-center gap-4">
              <label class="text-muted text-sm uppercase tracking-widest w-32">Increment</label>
              <Stepper value={tmIncrement()} onChange={setTmIncrement} step={2.5} min={0} fieldLabel="increment" />
              <span class="text-muted text-sm">lb</span>
            </div>
          </div>
          {/* Only SAVE here: the way out is the header's ← BACK, and two
              controls both labelled BACK on one screen is worse than one. */}
          <button
            onClick={() => { void guard(handleSaveTm)() }}
            disabled={tmWeight() < 0}
            class="w-full border border-accent text-accent py-3 mt-8 font-mono text-xs tracking-widest uppercase disabled:opacity-40"
          >
            SAVE
          </button>
        </Modal>
      )}
    </Show>
  )
}
