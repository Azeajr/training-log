import { Radio, RadioGroup } from '@ui-sdk/solid/radio'
import { createSignal, onSettled, For, Show, untrack } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { db } from '../db/index'
import type { Lift, Exercise, SupplementalTemplate, ExerciseCategory, PlateMode, DeloadSupplemental } from '../types/domain'
import { settings, updateSettings, loadSettings, THEMES, DEFAULT_PLATES } from '../store/settings-store'
import { clearSession } from '../store/workout-store'
import { clearAllPtRuns } from '../store/pt-store'
import { resetSaveFailures } from '../store/save-failure-store'
import { exportJson, importJson, exportCsv, exportPtCsv } from '../lib/export-import'
import { advanceCycleIfComplete, syncClosedThroughWeek, applyCycleDoubling, retireWeeksPastFinalWeek } from '../lib/cycle'
import { buildCleanupPlan } from '../lib/cleanup'
import { applyPtCleanup, planPtCleanup, ptCleanupCount } from '../lib/pt'
import { EXERCISE_CATEGORIES, CATEGORY_LABEL } from '../lib/assistance'
import { createExercise, ExerciseNameConflictError, renameExercise, setExerciseCategory, setExercisePlateLoading, archiveExercise, unarchiveExercise } from '../lib/exercise'
import { updateLift, archiveLift, unarchiveLift, moveLift, liftsCrossReferencing } from '../lib/lift'
import { setTm, getCurrentTm } from '../lib/training-max'
import { useConfirmation } from '../hooks/use-confirmation'
import { showToast } from '../store/toast-store'
import { calcMainSets, cycleFinalWeek, formatDuration, DEFAULT_ACCESSORY_INCREMENT_LB } from '../lib/calc'
import { liftWeightFloor } from '../lib/plate-loading'
import CycleCompleteModal from '../components/modals/CycleCompleteModal'
import DeloadModal from '../components/modals/DeloadModal'
import DeloadButton from '../components/ui/DeloadButton'
import type { CycleCompleteData } from '../components/modals/CycleCompleteModal'
import LiftSetupModal, { type DraftLiftFields } from '../components/modals/LiftSetupModal'
import Rule from '../components/layout/Rule'
import SectionLabel from '../components/layout/SectionLabel'
import ChoiceChips from '../components/ui/ChoiceChips'
import Fold from '../components/ui/Fold'
import { canInstall, install } from '../lib/install'
import { reveal } from '../lib/scroll'
import SwitchRow from '../components/ui/SwitchRow'
import TextField from '../components/ui/TextField'
import Stepper from '../components/forms/Stepper'
import BandSettings from '../components/forms/BandSettings'
import BandInventory from '../components/forms/BandInventory'
import ExerciseEditor from '../components/forms/ExerciseEditor'
import DiagnosticsPanel from '../components/settings/DiagnosticsPanel'
import Button from '../components/ui/Button'
import ImportButton from '../components/ui/ImportButton'
import MoveButtons from '../components/ui/MoveButtons'
import { AddLiftForm, EditLiftForm, NEW_LIFT } from '../components/forms/LiftForms'

const GROUPS = [
  { id: 'program', label: 'Program' },
  { id: 'training', label: 'Training' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'app', label: 'App' },
  { id: 'data', label: 'Data' },
] as const

const upper = <T extends string>(values: readonly T[]) => values.map(value => ({ value, label: value.toUpperCase() }))

const TEMPLATES = upper(['fsl', 'ssl', 'bbb', 'fsl+bbb', 'ssl+bbb', 'bbs', 'none'] as const)
const DISCOUNTS = upper(['off', 'mild', 'moderate', 'aggressive'] as const)
const EXERCISE_TYPES = upper(['reps', 'timed', 'distance'] as const)
const CATEGORIES = EXERCISE_CATEGORIES.map(value => ({ value, label: CATEGORY_LABEL[value].toUpperCase() }))
const deloadShape = (detail: string) => <><span class="block">4-WEEK · DELOAD</span><span class="block">{detail}</span></>
const CYCLE_SHAPES = [
  { value: 'none' as const, label: '3-WEEK · NO DELOAD WEEK' },
  { value: 'skip' as const, get label() { return deloadShape('NO SUPPLEMENTAL') } },
  { value: 'deload' as const, get label() { return deloadShape('SUPPLEMENTAL AT DELOAD %') } },
  { value: 'normal' as const, get label() { return deloadShape('SUPPLEMENTAL AT NORMAL %') } },
]

function jumpTo(id: string) {
  const group = document.getElementById(`settings-${id}`)
  reveal(group, 'start')
  // The next Tab continues from the group, not from the jump bar.
  group?.focus({ preventScroll: true })
}

// A settings group. Two levels of heading where there used to be one: the group
// rule is the bright divider, the blocks inside it carry SectionLabels. Groups
// that hold a decision made once ever open collapsed.
function Group(props: {
  id: string
  label: string
  defaultCollapsed?: boolean
  tone?: string
  children: JSX.Element
}) {
  const [open, setOpen] = createSignal(untrack(() => !props.defaultCollapsed))
  return (
    <section id={`settings-${props.id}`} aria-label={props.label} tabindex={-1} class="mb-10 outline-none">
      <Fold
        heading
        open={open()}
        onOpenChange={setOpen}
        triggerClass="w-full flex items-center gap-2 mb-3 text-left"
        trigger={<Rule level={0} label={props.label} class={`flex-1 ${props.tone ?? 'text-text'}`} />}
      >
        {props.children}
      </Fold>
    </section>
  )
}

