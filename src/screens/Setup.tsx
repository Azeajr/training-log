import { createEffect, createSignal, For, Show, onSettled } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import { db } from '../db/index'
import type { Lift } from '../types/domain'
import { BAR_WEIGHT } from '../lib/calc'
import { updateLift, deleteLift, moveLift } from '../lib/lift'
import { importJson } from '../lib/export-import'
import { noteTrainingMaxAdded } from '../lib/training-max'
import { loadSettings } from '../store/settings-store'
import Rule from '../components/layout/Rule'
import SectionLabel from '../components/layout/SectionLabel'
import Stepper from '../components/forms/Stepper'
import LiftSetupModal, { type DraftLiftFields } from '../components/modals/LiftSetupModal'
import Button from '../components/ui/Button'
import ImportButton from '../components/ui/ImportButton'
import MoveButtons from '../components/ui/MoveButtons'
import { AddLiftForm, EditLiftForm, NEW_LIFT } from '../components/forms/LiftForms'

export default function Setup() {
  const navigate = useNavigate()
  const [step, setStep] = createSignal<1 | 2>(1)
  let heading: HTMLElement | undefined
  // The button that changed the step is gone, and its focus with it.
  createEffect(step, () => { heading?.focus() }, { defer: true })
  const [tmValues, setTmValues] = createSignal<Record<number, number>>({})
  const [saving, setSaving] = createSignal(false)
  const [importError, setImportError] = createSignal<string | null>(null)

  // Lifts enriched with cross-lift block counts so step 1 can show at a glance
  // what's already been configured on each lift.
  const [lifts, setLifts] = createSignal<(Lift & { crossCount: number })[]>()
  const [liftsLoading, setLiftsLoading] = createSignal(true)
  const refetch = async () => {
    setLiftsLoading(true)
    const [ls, blocks] = await Promise.all([
      db.lifts.orderBy('order').toArray(),
      db.liftSupplementals.toArray(),
    ])
    setLifts(ls.map(l => ({
      ...l,
      crossCount: blocks.filter(b => b.liftId === l.id).length,
    })))
    // A lift keeps the value already entered for it; a new one opens on its
    // base weight, and a removed one drops out.
    setTmValues(prev => Object.fromEntries(ls.map(l => [l.id!, prev[l.id!] ?? l.baseWeight])))
    setLiftsLoading(false)
  }
  onSettled(() => { void refetch() })

  // Onboarding import: jump straight into the OS file picker instead of routing
  // through Settings. No "overwrite all data" confirm — onboarding only holds
  // seed defaults, there is nothing of the user's to clobber.
  const handleImportFile = async (file: File) => {
    setImportError(null)
    try {
      await importJson(db, file)
      await loadSettings()
      navigate('/today', { replace: true })
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed')
    }
  }

  function setTmVal(liftId: number, v: number) {
    setTmValues(prev => ({ ...prev, [liftId]: v }))
  }

  // ── roster editing (step 1) ─────────────────────────────────────────────
  const [setupLiftId, setSetupLiftId] = createSignal<number | null>(null)
  const [draftLift, setDraftLift] = createSignal<DraftLiftFields | null>(null)
  const [showAddLift, setShowAddLift] = createSignal(false)
  const [newLift, setNewLift] = createSignal(NEW_LIFT)
  const [editingLift, setEditingLift] = createSignal<number | null>(null)


  // Don't create the lift yet — stash the form values and open setup against a
  // draft. The lift is persisted only if the user commits (DONE) in the modal;
  // cancelling drops them back here with the fields intact.
  const handleAddLift = () => {
    setDraftLift({ ...newLift(), name: newLift().name.trim() })
    setShowAddLift(false)
  }

  const handleSaveLiftEdit = async (id: number, changes: { name: string; progressionIncrement: number }) => {
    await updateLift(db, id, changes)
    setEditingLift(null)
    await refetch()
  }

  const handleRemoveLift = async (id: number) => {
    await deleteLift(db, id)
    await refetch()
  }

  const handleMoveLift = async (id: number, direction: 'up' | 'down') => {
    await moveLift(db, id, direction)
    await refetch()
  }

  async function handleStart() {
    setSaving(true)
    try {
      const ls = lifts()!
      const vals = tmValues()
      const rows = ls.map(lift => ({
        liftId: lift.id!,
        weight: vals[lift.id!] ?? lift.baseWeight,
        setAt: new Date(),
      }))
      await db.trainingMaxes.bulkAdd(rows)
      // Onboarding is what the redirect was watching for — tell it before
      // navigating, or the effect bounces straight back to /setup.
      noteTrainingMaxAdded()
      navigate('/today', { replace: true })
    } finally {
      setSaving(false)
    }
  }

  // Two steps, not three: the old step 3 restated the training maxes entered on
  // step 2, read-only, and asked for no decision. The list on step 2 is the
  // review — so it carries START TRAINING itself.
  const stepTitle = () =>
    step() === 1 ? 'STEP 1 OF 2 — MAIN LIFTS' : 'STEP 2 OF 2 — TRAINING MAXES'

  return (
    <div class="max-w-md mx-auto px-4 py-8">
      <div class="mb-8">
        <SectionLabel level={0} class="mb-1">TRAINING LOG</SectionLabel>
        <h1 ref={el => { heading = el }} tabindex={-1} class="outline-none text-text text-xl font-mono mb-4">{stepTitle()}</h1>
        {/* Three-step onboarding is a real sequence, so the numbered rail
            encodes true progress — done / current / upcoming. Decorative
            reinforcement of the STEP N title, hidden from SR to avoid echo. */}
        <div class="flex items-center gap-2" aria-hidden="true">
          <For each={[1, 2] as const}>
            {n => (
              <>
                <Show when={n > 1}>
                  <span class={`h-px flex-1 ${step() >= n ? 'bg-accent/60' : 'bg-border-dim'}`} />
                </Show>
                <span
                  class={`w-7 h-7 flex items-center justify-center border font-mono text-xs ${
                    step() === n
                      ? 'border-accent text-accent'
                      : step() > n
                        ? 'border-accent/60 text-accent/70'
                        : 'border-border-dim text-faint'
                  }`}
                >
                  {n}
                </span>
              </>
            )}
          </For>
        </div>
      </div>

      {/* ── Step 1: roster ─────────────────────────────────────────────── */}
      <Show when={step() === 1}>
        {/* No mention of equipment or cross-lift work here: the defaults — the
            classic four, a standard bar, no cross blocks — are right for almost
            every new lifter, and the modal behind `advanced` is program design
            for someone who hasn't trained a single session yet. */}
        <p class="text-muted text-xs mb-6">
          Set up your main lifts. The classic 5/3/1 four are ready to go — rename, reorder,
          remove, or add your own.
        </p>

        <Rule label="MAIN LIFTS" class="text-muted mb-3" />

        <Show when={liftsLoading()}>
          <p class="text-muted text-sm">Loading…</p>
        </Show>

        <For each={lifts()}>
          {(l, i) => (
            <div class="py-1 border-b border-border-dim">
              <Show when={editingLift() === l.id} fallback={
                <div class="flex flex-wrap items-center gap-x-2">
                  <MoveButtons name={l.name} index={i()} count={lifts()?.length ?? 0} onMove={delta => handleMoveLift(l.id!, delta === -1 ? 'up' : 'down')} />
                  <span class="text-text uppercase tracking-widest text-sm flex-1">{l.name}</span>
                  <Show when={l.crossCount > 0}>
                    <span class="text-faint text-[0.625rem] tracking-normal">
                      {l.crossCount} cross
                    </span>
                  </Show>
                  <span class="text-faint text-xs">+{l.progressionIncrement}</span>
                  <div class="w-full sm:w-auto flex flex-wrap justify-end gap-x-4"><Button
                    aria-label={`rename ${l.name}`}
                    onClick={() => { setEditingLift(l.id!) }}
                    class="text-muted text-xs hover:text-accent"
                  >rename</Button>
                  <Button aria-label={`advanced ${l.name}`} onClick={() => setSetupLiftId(l.id!)} class="text-faint text-xs hover:text-accent">advanced</Button>
                  <Show when={(lifts()?.length ?? 0) > 1}>
                    <Button aria-label={`remove ${l.name}`} onClick={() => void handleRemoveLift(l.id!)} class="text-muted text-xs hover:text-danger">remove</Button>
                  </Show></div>
                </div>
              }>
                <EditLiftForm
                  lift={l}
                  onSave={changes => handleSaveLiftEdit(l.id!, changes)}
                  onCancel={() => setEditingLift(null)}
                />
              </Show>
            </div>
          )}
        </For>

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

        <div class="mt-8 flex flex-col gap-3">
          <Button
            onClick={() => setStep(2)}
            disabled={liftsLoading() || (lifts()?.length ?? 0) === 0}
            class="border border-accent text-accent px-4 py-2 text-sm uppercase tracking-widest disabled:opacity-40"
          >
            NEXT
          </Button>
          <ImportButton
            onFile={file => void handleImportFile(file)}
            error={importError()}
            class="w-full text-muted text-xs uppercase tracking-widest py-2 hover:text-text"
          >
            IMPORT INSTEAD
          </ImportButton>
        </div>
      </Show>

      {/* ── Step 2: training maxes ─────────────────────────────────────── */}
      <Show when={step() === 2}>
        <p class="text-muted text-xs mb-6">
          Enter your estimated 1-rep max for each lift. The program calculates working weights from
          these, and you can change everything any time in Settings.
        </p>

        <Rule label="LIFTS" class="text-muted mb-3" />

        <For each={lifts()}>
          {(lift) => (
            <div class="flex items-center gap-3 py-2 border-b border-border-dim">
              <span class="text-text w-24 text-sm uppercase tracking-widest">{lift.name}</span>
              <Stepper
                value={tmValues()[lift.id!] ?? lift.baseWeight}
                onChange={v => setTmVal(lift.id!, v)}
                step={5}
                min={BAR_WEIGHT}
                max={1000}
                fieldLabel={`${lift.name} training max`}
                label={`tm-${lift.name.toLowerCase().replace(/\s+/g, '-')}`}
              />
              <span class="text-muted text-xs">lb</span>
            </div>
          )}
        </For>

        <div class="mt-8 flex flex-col gap-3">
          <Button
            onClick={handleStart}
            disabled={saving()}
            class="border border-accent text-accent px-4 py-2 text-sm uppercase tracking-widest disabled:opacity-40"
          >
            {saving() ? 'STARTING…' : 'START TRAINING'}
          </Button>
          <Button
            onClick={() => setStep(1)}
            class="text-muted text-xs uppercase tracking-widest py-2"
          >
            BACK
          </Button>
        </div>
      </Show>

      <Show when={setupLiftId() !== null || draftLift() !== null}>
        <LiftSetupModal
          liftId={setupLiftId() ?? undefined}
          draftLift={draftLift() ?? undefined}
          onCommit={() => { setSetupLiftId(null); setDraftLift(null); setNewLift(NEW_LIFT); void refetch() }}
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
