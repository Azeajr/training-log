import type { BandLoad, BandProfile } from '../types/domain'
import BandSettings from '../components/forms/BandSettings'
import { bandProfileFor } from '../lib/band-loading'
import { createMemo, createSignal, createEffect, flush, For, onCleanup, Show, untrack } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import { db } from '../db/index'
import type { Lift, Exercise, Session, Set as TrainingSet } from '../types/domain'
import { workout, addSet, removeSet, logSet, editSet, moveToSet, deleteLastSet, logCrossSet, editCrossSet, deleteLastCrossSetFor, skipSets, unskipSet, startRest, clearSession, setNotes, persistenceError, type ActiveAccessory } from '../store/workout-store'
import {
  getSupplementalLabel, shouldShowJokerButton, isSupplementalType,
  getCrossLabel, effectiveSupplementalWeek, restTypeAfterSet,
} from '../lib/calc'
import { ACCESSORY_SETS } from '../lib/calc'
import { composeAllSets, amrapTargetsFor, nextJoker, type AddedSet, type ComposedSet } from '../lib/workout-compose'
import type { AmrapTarget, MainSet, FslSet, WarmupSet, JokerSet, CrossSet } from '../lib/calc'
import type { SupplementalTemplate } from '../types/domain'
import { advanceCycleIfComplete, getRecentWorkingSets, applyCycleDoubling } from '../lib/cycle'
import { discardPendingSession, finalizePendingSession, reconcileActiveSession } from '../lib/session'
import { createSerialQueue } from '../lib/serial-queue'
import { detectPRs } from '../lib/pr'
import { getCurrentTm, setTm } from '../lib/training-max'
import { loadCrossPlan } from '../lib/lift'
import { settings } from '../store/settings-store'
import { useConfirmation } from '../hooks/use-confirmation'
import { showToast } from '../store/toast-store'
import { isSameSet, recordSaveFailure, settleSet, type LostSet, type SetName } from '../store/save-failure-store'
import SaveFailureBanner from '../components/workout/SaveFailureBanner'
import CollapsibleSection from '../components/workout/CollapsibleSection'
import SetRow from '../components/workout/SetRow'
import AccessoryPicker from '../components/workout/AccessoryPicker'
import AccessoryLog from '../components/workout/AccessoryLog'
import CrossBlockLog from '../components/workout/CrossBlockLog'
import { liftWeightFloor, resolveLiftLoading, type PlateLoading } from '../lib/plate-loading'
import RestTimer from '../components/workout/RestTimer'
import { activeSetIn, afterRestBar, revealLog, revealSet } from '../lib/scroll'
import SessionBar, { isOutstanding, scrollToSection, type SessionSegment } from '../components/workout/SessionBar'
import BottomBar from '../components/layout/BottomBar'
import NotesField from '../components/forms/NotesField'
import CycleCompleteModal from '../components/modals/CycleCompleteModal'
import type { CycleCompleteData } from '../components/modals/CycleCompleteModal'
import TmRecommendationModal from '../components/modals/TmRecommendationModal'
import AccessoryTmModal from '../components/modals/AccessoryTmModal'
import { getAccessoryTmRecommendations, applyAccessoryTm } from '../lib/accessory-tm'
import type { AccessoryTmRecommendation } from '../lib/accessory-tm'
import { getSessionTmRecommendation } from '../lib/tm-recommendations'
import type { SessionTmRecommendation } from '../lib/tm-recommendations'
import Rule from '../components/layout/Rule'
import SectionLabel from '../components/layout/SectionLabel'
import ExerciseHistoryModal from '../components/modals/ExerciseHistoryModal'
import LiftHistoryModal from '../components/modals/LiftHistoryModal'
import { ASSISTANCE_SECTIONS, SECTION_LABEL, type AssistanceSlot } from '../lib/assistance'
import Button from '../components/ui/Button'
import Fold from '../components/ui/Fold'

interface LoadedCrossBlock {
  movementLiftId: number
  movementName: string
  movementLoading: PlateLoading | null
  movement: Lift
  weightMode: 'fsl' | 'percent'
  percent: number | null
  sets: number
  reps: number
  computed: CrossSet[]
  /** No plan behind it: sets logged against a block that has since gone away. */
  unplanned?: boolean
}

// Every set mutation — log, edit, undo, on the linear list and on the cross
// blocks alike — runs through one queue, in tap order. These share a
// positional model: `loggedSets[i]` is the set at position i of the plan, and
// a rollback says "remove the last one", which is only true while one
// mutation is in flight. Overlapping them let a failed earlier save pop a
// later successful one, and let an undo run against a row whose insert had
// not returned its id yet — removing nothing from the database and leaving
// the row behind with no store entry (F14).
//
// One for the app, not for the screen: a set can still be on its way to the
// database when the screen is left and opened again.
const setMutations = createSerialQueue()

/**
 * The index in `loggedSets` of the row belonging to a planned slot, or -1.
 *
 * By what the set IS — its type and set number, which is what the database row
 * carries too — rather than by where it sits in the plan. `logSet` appends, so
 * position only ever agreed with the plan while every set was logged in order.
 */
const loggedIndexOf = (planned: SetName) => workout.loggedSets.findIndex(l => isSameSet(l, planned))

/**
 * The list on the page. A failed save outlives the screen it happened on, and its RETRY goes
 * by the list that is open now, not by the one it was tapped in.
 */
let openList: {
  /** Whether this set is the current one, still at this place. */
  isCurrent: (set: SetName, at: number) => boolean
  log: (set: SetName, reps: number, weight: number, bandLoad?: BandLoad | null) => Promise<void>
} | null = null

/** The sets logged in one cross-lift block, in order. */
const crossLogged = (liftId: number) => workout.loggedCrossSets.filter(s => s.liftId === liftId)

function SetSection(props: {
  sets: () => (WarmupSet | MainSet | JokerSet | FslSet | CrossSet)[]
  offset: () => number
  forceAmrapFalse?: boolean
  amrapTargets?: () => AmrapTarget[]
  onWeightChange?: (weight: number) => void
  onLog: (idx: number, reps: number, weight: number, bandLoad?: BandLoad | null) => void
  onEdit: (idx: number, reps: number, weight: number, bandLoad?: BandLoad | null) => void
  onDelete: () => void
  /** Take an added set off the plan. For the sections that can hold one. */
  onRemove?: (kind: AddedSet) => void
  loading?: PlateLoading | null
  bandProfile?: BandProfile | null
  // Reports the active row's element up to the page so Workout can scroll to it.
  onActiveRef?: (el: HTMLDivElement) => void
}) {
  // `keyed={false}`: these lists are keyed by position (a set's slot in the
  // linear flow), and a rebuild with fresh object refs must update rows in place
  // rather than remount them. For remounts every row on a fresh-ref rebuild,
  // which re-fires the active row's activeRef and yanks the page scroll back to
  // the linear cursor — even when the rebuild was triggered by unrelated
  // (cross-lift) logging. An unkeyed For reuses the row per position, so only a genuine
  // isActive/isCompleted transition mounts/unmounts the active-set form.
  return (
    <For keyed={false} each={props.sets()}>
      {(s, i) => {
        const globalIdx = () => props.offset() + i
        // The logged row this slot OWNS, found by what it is rather than by
        // where the cursor happens to be. `logSet` appends while this used to
        // read by global index, which agreed only while every set was logged in
        // order with no gaps: skip three warmups and log main set 1 and the row
        // read `loggedSets[3]` — undefined — so the set just logged rendered
        // blank, and an edit landed on a neighbour.
        const loggedIdx = () => loggedIndexOf(s())
        const logged = () => workout.loggedSets[loggedIdx()]
        const skipped = () => workout.skippedSets.includes(globalIdx())
        const added = () => (s() as ComposedSet).added
        return (
          <SetRow
            set={{ ...s(), isAmrap: props.forceAmrapFalse ? false : !!(s() as MainSet).isAmrap }}
            isActive={workout.currentSetIndex === globalIdx() && !skipped()}
            isCompleted={loggedIdx() !== -1}
            isSkipped={skipped()}
            onUnskip={skipped() ? () => unskipSet(globalIdx()) : undefined}
            loggedReps={logged()?.reps}
            loggedWeight={logged()?.weight}
            loggedBandLoad={logged()?.bandLoad}
            previousBandLoad={workout.loggedSets[loggedIdx() - 1]?.bandLoad}
            bandProfile={props.bandProfile}
            amrapTargets={(s() as MainSet).isAmrap && props.amrapTargets ? props.amrapTargets() : undefined}
            onLog={(reps, weight, bandLoad) => props.onLog(globalIdx(), reps, weight, bandLoad)}
            onEdit={(reps, weight, bandLoad) => props.onEdit(loggedIdx(), reps, weight, bandLoad)}
            onWeightChange={(s() as MainSet).isAmrap ? props.onWeightChange : undefined}
            onDelete={loggedIdx() !== -1 && loggedIdx() === workout.loggedSets.length - 1 ? props.onDelete : undefined}
            onRemove={added() ? () => props.onRemove?.(added()!) : undefined}
            loading={props.loading}
            activeRef={props.onActiveRef}
            primary
          />
        )
      }}
    </For>
  )
}