export default function Settings() {
  const { confirm, confirmWithChoice } = useConfirmation()

  const [lifts, setLifts] = createSignal<Lift[]>([])
  const [tms, setTms] = createSignal<Record<number, number>>({})
  const [editingTm, setEditingTm] = createSignal<number | null>(null)
  const [tmInput, setTmInput] = createSignal(0)
  const [exercises, setExercises] = createSignal<Exercise[]>([])
  const [newExName, setNewExName] = createSignal('')
  const [newExError, setNewExError] = createSignal<string | null>(null)
  const [newExType, setNewExType] = createSignal<'reps' | 'timed' | 'distance'>('reps')
  const [newExCategory, setNewExCategory] = createSignal<ExerciseCategory>('push')
  const [showAddEx, setShowAddEx] = createSignal(false)
  const [editingEx, setEditingEx] = createSignal<number | null>(null)
  const [editExName, setEditExName] = createSignal('')
  const [editExError, setEditExError] = createSignal<string | null>(null)
  const [editExIncrement, setEditExIncrement] = createSignal(5)
  const [editExCategory, setEditExCategory] = createSignal<ExerciseCategory>('push')
  const [editExPlateMode, setEditExPlateMode] = createSignal<PlateMode>('none')
  const [editExImplementBase, setEditExImplementBase] = createSignal(0)
  const [accessoryIncrements, setAccessoryIncrements] = createSignal<Record<number, { tmId: number; incrementLb: number }>>({})
  const [currentCycleWeek, setCurrentCycleWeek] = createSignal<1 | 2 | 3 | 4 | null>(null)
  const [currentCycleId, setCurrentCycleId] = createSignal<number | null>(null)
  const [cycleCompleteData, setCycleCompleteData] = createSignal<CycleCompleteData | null>(null)
  const [deloadTarget, setDeloadTarget] = createSignal<{ lift?: { id: number; name: string } } | null>(null)

  const [importError, setImportError] = createSignal<string | null>(null)

  // The cycle's terminal week. The shape setting always describes the cycle you
  // are standing in, so this is read live rather than stamped per cycle.
  const finalWeek = () => cycleFinalWeek(settings.hasDeloadWeek)

  const activeLifts = () => lifts().filter(l => !l.archived)
  const archivedLifts = () => lifts().filter(l => l.archived)
  const exercisesByName = (archived: boolean) => exercises()
    .filter(ex => Boolean(ex.archived) === archived)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))

  const [setupLiftId, setSetupLiftId] = createSignal<number | null>(null)
  const [draftLift, setDraftLift] = createSignal<DraftLiftFields | null>(null)
  const [showAddLift, setShowAddLift] = createSignal(false)
  const [newLift, setNewLift] = createSignal(NEW_LIFT)
  const [editingLift, setEditingLift] = createSignal<number | null>(null)
  // Whether there is any PT to export. Gates one button, so it is a count and
  // not a read of the rows themselves.
  const [hasPtData, setHasPtData] = createSignal(false)

  onSettled(() => { void load() })

  async function load() {
    const allLifts = await db.lifts.orderBy('order').toArray()
    setLifts(allLifts)
    const tmMap: Record<number, number> = {}
    await Promise.all(allLifts.map(async l => {
      const weight = await getCurrentTm(db, l.id!)
      if (weight > 0) tmMap[l.id!] = weight
    }))
    setTms(tmMap)
    setExercises(await db.exercises.toArray())
    setHasPtData(await db.ptSessions.count() > 0)
    const allAtms = await db.accessoryTrainingMaxes.toArray()
    const increments: Record<number, { tmId: number; incrementLb: number }> = {}
    for (const atm of allAtms.toSorted((a, b) => b.setAt.getTime() - a.setAt.getTime())) {
      if (!(atm.exerciseId in increments)) {
        increments[atm.exerciseId] = { tmId: atm.id!, incrementLb: atm.incrementLb }
      }
    }
    setAccessoryIncrements(increments)

    const latestCycle = await db.cycles.orderBy('number').last()
    if (latestCycle?.id) {
      // Mirror getNextSessionAdvancingIfDone: derive the current week from the
      // closedThroughWeek high-water mark, not a from-scratch session scan. A raw
      // scan reopens finished weeks whenever the lift roster changes mid-cycle
      // (issue #52) and ignores skip/reopen actions that move the mark.
      const cycleSessions = await db.sessions.where('cycleId').equals(latestCycle.id).toArray()
      const activeIds = allLifts.filter(l => !l.archived).map(l => l.id!)
      const closed = await syncClosedThroughWeek(db, latestCycle.id, cycleSessions, activeIds, latestCycle.closedThroughWeek ?? 0, finalWeek())
      setCurrentCycleWeek(Math.min(finalWeek(), closed + 1) as 1 | 2 | 3 | 4)
      setCurrentCycleId(latestCycle.id)
    }
  }

  const handleSaveTm = async (liftId: number) => {
    if (tmInput() <= 0) return
    await setTm(db, liftId, tmInput())
    setEditingTm(null)
    setTmInput(0)
    await load()
  }


  // Defer creation: open setup against a draft and persist the lift (with its
  // training max) only on commit. Cancel returns to the add form, fields intact.
  const handleAddLift = () => {
    setDraftLift({ ...newLift(), name: newLift().name.trim() })
    setShowAddLift(false)
  }

  const handleSaveLiftEdit = async (id: number, changes: { name: string; progressionIncrement: number }) => {
    await updateLift(db, id, changes)
    setEditingLift(null)
    await load()
  }

  const handleArchiveLift = async (id: number) => {
    if (activeLifts().length <= 1) {
      showToast('Keep at least one active lift')
      return
    }
    const crossDays = await liftsCrossReferencing(db, id)
    if (crossDays.length > 0) {
      // This lift backs cross work on other active days. Let the user keep those
      // blocks (they run off its frozen TM) or remove them — archive stays reversible.
      const choice = await confirmWithChoice(
        `This lift is the cross-lift movement for ${crossDays.join(', ')}. Archive it?`,
        { title: 'ARCHIVE LIFT', confirmLabel: 'KEEP CROSS', secondaryLabel: 'REMOVE CROSS', cancelLabel: 'CANCEL' },
      )
      if (choice === 'cancel') return
      await archiveLift(db, id, { removeCrossRefs: choice === 'secondary' })
    } else {
      if (!await confirm('Archive this lift? History is kept; it leaves the active roster next.', { confirmLabel: 'ARCHIVE' })) return
      await archiveLift(db, id)
    }
    await load()
  }

  const handleUnarchiveLift = async (id: number) => {
    await unarchiveLift(db, id)
    await load()
  }

  const handleMoveLift = async (id: number, direction: 'up' | 'down') => {
    await moveLift(db, id, direction)
    await load()
  }

  const handleAddExercise = async () => {
    if (!newExName().trim()) { setNewExError('Enter a name for the exercise.'); return }
    try {
      await createExercise(db, newExName(), newExType(), newExCategory())
    } catch (error) {
      if (error instanceof ExerciseNameConflictError) {
        setNewExError(error.message)
        return
      }
      throw error
    }
    setNewExName('')
    setShowAddEx(false)
    await load()
  }

  const handleRenameExercise = async (id: number) => {
    if (!editExName().trim()) { setEditExError('Enter a name for the exercise.'); return }
    try {
      await renameExercise(db, id, editExName())
    } catch (error) {
      if (error instanceof ExerciseNameConflictError) {
        setEditExError(error.message)
        return
      }
      throw error
    }
    await setExerciseCategory(db, id, editExCategory())
    const exMode = editExPlateMode()
    const exDefBase = exMode === 'paired' ? settings.barWeight : 0
    await setExercisePlateLoading(db, id, exMode, exMode === 'none' || editExImplementBase() === exDefBase ? null : editExImplementBase())
    const tmEntry = accessoryIncrements()[id]
    if (tmEntry && editExIncrement() !== tmEntry.incrementLb) {
      await db.accessoryTrainingMaxes.update(tmEntry.tmId, { incrementLb: editExIncrement() })
    }
    setEditingEx(null)
    setEditExName('')
    await load()
  }

  const handleArchiveExercise = async (id: number) => {
    if (!await confirm('Archive this exercise?', { confirmLabel: 'ARCHIVE' })) return
    await archiveExercise(db, id)
    await load()
  }

  const handleUnarchiveExercise = async (id: number) => {
    await unarchiveExercise(db, id)
    await load()
  }

  const handleCleanupAccessoryData = async () => {
    if (!await confirm(
      'Delete orphan accessory and PT rows, and archive unused exercises? This cannot be undone.',
      { destructive: true, confirmLabel: 'CLEANUP' }
    )) return

    const [allExercises, allAtms, allSets, allSessions, allDefaults] = await Promise.all([
      db.exercises.toArray(),
      db.accessoryTrainingMaxes.toArray(),
      db.accessorySets.toArray(),
      db.sessions.toArray(),
      db.assistanceDefaults.toArray(),
    ])

    const plan = buildCleanupPlan(
      allExercises.map(ex => ({ id: ex.id!, name: ex.name, archived: ex.archived })),
      allAtms.map(atm => ({ id: atm.id!, exerciseId: atm.exerciseId })),
      allSets.map(s => ({ id: s.id!, sessionId: s.sessionId, exerciseId: s.exerciseId })),
      allSessions.map(s => ({ id: s.id! })),
      // Configuration counts as use: without these, CLEANUP archived exercises
      // the user had just picked as a lift's assistance default (F45).
      allDefaults.map(d => ({ exerciseId: d.exerciseId })),
    )
    // PT's own orphans, planned separately because the two share no rows. Only
    // an import can produce them, and left alone they are invisible: a check
    // whose exercise is missing is dropped on read, so a run renders as 2/2
    // when three sets were recorded.
    const ptPlan = await planPtCleanup(db)

    await db.transaction(async () => {
      if (plan.orphanAtmIds.length > 0) await db.accessoryTrainingMaxes.where('id').anyOf(plan.orphanAtmIds).delete()
      if (plan.orphanSetIds.length > 0) await db.accessorySets.where('id').anyOf(plan.orphanSetIds).delete()
      for (const id of plan.exercisesToArchive) await archiveExercise(db, id)
    })
    await applyPtCleanup(db, ptPlan)

    const orphanCount = plan.orphanAtmIds.length + plan.orphanSetIds.length + ptCleanupCount(ptPlan)
    await load()
    showToast(
      orphanCount === 0 && plan.exercisesToArchive.length === 0
        ? 'No orphan data found'
        : `Removed ${orphanCount} orphan rows, archived ${plan.exercisesToArchive.length} exercises`
    )
  }

  const handleSaveTemplate = async (template: SupplementalTemplate) => {
    await updateSettings({ supplementalTemplate: template })
  }

  const handleSkipToWeek = async (targetWeek: 1 | 2 | 3 | 4) => {
    const week = currentCycleWeek()
    const cycleId = currentCycleId()
    if (!week || !cycleId || targetWeek <= week) return
    if (!await confirm(
      `Skip to week ${targetWeek}? Lifts in week${targetWeek - week > 1 ? `s ${week}–${targetWeek - 1}` : ` ${week}`} will be marked skipped.`,
      { destructive: true, confirmLabel: 'SKIP' }
    )) return

    const allLifts = (await db.lifts.orderBy('order').toArray()).filter(l => !l.archived)
    await db.transaction(async () => {
      for (let w = week; w < targetWeek; w++) {
        const wk = w as 1 | 2 | 3 | 4
        const weekSessions = await db.sessions.where('cycleId').equals(cycleId).filter(s => s.week === wk).toArray()
        for (const lift of allLifts) {
          // A lift can own >1 row in a week (e.g. a completed set plus a stray
          // pending one after the first day). Skip *every* pending row, else the
          // leftover keeps weekComplete false and the cycle never advances.
          const existing = weekSessions.filter(s => s.liftId === lift.id)
          if (existing.length) {
            for (const s of existing) {
              if (s.status === 'pending') await db.sessions.update(s.id!, { status: 'skipped' })
            }
          } else {
            await db.sessions.add({ cycleId, liftId: lift.id!, week: wk, date: new Date(), notes: null, status: 'skipped' })
          }
        }
      }
    })
    await load()
    showToast(`Advanced to week ${targetWeek}`)
  }

  // Backward nav: reopen a finished week so it can be redone, without rewriting
  // history. The old completed sessions stay untouched; a fresh pending session
  // is added per active lift so the redo records new entries alongside the old
  // ones. Lowering the high-water mark reopens the week, and weekComplete keeps
  // it open until every active lift has a non-pending row again. Mid-cycle only
  // (week < current ≤ 4), so no TM progression has fired.
  const handleReopenWeek = async (targetWeek: 1 | 2 | 3 | 4) => {
    const week = currentCycleWeek()
    const cycleId = currentCycleId()
    if (!week || !cycleId || targetWeek >= week) return
    if (!await confirm(
      `Reopen week ${targetWeek}? Past entries are kept; you'll redo it as new sessions.`,
      { confirmLabel: 'REOPEN' }
    )) return

    const activeIds = (await db.lifts.toArray()).filter(l => !l.archived).map(l => l.id!)
    await db.transaction(async () => {
      const weekSessions = await db.sessions.where('cycleId').equals(cycleId)
        .filter(s => s.week === targetWeek && activeIds.includes(s.liftId)).toArray()
      for (const liftId of activeIds) {
        const hasPending = weekSessions.some(s => s.liftId === liftId && s.status === 'pending')
        if (!hasPending) {
          await db.sessions.add({ cycleId, liftId, week: targetWeek, date: new Date(), notes: null, status: 'pending' })
        }
      }
      await db.cycles.update(cycleId, { closedThroughWeek: targetWeek - 1 })
    })
    await load()
    showToast(`Reopened week ${targetWeek}`)
  }

  const handleSkipDeload = async () => {
    const week = currentCycleWeek()
    const cycleId = currentCycleId()
    if (!week || !cycleId) return
    if (!await confirm('End the cycle now? Remaining sessions will be marked skipped and TMs will progress. This cannot be undone.', { destructive: true, confirmLabel: 'END CYCLE' })) return

    const allLifts = (await db.lifts.orderBy('order').toArray()).filter(l => !l.archived)
    await db.transaction(async () => {
      for (let w = week; w <= finalWeek(); w++) {
        const wk = w as 1 | 2 | 3 | 4
        const weekSessions = await db.sessions.where('cycleId').equals(cycleId).filter(s => s.week === wk).toArray()
        for (const lift of allLifts) {
          // Skip every pending row per lift (see handleSkipToWeek) — a leftover
          // pending row would block the week-4 advance below.
          const existing = weekSessions.filter(s => s.liftId === lift.id)
          if (existing.length) {
            for (const s of existing) {
              if (s.status === 'pending') await db.sessions.update(s.id!, { status: 'skipped' })
            }
          } else {
            await db.sessions.add({ cycleId, liftId: lift.id!, week: wk, date: new Date(), notes: null, status: 'skipped' })
          }
        }
      }
    })

    const { advanced, doublingCandidates, newTms } = await advanceCycleIfComplete(db, settings.highRepDiscount)
    if (advanced) {
      setCycleCompleteData({ newTms, doublingCandidates })
    } else {
      await load()
    }
  }

  // The shape setting describes the cycle you are standing in, so changing it
  // re-evaluates the current cycle right away rather than waiting for the next
  // workout to notice. Shrinking past the week you are on (4-week → 3-week
  // during the deload) completes the cycle now: deload days already logged stay
  // as week-4 history, anything still pending is retired as skipped, and TMs
  // progress. Growing (3-week → 4-week) needs no reconcile — the new final week
  // simply opens and its sessions are created on demand.
  const handleCycleShapeChange = async (
    updates: { hasDeloadWeek: boolean; deloadSupplemental?: DeloadSupplemental },
  ) => {
    await updateSettings(updates)
    const cycleId = currentCycleId()
    if (!cycleId) { await load(); return }

    const next = cycleFinalWeek(updates.hasDeloadWeek)
    // Weeks past the new final week no longer exist in this cycle. Shared with
    // advanceCycleIfComplete rather than done inline here: this screen is only
    // one of the routes the setting changes by (a backup import is another), and
    // the invariant has to hold for all of them (F35). Unconditional — a
    // stranded pending row is stranded whether or not the cycle is finishable.
    await retireWeeksPastFinalWeek(db, cycleId, next)

    const cycle = await db.cycles.get(cycleId)
    const sessions = await db.sessions.where('cycleId').equals(cycleId).toArray()
    const activeIds = (await db.lifts.orderBy('order').toArray()).filter(l => !l.archived).map(l => l.id!)
    const closed = await syncClosedThroughWeek(db, cycleId, sessions, activeIds, cycle?.closedThroughWeek ?? 0, next)
    if (closed < next) { await load(); return }

    const { advanced, doublingCandidates, newTms } = await advanceCycleIfComplete(db, settings.highRepDiscount)
    if (advanced) {
      setCycleCompleteData({ newTms, doublingCandidates })
    } else {
      await load()
    }
  }

  const handleImport = async (file: File) => {
    setImportError(null)
    if (!await confirm(`Overwrite all data with ${file.name}? This cannot be undone.`, { destructive: true, confirmLabel: 'IMPORT' })) return
    try {
      await importJson(db, file)
      // The persisted workout store references pre-import session ids; a stale
      // active session would resume against whatever row inherited that id.
      clearSession()
      // The same for a PT run in progress: its ticks are keyed by routine and
      // exercise ids, and a backup's routines reuse those ids for whatever they
      // were when it was taken.
      clearAllPtRuns()
      // And for the sets that failed to save: they say which session they are missing from.
      resetSaveFailures()
      await loadSettings()
      await load()
      showToast('Import complete')
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed')
    }
  }

  const setRestNotifications = async (on: boolean) => {
    if (!on) { void updateSettings({ restTimerNotifications: false }); return }
    if (typeof Notification === 'undefined') { showToast('Notifications not supported in this browser', 3000); return }
    const perm = await Notification.requestPermission()
    if (perm === 'granted') void updateSettings({ restTimerNotifications: true })
    else showToast('Notifications denied — enable in browser settings', 3000)
  }

  const timerStep = (field: 'restTimer1' | 'restTimer2' | 'restTimerFail', delta: number) => {
    const next = Math.max(30, settings[field] + delta)
    const updates: Record<string, number> = { [field]: next }
    // The two completed-set checkpoints are ordered by definition — a first
    // bell after the second is not a configuration, it is a contradiction, and
    // it made the first bell unreachable (F24). Each stepper clamped only its
    // own floor, so nothing stopped it being entered.
    //
    // The other bell is carried along rather than the step being refused: a
    // clamp would leave one of them stuck at the other's value with no way to
    // move it, and pushing keeps every setting reachable from either field.
    if (field === 'restTimer1' && next > settings.restTimer2) updates.restTimer2 = next
    if (field === 'restTimer2' && next < settings.restTimer1) updates.restTimer1 = next
    void updateSettings(updates)
  }


  return (
    <div class="p-4 font-mono text-sm pb-24">
      {/* Frequency, not alphabet: what a lifter revisits mid-cycle sits above
          what they set once, and every irreversible operation is gathered into
          the last group instead of scattered inline beside theme swatches. */}
      <nav aria-label="Settings groups" class="sticky top-0 z-10 bg-bg -mx-4 px-4 py-2 mb-6 border-b border-border-dim flex gap-4 overflow-x-auto">
        <For each={GROUPS}>{g => (
          <Button
            onClick={() => jumpTo(g.id)}
            class="shrink-0 text-xs tracking-widest uppercase text-muted hover:text-accent"
          >
            {g.label}
          </Button>
        )}</For>
      </nav>

      <Group id="program" label="PROGRAM">
        <div class="mb-6">
          <SectionLabel class="mb-2">MAIN LIFTS</SectionLabel>
          <For each={activeLifts()} keyed={l => l.id}>{(l, i) => (
            <div class="py-1 border-b border-border-dim">
              <Show when={editingLift() === l().id} fallback={
                <div class="flex flex-wrap items-center gap-x-2">
                  <MoveButtons name={l().name} index={i()} count={activeLifts().length} onMove={delta => handleMoveLift(l().id!, delta === -1 ? 'up' : 'down')} />
                  <span class="text-text uppercase tracking-widest text-xs flex-1">{l().name}</span>
                  <span class="text-faint text-xs">+{l().progressionIncrement}</span>
                  <div class="w-full sm:w-auto flex flex-wrap justify-end gap-x-4">
                  <BandSettings entity={l()} kind="lift" onSaved={() => void load()} />
                  <Button aria-label={`setup ${l().name}`} onClick={() => setSetupLiftId(l().id!)} class="text-muted text-xs hover:text-accent">setup</Button>
                  <Button
                    aria-label={`rename ${l().name}`}
                    onClick={() => { setEditingLift(l().id!) }}
                    class="text-muted text-xs hover:text-accent"
                  >rename</Button>
                  <Button aria-label={`archive ${l().name}`} onClick={() => void handleArchiveLift(l().id!)} class="text-muted text-xs hover:text-danger">archive</Button>
                  </div>
                </div>
              }>
                <EditLiftForm
                  lift={l()}
                  onSave={changes => handleSaveLiftEdit(l().id!, changes)}
                  onCancel={() => setEditingLift(null)}
                />
              </Show>
            </div>
          )}</For>

          <Show when={showAddLift()} fallback={
            <Button
              onClick={() => setShowAddLift(true)}
              class="mt-2 border border-border text-muted px-3 py-2 text-xs tracking-widest uppercase hover:border-accent hover:text-accent"
            >
              + ADD LIFT
            </Button>
          }>
            <AddLiftForm
              draft={newLift()}
              onChange={changes => setNewLift(d => ({ ...d, ...changes }))}
              onAdd={handleAddLift}
              onCancel={() => setShowAddLift(false)}
            />
          </Show>

          <Show when={archivedLifts().length > 0}>
            <SectionLabel tone="text-faint" class="mt-4 mb-2">ARCHIVED LIFTS</SectionLabel>
            <For each={archivedLifts()} keyed={l => l.id}>{l => (
              <div class="py-1 border-b border-border-dim flex items-center justify-between">
                <span class="text-faint text-sm uppercase tracking-widest">{l().name}</span>
                <Button aria-label={`unarchive ${l().name}`} onClick={() => void handleUnarchiveLift(l().id!)} class="text-muted text-xs hover:text-accent">unarchive</Button>
              </div>
            )}</For>
          </Show>
        </div>

        <div class="mb-6">
          <SectionLabel class="mb-2">TRAINING MAXES</SectionLabel>
          <For each={activeLifts()} keyed={l => l.id}>{l => (
            <div class="py-1 border-b border-border-dim">
              <div class="flex items-center gap-3">
                <span class="text-muted w-20 uppercase tracking-widest text-xs">{l().name}</span>
                <Show when={editingTm() === l().id} fallback={
                  <>
                    <span class="text-text">{tms()[l().id!] ?? '—'} lb</span>
                    <Button
                      aria-label={`edit ${l().name} training max`}
                      onClick={() => { setEditingTm(l().id!); setTmInput(tms()[l().id!] ?? 0) }}
                      class="text-muted text-xs hover:text-accent"
                    >
                      edit
                    </Button>
                    <Show when={tms()[l().id!] != null}>
                      <DeloadButton
                        liftName={l().name}
                        inline
                        onClick={() => setDeloadTarget({ lift: { id: l().id!, name: l().name } })}
                      />
                    </Show>
                  </>
                }>
                  <div class="flex flex-col gap-2 flex-1">
                    <div class="flex items-center gap-2">
                      <Stepper value={tmInput()} onChange={setTmInput} step={5} min={0} fieldLabel={`${l().name} training max`} />
                      <span class="text-muted text-xs">lb</span>
                    </div>
                    <div class="flex gap-3">
                      <Button onClick={() => handleSaveTm(l().id!)} class="border border-accent text-accent px-3 py-2 text-xs tracking-widest uppercase font-mono">SAVE</Button>
                      <Button onClick={() => setEditingTm(null)} class="text-muted px-3 py-2 text-xs tracking-widest uppercase">cancel</Button>
                    </div>
                  </div>
                </Show>
              </div>
              <Show when={editingTm() === l().id && tmInput() > 0}>
                <div class="text-faint text-xs font-mono mt-1 ml-24">
                  {'W1: ' + calcMainSets(tmInput(), 1, liftWeightFloor(l(), settings.barWeight)).map(s => s.weight).join(' · ') + ' lb'}
                </div>
              </Show>
            </div>
          )}</For>
          <Show when={activeLifts().some(l => tms()[l.id!] != null)}>
            <div class="mt-4">
              <DeloadButton onClick={() => setDeloadTarget({})} />
              <p class="text-faint text-xs mt-1">
                Deload all lifts or choose one above. Adjust the percentage and review
                the training maxes before confirming.
              </p>
            </div>
          </Show>
        </div>

        <div class="mb-6">
          <SectionLabel class="mb-2">SUPPLEMENTAL</SectionLabel>
          <ChoiceChips
            hideLabel
            label="Supplemental template"
            value={settings.supplementalTemplate ?? 'fsl+bbb'}
            onChange={t => void handleSaveTemplate(t)}
            options={TEMPLATES}
          />

          {/* One switch for every cross-lift block on every day. Off leaves each
              block's setup alone, so turning it back on restores them as they were. */}
          <SwitchRow
            class="mt-3"
            label="Cross-lift"
            checked={settings.crossLiftSupplemental}
            onChange={crossLiftSupplemental => void updateSettings({ crossLiftSupplemental })}
          >
            Off: no cross-lift blocks on Today or in workouts. Each lift's blocks stay set up.
          </SwitchRow>

          {/* Cycle shape — one list instead of two dependent controls. The old UI
              hid the supplemental modes until the deload week was toggled on, so
              their existence was undiscoverable; flattening makes the whole option
              space visible at once. Selecting 3-WEEK deliberately leaves
              deloadSupplemental untouched, so switching back restores the prior
              choice. Both settings fields stay separate in the DB — only the
              control is merged. */}
          <SectionLabel class="mt-3 mb-1">Cycle shape</SectionLabel>
          {/* The 4-week rows say what supplemental does on the deload on a line of
              its own. Both lines fit unwrapped at 360px. */}
          <ChoiceChips
            hideLabel
            label="Cycle shape"
            class="flex flex-col gap-1"
            chipClass="w-full text-left"
            value={settings.hasDeloadWeek ? settings.deloadSupplemental ?? 'normal' : 'none'}
            onChange={shape => void handleCycleShapeChange(
              shape === 'none' ? { hasDeloadWeek: false } : { hasDeloadWeek: true, deloadSupplemental: shape },
            )}
            options={CYCLE_SHAPES}
          />
          <p class="text-faint text-xs mt-1">
            3-week: TMs progress after week 3.
            <br />
            4-week: week 4 is a light deload, and the mode sets what supplemental +
            cross-lift work does that week — skip it, run it at deload %, or at
            normal (~65%) weights.
          </p>
        </div>

        <Show when={currentCycleWeek() !== null}>
          <div class="mb-6">
            <SectionLabel class="mb-2">CYCLE</SectionLabel>
            {/* One row of identical squares used to do two opposite things:
                tapping a lower number reopened a finished week, a higher one
                marked the weeks between as skipped. Same control, opposite
                semantics, discoverable only by tapping it. Split by intent, with
                the consequence in the label rather than only in the confirm. */}
            <div class="py-1">
              <div class="text-text text-sm tracking-widest uppercase mb-3">
                Week {currentCycleWeek()} of {finalWeek()}
              </div>
              <div class="flex flex-col gap-3 items-start">
                <For each={(finalWeek() === 4 ? [1, 2, 3, 4] : [1, 2, 3]) as Array<1 | 2 | 3 | 4>}>{(w) => (
                  <>
                    <Show when={w < (currentCycleWeek() ?? 1)}>
                      <div>
                        <Button
                          onClick={() => void handleReopenWeek(w)}
                          class="border border-border text-muted px-3 py-1.5 text-xs tracking-widest hover:border-warn hover:text-warn"
                        >
                          ‹ REOPEN WEEK {w}
                        </Button>
                        <p class="text-faint text-xs mt-1">Redo it — past entries are kept.</p>
                      </div>
                    </Show>
                    <Show when={w > (currentCycleWeek() ?? 1)}>
                      <div>
                        <Button
                          onClick={() => void handleSkipToWeek(w)}
                          class="border border-border text-muted px-3 py-1.5 text-xs tracking-widest hover:border-danger hover:text-danger"
                        >
                          SKIP TO WEEK {w} ›
                        </Button>
                        <p class="text-faint text-xs mt-1">
                          {w - (currentCycleWeek() ?? 1) > 1
                            ? `Weeks ${currentCycleWeek()}–${w - 1} are marked skipped.`
                            : `Week ${currentCycleWeek()} is marked skipped.`}
                        </p>
                      </div>
                    </Show>
                  </>
                )}</For>
              </div>
            </div>
            <Show when={currentCycleWeek() === finalWeek()}>
              <div class="flex items-start gap-4 py-1">
                <span class="w-20 shrink-0" />
                <div>
                  <Button
                    onClick={() => void handleSkipDeload()}
                    class="border border-border text-muted text-xs tracking-widest px-3 py-1.5 hover:border-danger hover:text-danger"
                  >
                    END CYCLE NOW
                  </Button>
                  <p class="text-faint text-xs mt-1">
                    Skips what's left of the week; TMs progress.
                  </p>
                </div>
              </div>
            </Show>
          </div>
        </Show>
      </Group>

      <Group id="training" label="TRAINING">
        <div class="mb-6">
          <SectionLabel class="mb-2">REST TIMERS</SectionLabel>
          {/* A completed set arms both bells; the lifter decides whether the
              first was enough or the second is needed. A missed set skips both
              and arms only its longer recovery bell. */}
          <For each={[
            { label: 'First bell', hint: 'after any completed set', field: 'restTimer1' as const, value: settings.restTimer1 },
            { label: 'Second bell', hint: 'same rest, if more recovery is needed', field: 'restTimer2' as const, value: settings.restTimer2 },
            { label: 'Failed-set bell', hint: 'the only bell after a missed set', field: 'restTimerFail' as const, value: settings.restTimerFail },
          ]}>{({ label, hint, field, value }) => (
            <div class="py-2 border-b border-border-dim">
              <div class="flex items-center gap-3">
                <span class="text-muted flex-1 text-xs uppercase tracking-widest">{label}</span>
                <Button onClick={() => timerStep(field, -30)} aria-label={`Decrease ${label.toLowerCase()} rest timer`} class="border border-border px-2 py-0.5 text-muted hover:text-text">-</Button>
                <span class="text-text w-12 text-center">{formatDuration(value)}</span>
                <Button onClick={() => timerStep(field, 30)} aria-label={`Increase ${label.toLowerCase()} rest timer`} class="border border-border px-2 py-0.5 text-muted hover:text-text">+</Button>
              </div>
              <div class="text-faint text-xs mt-0.5">{hint}</div>
            </div>
          )}</For>
          <SwitchRow
            label="Rest notifications"
            checked={settings.restTimerNotifications}
            onChange={on => void setRestNotifications(on)}
          />
        </div>

        <div class="mb-6">
          <SectionLabel class="mb-2">e1RM HIGH-REP DISCOUNT</SectionLabel>
          <ChoiceChips
            hideLabel
            label="e1RM high-rep discount"
            value={settings.highRepDiscount ?? 'off'}
            onChange={highRepDiscount => void updateSettings({ highRepDiscount })}
            options={DISCOUNTS}
          />
          <p class="text-faint text-xs mt-1">
            Reps over 6 on an AMRAP set are less reliable strength indicators — higher
            settings trust them less when estimating your 1RM. Off leaves the Wathan
            formula unchanged.
          </p>
        </div>
      </Group>

      <Group id="equipment" label="EQUIPMENT" defaultCollapsed>
        <div class="mb-6">
          <SectionLabel class="mb-2">PLATES</SectionLabel>
          <div class="flex items-center gap-3 py-1 border-b border-border-dim">
            <span class="text-muted w-20 uppercase tracking-widest text-xs">Bar</span>
            <Stepper value={settings.barWeight} onChange={v => updateSettings({ barWeight: v })} step={2.5} min={10} max={100} fieldLabel="bar weight" />
            <span class="text-muted text-xs">lb</span>
          </div>
          <For each={DEFAULT_PLATES}>{({ weight }) => {
            const plate = () => settings.plates.find(p => p.weight === weight) ?? { weight, count: 0 }
            return (
              <div class="flex items-center gap-3 py-1 border-b border-border-dim">
                <span class="text-muted w-20 text-right font-mono text-xs">{weight} lb</span>
                <Stepper
                  value={plate().count}
                  onChange={v => {
                    const next = settings.plates.some(p => p.weight === weight)
                      ? settings.plates.map(p => p.weight === weight ? { ...p, count: v } : p)
                      : [...settings.plates, { weight, count: v }]
                    void updateSettings({ plates: next })
                  }}
                  step={1}
                  min={0}
                />
              </div>
            )
          }}</For>
        </div>

        <BandInventory onChanged={() => void load()} />

        <div class="mb-6">
          <SectionLabel class="mb-2">EXERCISES</SectionLabel>

          <For each={exercisesByName(false)} keyed={ex => ex.id}>{ex => (
            <div class="py-1 border-b border-border-dim">
              <Show when={editingEx() === ex().id} fallback={
                <div class="flex items-center justify-between">
                  <span class="text-text uppercase tracking-widest">
                    {ex().name}
                    <Show when={ex().category}>
                      <span class="text-faint text-xs ml-2">{CATEGORY_LABEL[ex().category!]}</span>
                    </Show>
                  </span>
                  <div class="flex items-center gap-4">
                    <BandSettings entity={ex()} kind="exercise" onSaved={() => void load()} />
                    <Button aria-label={`edit ${ex().name}`} onClick={() => { setEditingEx(ex().id!); setEditExError(null); setEditExName(ex().name); setEditExCategory(ex().category ?? 'push'); setEditExPlateMode(ex().plateMode ?? (ex().usesBarbell === true ? 'paired' : 'none')); setEditExImplementBase(ex().implementBase ?? (ex().plateMode === 'total' ? 0 : settings.barWeight)); setEditExIncrement(accessoryIncrements()[ex().id!]?.incrementLb ?? DEFAULT_ACCESSORY_INCREMENT_LB) }} class="text-muted text-xs hover:text-accent">edit</Button>
                    <Button aria-label={`archive ${ex().name}`} onClick={() => void handleArchiveExercise(ex().id!)} class="text-muted text-xs hover:text-danger">archive</Button>
                  </div>
                </div>
              }>
                <ExerciseEditor
                  name={editExName()}
                  onNameChange={name => { setEditExName(name); setEditExError(null) }}
                  nameError={editExError()}
                  category={editExCategory()}
                  onCategoryChange={setEditExCategory}
                  plateMode={editExPlateMode()}
                  onPlateModeChange={setEditExPlateMode}
                  implementBase={editExImplementBase()}
                  onImplementBaseChange={setEditExImplementBase}
                  increment={accessoryIncrements()[ex().id!] ? editExIncrement() : null}
                  onIncrementChange={setEditExIncrement}
                  onSave={() => handleRenameExercise(ex().id!)}
                  onCancel={() => setEditingEx(null)}
                />
              </Show>
            </div>
          )}</For>

          <Show when={exercises().some(ex => ex.archived)}>
            <>
              <SectionLabel tone="text-faint" class="mt-4 mb-2">ARCHIVED</SectionLabel>
              <For each={exercisesByName(true)} keyed={ex => ex.id}>{ex => (
                <div class="py-1 border-b border-border-dim flex items-center justify-between">
                  <span class="text-faint text-sm uppercase tracking-widest">{ex().name}</span>
                  <Button onClick={() => handleUnarchiveExercise(ex().id!)} class="text-muted text-xs hover:text-accent">unarchive</Button>
                </div>
              )}</For>
            </>
          </Show>

          <Show when={showAddEx()} fallback={
            <Button
              onClick={() => setShowAddEx(true)}
              class="mt-2 border border-border text-muted px-3 py-2 text-xs tracking-widest uppercase hover:border-accent hover:text-accent"
            >
              + ADD EXERCISE
            </Button>
          }>
            <div class="flex flex-col gap-3 mt-2">
              <TextField
                label="Exercise name"
                value={newExName()}
                onChange={name => { setNewExName(name); setNewExError(null) }}
                onEnter={() => void handleAddExercise()}
                error={newExError()}
                autofocus
              />
              <ChoiceChips label="Measured" value={newExType()} onChange={setNewExType} options={EXERCISE_TYPES} />
              <ChoiceChips label="Category" value={newExCategory()} onChange={setNewExCategory} options={CATEGORIES} />
              <div class="flex gap-3">
                <Button onClick={handleAddExercise} class="border border-accent text-accent px-3 py-2 text-xs tracking-widest uppercase">ADD</Button>
                <Button onClick={() => setShowAddEx(false)} class="text-muted px-3 py-2 text-xs tracking-widest uppercase">cancel</Button>
              </div>
            </div>
          </Show>
        </div>
      </Group>

      <Group id="app" label="APP">
        <div class="mb-6">
          <SectionLabel class="mb-3">THEME</SectionLabel>
          <RadioGroup
            aria-label="Theme"
            value={settings.theme}
            onValueChange={theme => { if (theme) void updateSettings({ theme }) }}
            class="flex flex-wrap gap-x-4 gap-y-3"
          >
            <For each={Object.entries(THEMES)}>{([key, t]) => (
              <Radio value={key} class="group flex flex-col items-center gap-1.5 text-muted data-checked:text-accent">
                <span
                  class="w-14 h-10 p-1 rounded-sm border-2 flex flex-col gap-1 border-transparent group-data-checked:border-(--swatch)"
                  style={{ 'background-color': t.vars['--color-bg'], '--swatch': t.vars['--color-accent'] }}
                >
                  <span class="flex-1 rounded-sm" style={{ 'background-color': t.vars['--color-surface'] }} />
                  <span class="h-1 w-1/2 rounded-full" style={{ 'background-color': t.vars['--color-accent'] }} />
                </span>
                <span class="text-xs uppercase tracking-widest group-data-checked:underline underline-offset-4">{t.label}</span>
              </Radio>
            )}</For>
          </RadioGroup>
        </div>

        <DiagnosticsPanel />
      </Group>

      <Group id="data" label="DATA" tone="text-danger">
        <div>
          <Show when={canInstall()}>
            <Button onClick={async () => { if (await install()) showToast('Installed') }} class="border border-accent text-accent px-4 py-2 mb-6 text-xs uppercase tracking-widest">
              INSTALL APP
            </Button>
          </Show>

          <SectionLabel class="mb-3">BACKUP</SectionLabel>
          <div class="flex flex-wrap gap-3 mb-4">
            <Button onClick={() => void exportJson(db)} class="border border-border px-4 py-2 text-muted text-xs uppercase tracking-widest hover:border-accent hover:text-accent">
              EXPORT JSON
            </Button>
            <Button onClick={() => void exportCsv(db)} class="border border-border px-4 py-2 text-muted text-xs uppercase tracking-widest hover:border-accent hover:text-accent">
              EXPORT CSV
            </Button>
            {/* Only once there is PT data: a button that downloads a file with
                nothing but a header row is worse than no button. */}
            <Show when={hasPtData()}>
              <Button onClick={() => void exportPtCsv(db)} class="border border-border px-4 py-2 text-muted text-xs uppercase tracking-widest hover:border-accent hover:text-accent">
                EXPORT PT CSV
              </Button>
            </Show>
          </div>

          <div class="text-faint text-xs leading-relaxed mb-8">
            JSON backup holds all history, PT included. CSV exports completed sessions for
            spreadsheets; PT runs get their own file, since a rehab check has no lift or week.
          </div>

          {/* Only what has no way back: each of these deletes rows outright.
              Import lives here rather than beside EXPORT — restoring a backup
              wipes every table first, which makes it the most destructive
              button in the app, and next to the exports it read as one more
              harmless file operation. Anything the user can put back by hand
              (a deload, an archive) belongs beside what it changes. */}
          <SectionLabel tone="text-danger" class="mb-2">IRREVERSIBLE</SectionLabel>
          <div class="border border-danger/40 p-3">
            <ImportButton
              onFile={file => void handleImport(file)}
              error={importError()}
              class="border border-border text-muted px-3 py-1.5 text-xs font-mono tracking-widest hover:border-danger hover:text-danger"
            >
              IMPORT JSON
            </ImportButton>
            <p class="text-faint text-xs mt-1 mb-4">
              Replaces everything with the backup file. Export first.
            </p>
            <Button
              onClick={() => void handleCleanupAccessoryData()}
              class="border border-border text-muted px-3 py-1.5 text-xs font-mono tracking-widest hover:border-danger hover:text-danger"
            >
              CLEANUP ORPHANS
            </Button>
            <p class="text-faint text-xs mt-1">
              Deletes accessory and PT rows whose session, routine or exercise is gone, and
              archives exercises nothing uses.
            </p>
          </div>
        </div>
      </Group>

      <Show when={deloadTarget()}>{target => (
        <DeloadModal
          lift={target().lift}
          onCancel={() => setDeloadTarget(null)}
          onComplete={async () => { setDeloadTarget(null); await load() }}
        />
      )}</Show>

      <CycleCompleteModal
        data={cycleCompleteData()}
        onDismiss={async () => { setCycleCompleteData(null); await load() }}
        onDeloadComplete={async () => { setCycleCompleteData(null); await load() }}
        onDoubleIncrement={async (liftId, progressionIncrement) => {
          setCycleCompleteData(await applyCycleDoubling(db, cycleCompleteData(), liftId, progressionIncrement))
        }}
      />

      <Show when={setupLiftId() !== null || draftLift() !== null}>
        <LiftSetupModal
          liftId={setupLiftId() ?? undefined}
          draftLift={draftLift() ?? undefined}
          collectTm={draftLift() !== null}
          onCommit={() => { setSetupLiftId(null); setDraftLift(null); setNewLift(NEW_LIFT); void load() }}
          onCancel={() => {
            const d = draftLift()
            if (d) {
              setNewLift(d)
              setShowAddLift(true)
              setDraftLift(null)
            } else {
              setSetupLiftId(null)
            }
          }}
        />
      </Show>
    </div>
  )
}