export default function Workout() {
  const navigate = useNavigate()
  const { confirm, confirmWithChoice } = useConfirmation()

  const [lift, setLift] = createSignal<Lift | null>(null)
  const [supplementalTemplate, setSupplementalTemplate] = createSignal<SupplementalTemplate>('fsl')
  const [crossBlocks, setCrossBlocks] = createSignal<LoadedCrossBlock[]>([])
  const [amrapTargets, setAmrapTargets] = createSignal<AmrapTarget[]>([])
  const [pickerSlot, setPickerSlot] = createSignal<AssistanceSlot | null>(null)
  const [historyExerciseId, setHistoryExerciseId] = createSignal<number | null>(null)
  const [liftHistoryId, setLiftHistoryId] = createSignal<number | null>(null)
  const liftHistoryName = () => {
    const id = liftHistoryId()
    if (id == null) return ''
    if (id === workout.activeSession?.liftId) return lift()?.name ?? ''
    const block = crossBlocks().find(b => b.movementLiftId === id)
    return block?.movementName ?? ''
  }
  const historyExercise = () => {
    const id = historyExerciseId()
    if (id == null) return null
    const acc = workout.activeAccessories.find(a => a.exerciseId === id)
    return acc ? { id, name: acc.exerciseName } : null
  }
  // Extras = anything not in one of the three fixed slots. Catches 'extra',
  // missing slots, and any legacy/renamed slot value (e.g. a pre-rename
  // 'single_leg_core' left in an in-progress session) so nothing is orphaned.
  const extraAccessories = () => workout.activeAccessories.filter(
    a => !ASSISTANCE_SECTIONS.includes(a.slot as typeof ASSISTANCE_SECTIONS[number])
  )
  const [exercises, setExercises] = createSignal<Exercise[]>([])
  const [cycleCompleteData, setCycleCompleteData] = createSignal<CycleCompleteData | null>(null)
  const [tmRecommendation, setTmRecommendation] = createSignal<SessionTmRecommendation | null>(null)
  const [accessoryTms, setAccessoryTms] = createSignal<AccessoryTmRecommendation[]>([])
  // The session being finalized, held across the post-session modal chain.
  const [pendingFinish, setPendingFinish] = createSignal<{ session: Session; sessionId: number } | null>(null)
  // Skip and Exit live behind this. Both end the session without keeping it, and
  // sitting them beside COMPLETE gave the two exceptional actions the same
  // weight as the routine one, at the moment the user is most tired.
  const [showOptions, setShowOptions] = createSignal(false)

  const [recentWorkingSets, setRecentWorkingSets] = createSignal<Array<{ weight: number; reps: number }>>([])
  const [tmWeight, setTmWeight] = createSignal(0)
  // In-flight guard for the session-ending handlers. A double-tap on COMPLETE
  // would run the accessory bulkAdds twice; SKIP/EXIT racing COMPLETE could
  // discard a session mid-finalize.
  const [finishing, setFinishing] = createSignal(false)
  // The gate; the signal is what the buttons show. See `useSingleFlight`.
  let finishRunning = false

  // The page owns scroll-to-active: there is one current set on the page (the
  // linear cursor), and the active SetRow reports its element here. Bringing it
  // into view whenever it changes follows the cursor as you log. Independent
  // sections (cross, accessories) don't report, so they never pull focus.
  const [activeRowEl, setActiveRowEl] = createSignal<HTMLDivElement>()
  createEffect(activeRowEl, el => revealSet(el))

  // Once more after a rest starts. That waits for the set to be saved, so by
  // then the row above, or the block the lift handed over to, is already in place
  // over a bar that is about to grow and cover LOG.
  const revealAboveRest = () => afterRestBar(() => {
    const row = untrack(activeRowEl)
    if (row?.isConnected) return revealSet(row)
    const next = untrack(nextBlock)
    if (next) revealSet(activeSetIn(next.id))
  })

  /** Whether a set of the plan has nothing left to log: it is done, or was skipped. */
  const isSettled = (planned: ComposedSet, index: number) =>
    workout.skippedSets.includes(index) || loggedIndexOf(planned) !== -1

  // The current set is the first one still to do. The cursor used to count on after a
  // log and back after an undo, which is the same set only while nothing was skipped.
  // With a warmup skipped it could stop on that one, or on a set already done, where no
  // row has a LOG — and the lift could not go on.
  const goToNextSet = () => {
    const next = allSets().findIndex((planned, i) => !isSettled(planned, i))
    moveToSet(next === -1 ? allSets().length : next)
  }

  // Plate-loading for the session's own lift (warmup/main/joker/supplemental).
  const ownLoading = (): PlateLoading | null => {
    const l = lift()
    return l ? resolveLiftLoading(l, settings.barWeight) : null
  }

  createEffect(() => workout.activeSession, session => {
    if (session) void untrack(loadData)
  })

  // The sets on the page follow from the plan that was loaded and from what the store holds.
  // They used to be a copy, made again by every handler that changed something, and one that
  // did not left an added set behind (#228) or a weight that was no longer right.
  const [loadedFor, setLoadedFor] = createSignal<number | null>(null)
  const composed = createMemo(() => {
    const session = workout.activeSession
    if (!session || session.id !== loadedFor()) return { all: [], cross: [] }
    return composeAllSets({
      tm: tmWeight(), week: session.week, template: supplementalTemplate(),
      floor: lift() ? liftWeightFloor(lift()!, settings.barWeight) : 0,
      deloadSupplemental: settings.deloadSupplemental,
      loggedSets: workout.loggedSets,
      added: workout.addedSets,
      crossBlocks: crossBlocks(),
      loggedCrossSets: workout.loggedCrossSets,
    })
  })
  const allSets = (): ComposedSet[] => composed().all
  const crossSets = (): CrossSet[] => composed().cross

  const loadData = async () => {
    const session = workout.activeSession
    if (!session) return
    // Reconcile on route entry. Two ways the store outlives its row: an exit
    // that deleted the session but crashed before clearSession ran leaves it
    // pointing at a gone id (logging into that would insert child rows with no
    // parent — no FK, silently orphaned), and a kill during the post-complete
    // modal chain leaves it pointing at a row the database already finished.
    // Neither is resumable, so drop the dead ref rather than render live
    // controls over it (F13).
    //
    // This does not disturb the live post-complete flow: that chain never
    // reassigns `workout.activeSession`, so this effect does not re-run while
    // the modals are up. It fires on a genuine mount — which is exactly the
    // moment the session is over and there is nothing here to resume.
    //
    // Fetched in parallel with the lift so the check adds no latency before
    // setLift (the action bar is live before loadData finishes).
    // `exercises` is fetched up here, with the session and lift, rather than on
    // the last await below. It depends on nothing ahead of it, and every
    // accessory row needs it to know whether it logs reps, time or distance —
    // `workout.activeAccessories` is hydrated synchronously from localStorage,
    // so it renders long before a late fetch would land (F56).
    const [liveRow, l, exerciseRows] = await Promise.all([
      session.id ? reconcileActiveSession(db, session) : Promise.resolve(null),
      db.lifts.get(session.liftId),
      db.exercises.toArray(),
    ])
    setExercises(exerciseRows)
    if (session.id && !liveRow) {
      clearSession()
      navigate('/today')
      return
    }
    if (!l) return
    setLift(l)

    const tm = await getCurrentTm(db, l.id!)
    setTmWeight(tm)

    const template = settings.supplementalTemplate ?? 'fsl+bbb'
    setSupplementalTemplate(template)

    // Load cross-lift supplemental blocks for this day before composing, which
    // needs them. Today's preview reads the same plan.
    const plan = await loadCrossPlan(db, session.liftId, session.week, settings)
    const loaded: LoadedCrossBlock[] = plan.map(({ block, movement, movementLiftId, computed }) => ({
      movementLiftId,
      movementName: movement.name,
      movementLoading: resolveLiftLoading(movement, settings.barWeight),
      movement,
      weightMode: block.weightMode,
      percent: block.percent,
      sets: block.sets,
      reps: block.reps,
      computed,
    }))
    // Cross work that was logged and then lost its plan — the block was removed
    // or cross-lift was switched off mid-session, or `deloadSupplemental` moved
    // to `skip` during a week-4 session. `composeCrossSets` restores those sets,
    // but the page renders one section per *block*, so without a block to hang
    // them on they would still be invisible while their rows keep counting
    // toward History, PRs and Stats (F32). Given a block, the existing "extra
    // sets logged beyond the plan" tail does the rest. The lifts table is read
    // only when there is such work: loadCrossPlan has already read it once.
    const plannedIds = new Set(loaded.map(b => b.movementLiftId))
    const orphaned = workout.loggedCrossSets.filter(s => s.liftId != null && !plannedIds.has(s.liftId))
    const allLifts = orphaned.length > 0 ? await db.lifts.toArray() : []
    for (const s of orphaned) {
      if (s.liftId == null || plannedIds.has(s.liftId)) continue
      const mLift = allLifts.find(l => l.id === s.liftId)
      if (!mLift) continue
      plannedIds.add(s.liftId)
      loaded.push({
        movementLiftId: s.liftId,
        movementName: mLift.name,
        movementLoading: resolveLiftLoading(mLift, settings.barWeight),
        movement: mLift,
        weightMode: 'percent',
        percent: null,
        sets: 0,
        reps: 0,
        computed: [],
        unplanned: true,
      })
    }
    setCrossBlocks(loaded)

    setLoadedFor(session.id ?? null)
    flush()
    // A cursor saved while it still counted can be on a set with no LOG.
    const current = allSets()[workout.currentSetIndex]
    if (current && isSettled(current, workout.currentSetIndex)) goToNextSet()

    if (session.week !== 4) {
      const amrapSet = mainSets().find(s => s.isAmrap)
      if (amrapSet) {
        const recent = await getRecentWorkingSets(db, session.liftId, settings.highRepDiscount)
        setRecentWorkingSets(recent)
        setAmrapTargets(targetsFor(amrapSet.weight, recent))
      }
    }

  }

  const targetsFor = (weight: number, recent = recentWorkingSets()): AmrapTarget[] =>
    amrapTargetsFor(weight, recent, tmWeight(), settings.highRepDiscount)

  const handleAmrapWeightChange = (weight: number) => setAmrapTargets(targetsFor(weight))

  // Human-readable set type for the failure banner: 'fsl+bbb' means nothing to
  // a lifter, "supplemental" does.
  const setLabel = (type: string) =>
    type === 'main' ? 'Main'
      : type === 'warmup' ? 'Warmup'
      : type === 'joker' ? 'Joker'
      : isSupplementalType(type) ? 'Supplemental'
      : type

  // Both channels for one failure: the toast catches the user who is looking,
  // the banner (and the persisted session gap behind it) catches the one who
  // isn't. The old code had only the first, which vanished after 2.5s.
  const reportSaveFailure = (
    err: unknown,
    noun: 'set' | 'edit',
    /** "Main", or the movement of a cross-lift. */
    name: string,
    set: LostSet,
    retry: () => Promise<void>,
    // Whether replaying `retry` would still mean what it meant here. Bound to
    // the session that produced the failure, and to the set — both can be
    // superseded while the banner is up.
    retryApplies: () => boolean,
  ) => {
    const message = err instanceof Error ? err.message : 'unknown error'
    showToast(`Failed to save ${noun}: ${message}`)
    const sessionId = workout.activeSession?.id
    if (sessionId == null) return
    const describe = `${noun === 'edit' ? 'Edit to ' : ''}${name} set ${set.setNumber} · ${set.weight}lb × ${set.reps}`
    recordSaveFailure({ sessionId, set, describe, message, retry, retryApplies })
  }

  /** Take a set out of the database. If that fails it is still logged, and the row still shows it. */
  const deleteRow = async ({ id, sessionId, type, setNumber, liftId }: TrainingSet): Promise<boolean> => {
    try {
      if (id) await db.sets.delete(id)
      settleSet(sessionId, { type, setNumber, liftId })
      return true
    } catch (err) {
      showToast(`Failed to undo set: ${err instanceof Error ? err.message : 'unknown error'}`)
      return false
    }
  }

  // A tap can wait here for the one before it, and that one can fail or be the same tap
  // again. So each says which set it means when it is made, not when its turn comes.
  const handleDeleteSet = () => {
    const last = workout.loggedSets.at(-1)
    const target = last && { type: last.type, setNumber: last.setNumber }
    return setMutations.run(async () => {
      const lastSet = workout.loggedSets.at(-1)
      if (!lastSet || !target || !isSameSet(lastSet, target)) return
      if (!await deleteRow(lastSet)) return
      deleteLastSet()
      goToNextSet()
    })
  }

  const isPrCandidate = (type: string, weight: number, reps: number): boolean =>
    type !== 'warmup' && reps >= 1 && weight > 0

  // Shared by the linear and cross log paths. A cross set's record belongs to the
  // movement it trains, so callers pass that lift — naming the session's lift here
  // would credit the wrong movement.
  const checkPr = async (
    liftId: number, liftName: string, weight: number, reps: number, dbId: number,
  ) => {
    try {
      // Pass the live session: it is `pending` by definition while the workout
      // is happening, and the baseline is otherwise completed-sessions-only, so
      // without this the toast could not see the sets logged minutes ago in the
      // very session it is reporting on.
      const prs = await detectPRs(
        db, liftId, weight, reps, dbId, settings.highRepDiscount,
        workout.activeSession?.id,
      )
      if (prs.repPr || prs.e1RmPr) {
        const msgs: string[] = []
        if (prs.repPr) msgs.push(`REP PR ${weight}×${reps}`)
        if (prs.e1RmPr) msgs.push(`e1RM ${Math.round(prs.newE1Rm)}lb`)
        showToast(`${liftName.toUpperCase()} — ${msgs.join(' · ')}`, 5000)
      }
    } catch {
      // PR detection is best-effort; do not block the workout flow.
    }
  }

  const handleLog = (setIndex: number, reps: number, weight: number, bandLoad?: BandLoad | null) =>
    logPlanned(allSets()[setIndex], reps, weight, bandLoad)

  const logPlanned = ({ type, setNumber }: SetName, reps: number, weight: number, bandLoad?: BandLoad | null) =>
    setMutations.run(() => logNow({ type, setNumber }, reps, weight, bandLoad))

  const list = {
    isCurrent: (set: SetName, at: number) => {
      const there = allSets()[at]
      return workout.currentSetIndex === at && !!there && isSameSet(there, set)
    },
    log: logPlanned,
  }
  openList = list
  onCleanup(() => { if (openList === list) openList = null })

  const logNow = async (planned: SetName, reps: number, weight: number, bandLoad?: BandLoad | null) => {
    const setIndex = allSets().findIndex(s => isSameSet(s, planned))
    const s = allSets()[setIndex]
    if (!s || loggedIndexOf(s) !== -1) return
    const sessionId = workout.activeSession!.id!
    const set = {
      type: s.type,
      setNumber: s.setNumber,
      weight,
      reps,
      bandLoad: bandLoad ?? null,
      isAmrap: (s as MainSet).isAmrap ?? false,
    }
    const setData = { sessionId, ...set }
    logSet(setData, s.added)
    // Where the row actually landed. `logSet` APPENDS, so this is the end of
    // the array and not the plan index — which agreed only while every set was
    // logged in cursor order, and writes a hole into `loggedSets` the moment a
    // warmup is skipped.
    const loggedIdx = workout.loggedSets.length - 1
    goToNextSet()

    let dbId: number
    try {
      dbId = await db.sets.add(setData)
      editSet(loggedIdx, { id: dbId })
      settleSet(sessionId, set)
    } catch (err) {
      deleteLastSet(s.added)
      moveToSet(setIndex)
      // Toast for the glance, banner for the record. Retry replays the same
      // handler, so a success walks the full path (advance, PR check, rest)
      // exactly as if the first attempt had worked.
      //
      // It is bound to this session and this slot, though. The rollback puts
      // the cursor back to `setIndex`, so while it is still there the slot is
      // the same one. Once the user exits into another session, or logs that
      // set by hand, replaying the positional handler would duplicate the slot,
      // advance the cursor wrongly and misassign the row's id (F15). And the
      // cursor can stay while the set under it changes: an added one is removed,
      // or a joker goes in before it.
      const applies = () => workout.activeSession?.id === sessionId && !!openList?.isCurrent(planned, setIndex)
      reportSaveFailure(err, 'set', setLabel(s.type), set,
        // Guarded inside the closure as well as outside it: the banner hides an
        // inapplicable retry, but the callback is held by whoever recorded it
        // and must refuse on its own terms.
        async () => { if (applies()) await openList!.log(planned, reps, weight, bandLoad) },
        applies)
      return
    }

    // Every real set is a record candidate, not just the AMRAP: a joker chained
    // above the top set is the likeliest one of the day to take the e1RM, and
    // History already badges it (see prSessionIds). detectPRs scores against the
    // matching widened history, so a joker is measured against prior jokers.
    if (isPrCandidate(setData.type, weight, reps) && lift()) {
      await checkPr(lift()!.id!, lift()!.name, weight, reps, dbId)
    }

    startRest(restTypeAfterSet(reps, s.reps), setData)
    revealAboveRest()
  }

  const handleEdit = (setIndex: number, reps: number, weight: number, bandLoad?: BandLoad | null) =>
    setMutations.run(() => editSetAt(setIndex, reps, weight, bandLoad))

  const editSetAt = async (setIndex: number, reps: number, weight: number, bandLoad?: BandLoad | null) => {
    const prev = workout.loggedSets[setIndex]
    if (!prev) return
    // Snapshot before editSet: `prev` is a store proxy, so it reflects the
    // edit once applied — reading it in the catch would "revert" to the new values.
    const { id, sessionId, type, setNumber, isAmrap, reps: prevReps, weight: prevWeight } = prev
    const prevBandLoad = prev.bandLoad ? { ...prev.bandLoad } : null
    const set = { type, setNumber, weight, reps, bandLoad: bandLoad ?? null, isAmrap }
    editSet(setIndex, { reps, weight, bandLoad: bandLoad ?? null })
    if (!id) return
    try {
      await db.sets.update(id, { reps, weight, bandLoad: bandLoad ?? null })
      settleSet(sessionId, set)
    } catch (err) {
      editSet(setIndex, { reps: prevReps, weight: prevWeight, bandLoad: prevBandLoad ?? null })
      // An edit's identity is the row it edits, which is immutable — so the
      // retry finds that row again by id rather than trusting the position it
      // had when the edit failed.
      const rowIndex = () => workout.loggedSets.findIndex(s => s.id === id)
      const applies = () => workout.activeSession?.id === sessionId && rowIndex() !== -1
      reportSaveFailure(err, 'edit', setLabel(type), set,
        async () => { if (applies()) await handleEdit(rowIndex(), reps, weight, bandLoad) },
        applies)
    }
  }

  // Cross-lift supplemental logs independently of the linear set cursor: it
  // writes to its own store array and the same db.sets table (type 'cross'),
  // never touching currentSetIndex. Mirrors handleLog's optimistic add + rollback.
  const handleLogCross = (
    section: { block: LoadedCrossBlock; sets: CrossSet[] },
    localIdx: number, reps: number, weight: number, bandLoad?: BandLoad | null,
  ) => setMutations.run(async () => {
    // A block counts its sets, so this one is next only while that many are logged.
    if (crossLogged(section.block.movementLiftId).length === localIdx) await logCrossSetAt(section, localIdx, reps, weight, bandLoad)
  })

  const logCrossSetAt = async (
    section: { block: LoadedCrossBlock; sets: CrossSet[] },
    localIdx: number, reps: number, weight: number, bandLoad?: BandLoad | null,
  ) => {
    const s = section.sets[localIdx]
    const sessionId = workout.activeSession!.id!
    const set = {
      type: 'cross' as const,
      setNumber: s.setNumber,
      weight,
      reps,
      bandLoad: bandLoad ?? null,
      isAmrap: false,
      liftId: section.block.movementLiftId,
    }
    const setData = { sessionId, ...set }
    logCrossSet(setData)
    const idx = workout.loggedCrossSets.length - 1
    let dbId: number
    try {
      dbId = await db.sets.add(setData)
      editCrossSet(idx, { id: dbId })
      settleSet(sessionId, set)
    } catch (err) {
      deleteLastCrossSetFor(section.block.movementLiftId)
      // A cross block has its own cursor: how many of its sets are logged. The
      // rollback puts it back to `localIdx`, and while it is still there this
      // retry refers to the same slot.
      const applies = () => workout.activeSession?.id === sessionId
        && workout.loggedCrossSets.filter(c => c.liftId === section.block.movementLiftId).length === localIdx
      reportSaveFailure(err, 'set', section.block.movementName, set,
        async () => { if (applies()) await handleLogCross(section, localIdx, reps, weight, bandLoad) },
        applies)
      return
    }
    if (isPrCandidate(setData.type, weight, reps)) {
      await checkPr(section.block.movementLiftId, section.block.movementName, weight, reps, dbId)
    }
    startRest(restTypeAfterSet(reps, s.reps), setData)
    afterRestBar(() => revealLog(activeSetIn(`cross-${section.block.movementLiftId}`)))
  }

  const handleEditCross = (
    section: { block: LoadedCrossBlock }, localIdx: number, reps: number, weight: number, bandLoad?: BandLoad | null,
  ) => setMutations.run(() => editCrossSetAt(section, localIdx, reps, weight, bandLoad))

  const editCrossSetAt = async (
    section: { block: LoadedCrossBlock }, localIdx: number, reps: number, weight: number, bandLoad?: BandLoad | null,
  ) => {
    const liftId = section.block.movementLiftId
    const matches: number[] = []
    workout.loggedCrossSets.forEach((s, i) => { if (s.liftId === liftId) matches.push(i) })
    const absIdx = matches[localIdx]
    if (absIdx == null) return
    const { id, sessionId, setNumber, reps: prevReps, weight: prevWeight } = workout.loggedCrossSets[absIdx]
    const previousBand = workout.loggedCrossSets[absIdx].bandLoad
    const prevBandLoad = previousBand ? { ...previousBand } : null
    const set = { type: 'cross' as const, setNumber, weight, reps, bandLoad: bandLoad ?? null, isAmrap: false, liftId }
    editCrossSet(absIdx, { reps, weight, bandLoad: bandLoad ?? null })
    if (!id) return
    try {
      await db.sets.update(id, { reps, weight, bandLoad: bandLoad ?? null })
      settleSet(sessionId, set)
    } catch (err) {
      editCrossSet(absIdx, { reps: prevReps, weight: prevWeight, bandLoad: prevBandLoad ?? null })
      // Same as the linear edit: the row id is the identity, so the retry
      // re-finds its position within the block rather than trusting the old one.
      const blockIndex = () => workout.loggedCrossSets
        .filter(s => s.liftId === liftId)
        .findIndex(s => s.id === id)
      const applies = () => workout.activeSession?.id === sessionId && blockIndex() !== -1
      reportSaveFailure(err, 'edit', section.block.movementName, set,
        async () => { if (applies()) await handleEditCross(section, blockIndex(), reps, weight, bandLoad) },
        applies)
    }
  }

  const handleDeleteCross = (section: { block: LoadedCrossBlock }) => {
    const liftId = section.block.movementLiftId
    const count = crossLogged(liftId).length
    return setMutations.run(async () => {
      const logged = crossLogged(liftId)
      const last = logged.at(-1)
      if (!last || logged.length !== count) return
      if (!await deleteRow(last)) return
      deleteLastCrossSetFor(liftId)
    })
  }

  // In the queue with the rest: a LOG tapped just before it still means this set.
  const handleRemoveSet = (kind: AddedSet) => setMutations.run(async () => {
    removeSet(kind)
    goToNextSet()
  })

  const proceedAfterSession = async () => {
    const { advanced, doublingCandidates, newTms } = await advanceCycleIfComplete(db, settings.highRepDiscount)
    if (advanced) setCycleCompleteData({ newTms, doublingCandidates })
    else { clearSession(); navigate('/today') }
  }

  const finishSession = async () => {
    await proceedAfterSession()
  }

  // Step 2 of finishing: the main lift's own TM prompt, then the cycle roll-up.
  const afterAccessoryStep = async (session: Session, sessionId: number) => {
    if (session.week !== 4) {
      const l = lift()
      if (l) {
        const rec = await getSessionTmRecommendation(db, sessionId, session.liftId, l.name, settings.highRepDiscount)
        if (rec) { setTmRecommendation(rec); return }
      }
    }
    await proceedAfterSession()
  }

  const handleAccessoryTmAccept = async (accepted: AccessoryTmRecommendation[]) => {
    for (const r of accepted) {
      try {
        await applyAccessoryTm(db, r.exerciseId, r.suggestedTm)
      } catch {
        showToast(`Failed to update ${r.exerciseName} training max`)
      }
    }
    setAccessoryTms([])
    const p = pendingFinish()
    if (p) await afterAccessoryStep(p.session, p.sessionId)
  }

  const handleAccessoryTmDismiss = async () => {
    setAccessoryTms([])
    const p = pendingFinish()
    if (p) await afterAccessoryStep(p.session, p.sessionId)
  }

  const handleTmRecommendationAccept = async (newTm: number) => {
    const rec = tmRecommendation()
    if (rec) await setTm(db, rec.liftId, newTm)
    setTmRecommendation(null)
    await proceedAfterSession()
  }

  const handleTmRecommendationDismiss = async () => {
    setTmRecommendation(null)
    await proceedAfterSession()
  }

  // Mutual exclusion for the three session-ending actions. Holding the guard
  // across the whole handler (confirm included) is what stops EXIT/SKIP from
  // racing a COMPLETE that's mid-finalize — each disables the others' buttons
  // for its duration.
  const runFinishing = async (fn: () => Promise<void>) => {
    if (finishRunning) return
    finishRunning = true
    setFinishing(true)
    try {
      // Let any set still being written land first. COMPLETE reads the store's
      // accessories and flips the session's status, and a set whose insert is
      // still in flight would either miss that or land after it (F14).
      await setMutations.idle()
      await fn()
    } catch (err) {
      // Nothing changes on the page, so without this the tap seemed to do nothing.
      showToast(`Could not end the session: ${err instanceof Error ? err.message : 'unknown error'}`)
    } finally {
      finishRunning = false
      setFinishing(false)
    }
  }

  const loggedCount = () =>
    workout.loggedSets.length
    + workout.loggedCrossSets.length
    + workout.activeAccessories.reduce((n, a) => n + a.loggedSets.length, 0)

  const hasNotes = () =>
    !!workout.notes?.trim() || workout.activeAccessories.some(a => a.notes?.trim())

  /**
   * FINISH, branching on what the session actually holds.
   *
   * It used to complete unconditionally, so starting a lift and tapping FINISH
   * marked it done on Today, advanced to the next lift, and left an empty
   * session in History — one tap, no question.
   *
   * The counting is `segments()`, which already enumerates every block across
   * main, cross and assistance and reports `total: 0` for an assistance slot
   * nobody filled — so an unfilled optional slot raises no warning for free.
   *
   * Every branch sits BEFORE `completeSession`, never inside it, and the whole
   * choice runs under the one `runFinishing` guard already held. The shared
   * action bodies below must not re-acquire it: `finishing()` would be true and
   * the chosen action would silently do nothing.
   */
  const handleComplete = () => runFinishing(async () => {
    const session = workout.activeSession
    if (!session?.id) return

    if (loggedCount() === 0 && !hasNotes()) {
      // Three outcomes, and dismissal is none of them. Two of the three destroy
      // the attempt, so Escape returns to the workout rather than landing on
      // whichever one a two-button dialog would map cancel to.
      const choice = await confirmWithChoice(
        'Nothing logged yet. There is nothing in this session to record.',
        {
          confirmLabel: 'SKIP LIFT',
          secondaryLabel: 'DISCARD ATTEMPT',
          cancelLabel: 'CONTINUE WORKOUT',
          destructive: true,
        },
      )
      if (choice === 'cancel') return
      if (choice === 'confirm') return await skipPendingAttempt(session)
      return await discardPendingAttempt(session)
    }

    if (loggedCount() === 0) {
      if (!await confirm('Save this session with notes and no logged sets?', {
        confirmLabel: 'FINISH WITH NOTES',
        cancelLabel: 'CONTINUE WORKOUT',
      })) return
      await completeSession(session, session.id)
      return
    }

    const outstanding = segments().filter(isOutstanding)
    if (outstanding.length > 0) {
      const names = outstanding.map(s => `${s.label} ${s.total - s.done}`).join(', ')
      if (!await confirm(`Still outstanding: ${names}.`, {
        confirmLabel: `FINISH WITH ${loggedCount()} LOGGED`,
        cancelLabel: 'CONTINUE WORKOUT',
      })) return
    }

    await completeSession(session, session.id)
  })

  const completeSession = async (session: Session, sessionId: number) => {
    const toSave = workout.activeAccessories.flatMap(acc =>
      acc.loggedSets
        .filter(s => s.setNumber != null)
        .map(s => ({
          sessionId,
          exerciseId: acc.exerciseId,
          setNumber: s.setNumber!,
          weight: s.weight ?? null,
          reps: s.reps ?? null,
          duration: s.duration ?? null,
          distance: s.distance ?? null,
          dropRounds: s.dropRounds ?? null,
          bandLoad: s.bandLoad ?? null,
        }))
    )
    // Independent of toSave — a note with no logged sets is still meaningful
    // ("wanted to try this, ran out of time").
    const notesToSave = workout.activeAccessories
      .filter(acc => acc.notes?.trim())
      .map(acc => ({ sessionId, exerciseId: acc.exerciseId, notes: acc.notes!.trim() }))
    // Status-conditional, so a resurrected store cannot complete a session the
    // database already finished: that appended a second copy of every accessory
    // set and overwrote the date and notes saved the first time (F13).
    const applied = await finalizePendingSession(
      db, sessionId,
      { status: 'completed', notes: workout.notes, date: new Date() },
      async () => {
        if (toSave.length > 0) await db.accessorySets.bulkAdd(toSave)
        if (notesToSave.length > 0) await db.accessoryNotes.bulkAdd(notesToSave)
      },
    )
    if (!applied) {
      const row = await db.sessions.get(sessionId)
      if (row?.status !== 'completed') {
        // Gone, or skipped out from under us. Nothing to finish.
        showToast('That session is no longer active.')
        clearSession()
        navigate('/today')
        return
      }
      // Already completed. The save is done and must not be replayed, but the
      // phase that follows it — the accessory and lift TM prompts, the cycle
      // roll-up — is exactly what a kill during the modal chain interrupts.
      // Fall through and offer it again; each of those steps guards itself.
    }
    // Accessory training maxes are asked about, not assumed — a weight dialled
    // in mid-set is a per-set decision until the whole slate says otherwise.
    const accRecs = getAccessoryTmRecommendations(workout.activeAccessories)
    setPendingFinish({ session, sessionId })
    if (accRecs.length > 0) {
      setAccessoryTms(accRecs)
      return
    }
    await afterAccessoryStep(session, sessionId)
  }

  /*
   * The two destructive endings, as action bodies.
   *
   * Shared by their own buttons and by FINISH's empty-session choice. Neither
   * acquires `runFinishing` and neither confirms: both callers have already
   * done both, and re-acquiring the guard inside it would find `finishing()`
   * true and make the action a silent no-op.
   */

  const discardPendingAttempt = async (session: Session | null) => {
    // Delete the pending session row too, not just its child rows — a leftover
    // empty pending session holds the week open (weekComplete) and shows the
    // lift as not done. discardPendingSession no-ops on a completed session.
    if (session?.id) await discardPendingSession(db, session.id)
    clearSession()
    navigate('/today')
  }

  const skipPendingAttempt = async (session: Session) => {
    if (!session.id) return
    // Only a pending attempt can be skipped. Rewriting a completed row as
    // 'skipped' would drop a finished workout out of History — the store says
    // 'pending' for the whole post-complete modal chain, so a kill there is all
    // it takes to arrive holding one (F13).
    if (!await finalizePendingSession(db, session.id, { status: 'skipped' })) {
      showToast('That session already finished — nothing to skip.')
      clearSession()
      navigate('/today')
      return
    }
    await finishSession()
  }

  const handleExit = () => runFinishing(async () => {
    if (!await confirm('Discard this attempt?', { destructive: true, confirmLabel: 'EXIT' })) return
    await discardPendingAttempt(workout.activeSession)
  })

  const handleSkip = () => runFinishing(async () => {
    if (!await confirm('Skip this lift?', { destructive: true, confirmLabel: 'SKIP' })) return
    const session = workout.activeSession
    if (!session?.id) return
    await skipPendingAttempt(session)
  })

  const handleCycleCompleteDismiss = () => {
    setCycleCompleteData(null)
    clearSession()
    navigate('/today')
  }

  const handleDoubleIncrement = async (liftId: number, progressionIncrement: number) => {
    setCycleCompleteData(await applyCycleDoubling(db, cycleCompleteData(), liftId, progressionIncrement))
  }

  const warmupSets = () => allSets().filter(s => s.type === 'warmup') as WarmupSet[]
  const mainSets = () => allSets().filter(s => s.type === 'main') as MainSet[]
  const jokerSetsRendered = () => allSets().filter(s => s.type === 'joker') as JokerSet[]
  const fslSets = () => allSets().filter(s => isSupplementalType(s.type)) as FslSet[]
  // Each cross block rendered as its own section with its own cursor, keyed by
  // its (unique) movement liftId. Independent of the linear currentSetIndex —
  // a block's next set is just how many of its sets are already logged.
  const crossSections = () => crossBlocks().map(block => {
    const sets = crossSets().filter(s => s.liftId === block.movementLiftId)
    const logged = workout.loggedCrossSets.filter(s => s.liftId === block.movementLiftId)
    return { block, sets, logged, cursor: logged.length }
  })
  const warmupCount = () => warmupSets().length
  const mainCount = () => mainSets().length
  const jokerCount = () => jokerSetsRendered().length
  const setOffset = (section: 'main' | 'joker' | 'fsl') => {
    if (section === 'main') return warmupCount()
    if (section === 'joker') return warmupCount() + mainCount()
    return warmupCount() + mainCount() + jokerCount()
  }

  /**
   * Slots in a range that are settled: logged, or deliberately skipped.
   *
   * The counts used to be the cursor's distance into a section, which meant
   * skipping a warmup counted it as done. Performed and skipped are both
   * "nothing still owed here" for the purpose of folding a section and of B1's
   * prompt, but only one of them is a set the user did — so `done` counts the
   * logged ones and `total` drops the skipped.
   */
  const settledIn = (offset: number, count: number) => {
    let settled = 0
    for (let i = offset; i < offset + count; i++) {
      const planned = allSets()[i]
      if (planned && isSettled(planned, i)) settled++
    }
    return settled
  }

  const skippedIn = (offset: number, count: number) =>
    workout.skippedSets.filter(i => i >= offset && i < offset + count).length

  const loggedIn = (offset: number, count: number) => settledIn(offset, count) - skippedIn(offset, count)

  /**
   * Take the warmups still to do as not done, and move to the main work. Warmups
   * only, deliberately: this is not a general reordering of the cursor, it is the
   * one block people routinely do their own way.
   */
  const skipRemainingWarmups = () => {
    // The warmups open the plan, so a warmup's place among them is its place in it.
    skipSets(warmupSets().flatMap((set, i) => isSettled(set, i) ? [] : [i]))
    goToNextSet()
  }

  // A linear section is finished when every slot in it has been settled —
  // logged or deliberately skipped. It used to ask only whether the cursor had
  // moved past, which folded a section on the strength of the cursor alone.
  // Only a finished section may collapse — the active row is then guaranteed to
  // be somewhere else on the page, so folding one can never hide the row the
  // scroll-to-active effect is tracking.
  const sectionComplete = (count: number, offset: number) =>
    count > 0 && workout.currentSetIndex >= offset + count
      && settledIn(offset, count) === count

  const showJokerButton = () => workout.activeSession ? shouldShowJokerButton({
    week: workout.activeSession.week,
    loggedSets: workout.loggedSets,
    mainCount: mainCount(),
    jokerCount: jokerCount(),
  }) : false

  const nextJokerWeight = () =>
    nextJoker(workout.activeSession?.week ?? 1, workout.loggedSets, mainSets().find(s => s.isAmrap)?.weight ?? 0).weight
  const liftName = () => lift()?.name ?? '...'

  // getSupplementalLabel/getCrossLabel join name and meta with a double space
  // (calc.test.ts pins that format). Split there so the history underline can
  // mark the name only — the accessory idiom — with sets×reps trailing muted.
  const splitLabel = (label: string): [string, string | undefined] => {
    const i = label.indexOf('  ')
    return i < 0 ? [label, undefined] : [label.slice(0, i), label.slice(i + 2)]
  }

  // An unplanned block has no prescription to name — `getCrossLabel` would read
  // "SQUAT  0 × 0  0% TM". Say what it actually is: work that was logged and is
  // no longer on the plan (F32).
  const crossLabelFor = (block: LoadedCrossBlock): string =>
    block.unplanned
      ? `${block.movementName.toUpperCase()}  logged · no longer prescribed`
      : getCrossLabel(block, block.movementName)

  const supplementalLabel = () => {
    const sets = fslSets()
    const scheme = supplementalTemplate()
    return getSupplementalLabel(
      // With no set of the scheme in Settings, the ones that are there say what it was.
      sets.some(s => s.type === scheme) ? scheme : sets.at(-1)?.type ?? scheme,
      sets,
      effectiveSupplementalWeek(workout.activeSession?.week ?? 1, settings.deloadSupplemental) ?? 1,
    )
  }

  /** The plan, what went beyond it, and one that was added and still waits. */
  const accessoryTotal = (acc: ActiveAccessory) => Math.max(ACCESSORY_SETS, acc.loggedSets.length) + (acc.adding ? 1 : 0)

  // Every block of work in the session, linear and independent alike, in the
  // order it appears on the page. Feeds the session bar: what's logged, what's
  // still owed, and where to scroll to get there. An assistance slot nobody
  // filled reports total 0 — optional, not outstanding.
  //
  // allSets() is empty until loadData()'s async chain resolves. Every real
  // session has warmup+main sets, so an empty allSets() unambiguously means
  // "not loaded yet" — report no segments rather than let an already-logged
  // accessory (restored before the own-lift plan arrives) read as the whole
  // session, which briefly flipped the bar to ALL WORK LOGGED on mount.
  const segments = (): SessionSegment[] => {
    if (allSets().length === 0) return []
    const out: SessionSegment[] = []
    const linear = (id: string, label: string, count: number, offset: number) => {
      if (count === 0) return
      // A skipped set leaves the block, rather than counting as done: it was
      // never performed, and B1's prompt must not list it as outstanding either.
      const skipped = skippedIn(offset, count)
      if (count - skipped === 0) return
      out.push({
        id,
        label,
        done: loggedIn(offset, count),
        total: count - skipped,
      })
    }
    linear('warmup', 'WARMUP', warmupCount(), 0)
    linear('main', 'MAIN', mainCount(), setOffset('main'))
    linear('joker', 'JOKER', jokerCount(), setOffset('joker'))
    const suppLabel = supplementalLabel()
    if (suppLabel !== null) {
      linear('supplemental', splitLabel(suppLabel)[0], fslSets().length, setOffset('fsl'))
    }
    for (const s of crossSections()) {
      out.push({
        id: `cross-${s.block.movementLiftId}`,
        label: s.block.movementName.toUpperCase(),
        done: Math.min(s.cursor, s.sets.length),
        total: s.sets.length,
      })
    }
    for (const section of ASSISTANCE_SECTIONS) {
      const acc = workout.activeAccessories.find(a => a.slot === section)
      out.push({
        id: `assist-${section}`,
        label: SECTION_LABEL[section],
        done: acc ? acc.loggedSets.length : 0,
        total: acc ? accessoryTotal(acc) : 0,
      })
    }
    for (const acc of extraAccessories()) {
      out.push({
        id: `assist-extra-${acc.exerciseId}`,
        label: acc.exerciseName.toUpperCase(),
        done: acc.loggedSets.length,
        total: accessoryTotal(acc),
      })
    }
    return out
  }

  /** The first block still owed. */
  const nextBlock = () => segments().find(isOutstanding)

  // The linear cursor guides the page until it runs off the end — after which
  // roughly half the session's sets can still be unlogged, in blocks that don't
  // report a position. Hand off once, to the first block still owed.
  createEffect(
    () => allSets().length > 0 && workout.currentSetIndex >= allSets().length,
    ended => {
      if (!ended) return
      const next = untrack(nextBlock)
      if (next) scrollToSection(next.id)
    },
    { defer: true },
  )

  return (
    <Show
      when={workout.activeSession}
      fallback={
        <div class="p-6 font-mono text-muted">
          <p class="mb-4">No active session.</p>
          {/* Was a bare span styled like a link. The accent colour means
              "tappable" everywhere else in the app; make it true here. */}
          <Button
            onClick={() => navigate('/today')}
            class="action px-5 py-3 text-xs tracking-widest"
          >
            GO TO TODAY
          </Button>
        </div>
      }
    >
      {/* px/pt, never the `p-8` shorthand: `md:p-8` is emitted after `pb-*`
          in the stylesheet and at equal specificity, so the shorthand quietly
          reset padding-bottom from 12rem to 2rem at >=48rem. SessionBar is
          `fixed` at `bottom-[var(--nav-h)]`, so the last ~100px of the page
          went under it on desktop and "session options" — the only route to
          SKIP LIFT and EXIT WITHOUT SAVING — could not be tapped at all.
          The bar is taller during a rest, and taller again with large text, so
          the padding follows it past 12rem. */}
      <div class="p-4 md:px-8 md:pt-8 font-mono pb-[max(12rem,calc(var(--bar-h,0px)+1.5rem))] max-w-3xl mx-auto">
        <h2 class="mb-6"><Button
          onClick={() => setLiftHistoryId(workout.activeSession!.liftId)}
          class="w-full text-left pointer-coarse:min-h-11"
          aria-label={`View history for ${liftName()}`}
        >
          <Rule
            level={0}
            label={liftName()}
            labelSuffix={`. WEEK ${workout.activeSession!.week}${workout.activeSession!.week === 4 ? ' . DELOAD' : ''}`}
            class={workout.activeSession!.week === 4 ? 'text-info hover:text-info/70' : 'text-muted hover:text-text-dim'}
            labelClass={`${workout.activeSession!.week === 4 ? 'text-info' : 'text-text'} underline underline-offset-2 decoration-faint hover:decoration-accent`}
          />
        </Button></h2>

        {/* Logged sets are in the database; the cursor, the accessory work
            and the session notes are not — they live in the workout store
            until COMPLETE. If that store has stopped persisting, say so, since
            the cost lands on a reload the user has no reason to expect (F12). */}
        <Show when={persistenceError()}>
          <div role="alert" class="border border-warn px-3 py-2 mb-4">
            <div class="text-warn text-xs uppercase tracking-widest mb-1">Recovery is off</div>
            <div class="text-text-dim text-sm break-words">
              This device stopped saving your in-progress session ({persistenceError()}).
              Logged sets are safe; assistance work and notes would be lost if the app closes.
              Finishing the session now writes everything.
            </div>
          </div>
        </Show>

        <SaveFailureBanner sessionId={workout.activeSession!.id} />

        {/* Only for a movement that actually uses bands — about two, by the
            calibration table's own account. Gated on the entity's saved profile
            and never on its name; setup lives in Settings, which is the opt-in
            route and keeps this reachable when the profile is off. It also sits
            BELOW the save-failure banner now: a control nobody on this screen
            wants was pushing a write error down the page. */}
        <Show when={bandProfileFor(lift())}>
          <BandSettings entity={lift()!} kind="lift" onSaved={bandProfile => setLift(l => ({ ...l!, bandProfile }))} />
        </Show>

        <div class="md:grid md:grid-cols-3 md:gap-8 md:items-start mb-6">
          <CollapsibleSection
            label="WARM UP"
            complete={sectionComplete(warmupCount(), 0)}
            summary={`${warmupCount()} sets`}
            class="mb-6 md:mb-0"
            anchor="warmup"
          >
            <SetSection
              sets={warmupSets}
              offset={() => 0}
              loading={ownLoading()}
              bandProfile={bandProfileFor(lift())}
              forceAmrapFalse
              onLog={handleLog}
              onEdit={handleEdit}
              onDelete={handleDeleteSet}
              onActiveRef={el => setActiveRowEl(el)}
            />
            {/* Someone who warmed up their own way could not reach the main
                sets without logging warmups they did not do. Skipping records
                that they were skipped rather than faking the records — each row
                keeps an UNDO SKIP. Offered only while the cursor is still in the
                block and something is left to skip. */}
            <Show when={workout.currentSetIndex < warmupCount() && settledIn(0, warmupCount()) < warmupCount()}>
              <Button
                onClick={skipRemainingWarmups}
                class="mt-2 text-muted text-xs font-mono tracking-widest hover:text-accent"
              >
                SKIP REMAINING WARMUPS
              </Button>
            </Show>
          </CollapsibleSection>

          <div class="mb-6 md:mb-0">
            <CollapsibleSection
              label="MAIN"
              complete={sectionComplete(mainCount(), setOffset('main'))}
              summary={`${mainCount()} sets`}
              anchor="main"
            >
              <SetSection
                sets={mainSets}
                offset={() => setOffset('main')}
                loading={ownLoading()}
              bandProfile={bandProfileFor(lift())}
                amrapTargets={amrapTargets}
                onWeightChange={handleAmrapWeightChange}
                onLog={handleLog}
                onEdit={handleEdit}
                onDelete={handleDeleteSet}
                onActiveRef={el => setActiveRowEl(el)}
              />
            </CollapsibleSection>
            <Show when={jokerSetsRendered().length > 0}>
              <CollapsibleSection
                label="JOKER SETS"
                complete={sectionComplete(jokerCount(), setOffset('joker'))}
                summary={`${jokerCount()} sets`}
                class="mt-4"
                anchor="joker"
              >
                <SetSection
                  sets={jokerSetsRendered}
                  offset={() => setOffset('joker')}
                  loading={ownLoading()}
              bandProfile={bandProfileFor(lift())}
                  onLog={handleLog}
                  onEdit={handleEdit}
                  onDelete={handleDeleteSet}
                  onRemove={handleRemoveSet}
                  onActiveRef={el => setActiveRowEl(el)}
                />
              </CollapsibleSection>
            </Show>
            <Show when={showJokerButton()}>
              <Button
                onClick={() => addSet('joker')}
                class="w-full border border-warn text-warn py-3 font-mono text-xs tracking-widest hover:bg-warn/10 mt-4"
              >
                + JOKER SET  {nextJokerWeight()}lb
              </Button>
            </Show>
          </div>

          <Show when={supplementalLabel() !== null}>
            <div class="mb-6 md:mb-0">
              {/* The rows fold, "+ ADD SET" stays: adding another supplemental
                  set is the one thing still worth doing to a finished block. */}
              <CollapsibleSection
                label={splitLabel(supplementalLabel()!)[0]}
                labelMeta={splitLabel(supplementalLabel()!)[1]}
                complete={sectionComplete(fslSets().length, setOffset('fsl'))}
                summary={`${fslSets().length} sets`}
                anchor="supplemental"
              >
                <SetSection
                  sets={fslSets}
                  offset={() => setOffset('fsl')}
                  loading={ownLoading()}
              bandProfile={bandProfileFor(lift())}
                  forceAmrapFalse
                  onLog={handleLog}
                  onEdit={handleEdit}
                  onDelete={handleDeleteSet}
                  onRemove={handleRemoveSet}
                  onActiveRef={el => setActiveRowEl(el)}
                />
              </CollapsibleSection>
              <Show when={workout.loggedSets.filter(s => isSupplementalType(s.type)).length >= fslSets().length}>
                <Button
                  onClick={() => addSet('supplemental')}
                  class="w-full border border-border text-muted py-2 font-mono text-xs tracking-widest hover:border-accent hover:text-accent mt-2"
                >
                  + ADD SET
                </Button>
              </Show>
            </div>
          </Show>
        </div>

        <Show when={crossSections().length > 0}>
          <div class="mb-6">
            <Rule label="CROSS-LIFT SUPPLEMENTAL" class="text-muted mb-4" />
            <div class="md:grid md:grid-cols-3 md:gap-8 md:items-start">
              {/* Not keyed: crossSections() rebuilds its wrapper
                  objects on every evaluation and <For> keys by reference, so
                  each re-derive remounted every block and destroyed SetRow's
                  uncommitted weight and reps. Logging a set in one block wiped
                  a weight dialled into another — exactly what the independent
                  cursors exist to allow. COMMON_MISTAKES #6. The order of
                  cross blocks is fixed by `order`, which is what makes a
                  positional list the right shape here. */}
              <For keyed={false} each={crossSections()}>
                {section => (
                  <CrossBlockLog
                    anchor={`cross-${section().block.movementLiftId}`}
                    label={splitLabel(crossLabelFor(section().block))[0]}
                    labelMeta={splitLabel(crossLabelFor(section().block))[1]}
                    loading={section().block.movementLoading}
                    bandProfile={bandProfileFor(section().block.movement)}
                    movement={section().block.movement}
                    onBandProfileSaved={bandProfile => setCrossBlocks(blocks => blocks.map(b => b.movementLiftId === section().block.movementLiftId
                      ? { ...b, movement: { ...b.movement, bandProfile } } : b))}
                    sets={section().sets}
                    cursor={section().cursor}
                    logged={section().logged}
                    onLog={(li, reps, weight, bandLoad) => void handleLogCross(section(), li, reps, weight, bandLoad)}
                    onEdit={(li, reps, weight, bandLoad) => void handleEditCross(section(), li, reps, weight, bandLoad)}
                    onDelete={() => void handleDeleteCross(section())}
                    onLabelClick={() => setLiftHistoryId(section().block.movementLiftId)}
                  />
                )}
              </For>
            </div>
          </div>
        </Show>

        <div class="mb-6">
          <Rule label="ASSISTANCE" class="text-muted mb-2" />
          <For each={ASSISTANCE_SECTIONS}>
            {section => {
              const acc = () => workout.activeAccessories.find(a => a.slot === section)
              return (
                <div class="mb-3" data-section={`assist-${section}`}>
                  <SectionLabel class="mb-1">{SECTION_LABEL[section]}</SectionLabel>
                  <Show
                    when={acc()}
                    fallback={
                      <Button
                        onClick={() => setPickerSlot(section)}
                        class="w-full border border-border py-2 text-muted text-xs tracking-widest hover:border-accent hover:text-accent"
                      >
                        + CHOOSE {SECTION_LABEL[section]}
                      </Button>
                    }
                  >
                    {/* By exercise: another one in the slot gets a card of its own, not this one's numbers.
                        The swap button stays, because the focus comes back to it. */}
                    <Show when={acc()?.exerciseId} keyed>
                      <AccessoryLog accessory={acc()!} exercise={exercises().find(e => e.id === acc()!.exerciseId)} onExerciseClick={id => setHistoryExerciseId(id)}
                        onBandProfileSaved={bandProfile => setExercises(list => list.map(e =>
                          e.id === acc()!.exerciseId ? { ...e, bandProfile } : e))} />
                    </Show>
                    <Button
                      onClick={() => setPickerSlot(section)}
                      class="text-faint text-xs font-mono hover:text-accent tracking-widest pl-2"
                    >
                      swap
                    </Button>
                  </Show>
                </div>
              )
            }}
          </For>

          <Show when={extraAccessories().length > 0}>
            <div class="mb-2">
              <SectionLabel tone="text-faint" class="mb-1">EXTRA</SectionLabel>
              <For each={extraAccessories()}>
                {acc => (
                  <div data-section={`assist-extra-${acc.exerciseId}`}>
                    <AccessoryLog accessory={acc} exercise={exercises().find(e => e.id === acc.exerciseId)} onExerciseClick={id => setHistoryExerciseId(id)}
                      onBandProfileSaved={bandProfile => setExercises(list => list.map(e =>
                        e.id === acc.exerciseId ? { ...e, bandProfile } : e))} />
                  </div>
                )}
              </For>
            </div>
          </Show>
          <Button
            onClick={() => setPickerSlot('extra')}
            class="w-full border border-border py-2 text-muted text-xs tracking-widest hover:border-accent hover:text-accent"
          >
            + ADD EXTRA ASSISTANCE
          </Button>
        </div>

        <div class="mb-6">
          <Rule label="NOTES" class="text-muted mb-2" />
          <NotesField
            value={workout.notes}
            onInput={setNotes}
            rows={3}
            placeholder="session notes..."
          />
        </div>

        {/* The two ways to end a session without keeping it, one deliberate tap
            back from the one way to keep it. */}
        <div class="mt-3">
          <Fold
            open={showOptions()}
            onOpenChange={setShowOptions}
            unmount
            triggerClass="flex items-center gap-2 min-h-8 pointer-coarse:min-h-11 text-faint hover:text-text-dim font-mono text-xs tracking-widest"
            trigger="session options"
          >
            <div class="flex gap-3 mt-3">
              <Button
                onClick={() => void handleSkip()}
                disabled={finishing()}
                class="flex-1 border border-danger text-danger py-3 font-mono text-xs tracking-widest disabled:opacity-40"
              >
                SKIP LIFT
              </Button>
              <Button
                onClick={() => void handleExit()}
                disabled={finishing()}
                class="flex-1 border border-border text-muted py-3 font-mono text-xs tracking-widest hover:border-danger hover:text-danger disabled:opacity-40"
              >
                EXIT WITHOUT SAVING
              </Button>
            </div>
          </Fold>
        </div>

        <Show when={pickerSlot() !== null && lift()}>
          <AccessoryPicker
            slot={pickerSlot()!}
            liftId={lift()!.id!}
            onClose={() => setPickerSlot(null)}
          />
        </Show>

        <CycleCompleteModal
          data={cycleCompleteData()}
          onDismiss={handleCycleCompleteDismiss}
          onDeloadComplete={handleCycleCompleteDismiss}
          onDoubleIncrement={handleDoubleIncrement}
        />

        <Show when={tmRecommendation()}>
          {rec => (
            <TmRecommendationModal
              liftName={rec().liftName}
              currentTm={rec().currentTm}
              suggestedTm={rec().suggestedTm}
              onAccept={handleTmRecommendationAccept}
              onDismiss={handleTmRecommendationDismiss}
            />
          )}
        </Show>

        <Show when={accessoryTms().length > 0}>
          <AccessoryTmModal
            recommendations={accessoryTms()}
            onAccept={recs => void handleAccessoryTmAccept(recs)}
            onDismiss={() => void handleAccessoryTmDismiss()}
          />
        </Show>

        {/* One fixed strip, two rows. The countdown stacks ABOVE the session
            strip rather than replacing it: it used to take FINISH and section
            navigation with it for the length of every rest, so the way back to
            either was to work out that SKIP REST was the way back. */}
        <BottomBar>
          <RestTimer />
          <SessionBar
            segments={segments()}
            disabled={finishing()}
            onComplete={() => void handleComplete()}
          />
        </BottomBar>

        <Show when={liftHistoryId() != null}>
          <LiftHistoryModal
            liftName={liftHistoryName()}
            liftId={liftHistoryId()!}
            onClose={() => setLiftHistoryId(null)}
          />
        </Show>

        <Show when={historyExercise()}>
          {ex => (
            <ExerciseHistoryModal
              exerciseName={ex().name}
              exerciseId={ex().id}
              onClose={() => setHistoryExerciseId(null)}
            />
          )}
        </Show>
      </div>
    </Show>
  )
}
