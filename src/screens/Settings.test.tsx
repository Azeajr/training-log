import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@solidjs/testing-library'
import Settings from './Settings'
import { ConfirmationContext, createConfirmation } from '../hooks/use-confirmation'
import ConfirmationDialog from '../components/modals/ConfirmationDialog'
import { db } from '../db/index'
import { DEFAULT_PLATES, loadSettings } from '../store/settings-store'
import { showToast, toast } from '../store/toast-store'
import { commitPtRun, getPtRoutine, savePtRoutine } from '../lib/pt'
import { deloadTms } from '../lib/cycle'
import { getCurrentTm, setTm } from '../lib/training-max'
import { clearAllPtRuns, ptSessionRoutineIds, startPtRun } from '../store/pt-store'
import { gaps, recordSaveFailure } from '../store/save-failure-store'

function renderSettings() {
  const api = createConfirmation()
  return render(() => (
    <ConfirmationContext value={api}>
      <Settings />
      <ConfirmationDialog />
    </ConfirmationContext>
  ))
}

const drain = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)) }

async function seedLifts() {
  return Promise.all([
    db.lifts.add({ name: 'Squat',    order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'lower' }),
    db.lifts.add({ name: 'Bench',    order: 1, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' }),
    db.lifts.add({ name: 'Deadlift', order: 2, progressionIncrement: 5, baseWeight: 45, liftType: 'lower' }),
    db.lifts.add({ name: 'OHP',      order: 3, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' }),
  ])
}

describe('Settings — CLEANUP ORPHANS', () => {
  beforeEach(async () => {
    await Promise.all([
      db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(),
      db.accessorySets.clear(),
      db.sessions.clear(),
      db.lifts.clear(),
      db.cycles.clear(),
    ])
  })

  afterEach(drain)

  it('cancel does not modify DB', async () => {
    await db.accessoryTrainingMaxes.add({ exerciseId: 9999, weight: 50, incrementLb: 5, setAt: new Date() })

    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CANCEL'))

    expect(await db.accessoryTrainingMaxes.count()).toBe(1)
  })

  it('archives an exercise with no set history', async () => {
    const orphanId = await db.exercises.add({ name: 'Forgotten', type: 'reps' })
    const activeId = await db.exercises.add({ name: 'Active', type: 'reps' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const liftId = await db.lifts.add({ name: 'Bench', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: activeId, setNumber: 1, weight: 50, reps: 10, duration: null, distance: null })

    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CLEANUP'))

    await waitFor(async () => {
      const orphan = await db.exercises.get(orphanId)
      expect(orphan?.archived).toBe(true)
    })
    const active = await db.exercises.get(activeId)
    expect(active?.archived).toBeFalsy()
  })

  it('removes orphan accessoryTrainingMax rows during cleanup', async () => {
    await db.accessoryTrainingMaxes.add({ exerciseId: 9999, weight: 50, incrementLb: 5, setAt: new Date() })

    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CLEANUP'))

    await waitFor(async () => {
      const atms = await db.accessoryTrainingMaxes.toArray()
      expect(atms).toHaveLength(0)
    })
  })

  it('shows "No orphan data found" toast when DB is already clean', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CLEANUP'))
    await waitFor(() => {
      expect(toast()).toBe('No orphan data found')
    })
  })

  it('does not archive exercise that has set history', async () => {
    const exId = await db.exercises.add({ name: 'Curl', type: 'reps' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const liftId = await db.lifts.add({ name: 'Bench', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: exId, setNumber: 1, weight: 50, reps: 10, duration: null, distance: null })

    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CLEANUP'))

    await waitFor(async () => {
      const ex = await db.exercises.get(exId)
      expect(ex?.archived).toBeFalsy()
    })
  })
})

describe('Settings — skip to week', () => {
  beforeEach(async () => {
    await Promise.all([
      db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(),
      db.accessorySets.clear(),
      db.sessions.clear(),
      db.lifts.clear(),
      db.cycles.clear(),
    ])
  })

  afterEach(drain)

  it('hides CYCLE section when no cycle exists', async () => {
    renderSettings()
    await drain()
    expect(screen.queryByRole('button', { name: /SKIP TO WEEK 2/ })).not.toBeInTheDocument()
  })

  // One row of identical squares used to reopen on a left tap and skip on a
  // right one. Now each direction is its own labelled action, and the current
  // week is a readout rather than a disabled button.
  it('states the current week and offers only forward skips from it', async () => {
    await seedLifts()
    await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })

    renderSettings()

    await screen.findByText(/Week 1 of/)
    expect(screen.getByRole('button', { name: /SKIP TO WEEK 2/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /REOPEN/ })).not.toBeInTheDocument()
  })

  it('cancel does not create sessions', async () => {
    await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 2/ }))
    fireEvent.click(await screen.findByText('CANCEL'))

    const sessions = await db.sessions.where('cycleId').equals(cycleId).toArray()
    expect(sessions).toHaveLength(0)
  })

  it('skip to week 2 creates 4 skipped sessions for week 1', async () => {
    await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 2/ }))
    fireEvent.click(await screen.findByText('SKIP'))

    await waitFor(async () => {
      const sessions = await db.sessions.where('cycleId').equals(cycleId).toArray()
      expect(sessions).toHaveLength(4)
      expect(sessions.every(s => s.status === 'skipped' && s.week === 1)).toBe(true)
    })
  })

  it('skip advances the current week', async () => {
    await seedLifts()
    await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 2/ }))
    fireEvent.click(await screen.findByText('SKIP'))

    await waitFor(() => expect(screen.getByText(/Week 2 of/)).toBeInTheDocument())
  })

  // Regression: a lift can own >1 row in a week (a completed set plus a stray
  // pending one left over from doing the first day). Skip must clear *every*
  // pending row, else weekComplete stays false and the cycle never advances —
  // the user-reported "jumping to a new week does not work" bug.
  it('skip clears a leftover pending row so the week still advances', async () => {
    const [liftId] = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'pending' })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 2/ }))
    fireEvent.click(await screen.findByText('SKIP'))

    await waitFor(() => expect(screen.getByText(/Week 2 of/)).toBeInTheDocument())
    const week1 = (await db.sessions.where('cycleId').equals(cycleId).toArray()).filter(s => s.week === 1)
    expect(week1.some(s => s.status === 'pending')).toBe(false)
  })

  it('skip persists closedThroughWeek so the stored mark matches the UI', async () => {
    await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 3/ }))
    fireEvent.click(await screen.findByText('SKIP'))

    await waitFor(async () => {
      const cycle = await db.cycles.get(cycleId)
      expect(cycle?.closedThroughWeek).toBe(2)
    })
  })

  it('skip marks existing pending session as skipped', async () => {
    const [liftId] = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'pending' })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 2/ }))
    fireEvent.click(await screen.findByText('SKIP'))

    await waitFor(async () => {
      const s = await db.sessions.get(sessionId)
      expect(s?.status).toBe('skipped')
    })
  })

  it('skip does not alter already-completed session', async () => {
    const [liftId] = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 2/ }))
    fireEvent.click(await screen.findByText('SKIP'))

    await waitFor(async () => {
      const sessions = await db.sessions.where('cycleId').equals(cycleId).toArray()
      expect(sessions.length).toBeGreaterThan(0)
    })
    const completed = await db.sessions.get(sessionId)
    expect(completed?.status).toBe('completed')
  })

  it('skip multiple weeks creates sessions for each skipped week', async () => {
    await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })

    renderSettings()
    fireEvent.click(await screen.findByRole('button', { name: /SKIP TO WEEK 3/ }))
    fireEvent.click(await screen.findByText('SKIP'))

    await waitFor(async () => {
      const sessions = await db.sessions.where('cycleId').equals(cycleId).toArray()
      const week1 = sessions.filter(s => s.week === 1)
      const week2 = sessions.filter(s => s.week === 2)
      expect(week1).toHaveLength(4)
      expect(week2).toHaveLength(4)
      expect(sessions.every(s => s.status === 'skipped')).toBe(true)
    })
  })
})

// ─── Settings — deload ────────────────────────────────────────────────────────

describe('Settings — deload', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
  })

  afterEach(drain)

  it('DELOAD ALL confirmed drops all TMs by 10% (new TM records added)', async () => {
    const liftId1 = await db.lifts.add({ name: 'OHP',   order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    const liftId2 = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId: liftId1, weight: 200, setAt: new Date('2026-01-01') })
    await db.trainingMaxes.add({ liftId: liftId2, weight: 300, setAt: new Date('2026-01-01') })

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'DELOAD ALL' }))
    await waitFor(() => expect(screen.getByText('CONFIRM DELOAD −10%')).toBeEnabled())
    fireEvent.click(screen.getByText('CONFIRM DELOAD −10%'))

    await waitFor(async () => {
      const tms = await db.trainingMaxes.orderBy('setAt').toArray()
      const ohpLatest  = tms.filter(t => t.liftId === liftId1).at(-1)
      const benchLatest = tms.filter(t => t.liftId === liftId2).at(-1)
      expect(ohpLatest?.weight).toBe(180)  // 200 × 0.9
      expect(benchLatest?.weight).toBe(270) // 300 × 0.9
    })
  })

  it('DELOAD ALL cancelled does not change TMs', async () => {
    const liftId = await db.lifts.add({ name: 'OHP', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId, weight: 200, setAt: new Date('2026-01-01') })

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'DELOAD ALL' }))
    fireEvent.click(await screen.findByText('CANCEL'))

    await waitFor(async () => {
      const tms = await db.trainingMaxes.toArray()
      expect(tms).toHaveLength(1)
      expect(tms[0].weight).toBe(200)
    })
  })

  it('cuts by the percentage on the stepper, and the confirm lists each lift before → after', async () => {
    const liftId1 = await db.lifts.add({ name: 'OHP',   order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    const liftId2 = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId: liftId1, weight: 200, setAt: new Date('2026-01-01') })
    await db.trainingMaxes.add({ liftId: liftId2, weight: 300, setAt: new Date('2026-01-01') })

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'DELOAD ALL' }))
    fireEvent.click(screen.getByRole('button', { name: 'Increase deload percent' }))

    await screen.findByText(/Cut all active lifts’ training maxes by 15%\?/)
    expect(await screen.findByText(/OHP: 200 → 170 lb/)).toBeInTheDocument()
    expect(await screen.findByText(/Bench: 300 → 255 lb/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('CONFIRM DELOAD −15%'))

    await waitFor(async () => {
      expect(await getCurrentTm(db, liftId1)).toBe(170)
      expect(await getCurrentTm(db, liftId2)).toBe(255)
    })
    await waitFor(() => expect(toast()).toBe('Cut 2 TMs −15%'))
  })

  // The once-per-cycle guard makes a second cut a no-op. Before the percentage
  // was choosable that only ever caught a double tap; now it also catches
  // "5% wasn't enough, try 10%", and the screen must not claim a cut it skipped.
  it('explains why confirmation is disabled when every lift was already cut this cycle', async () => {
    const liftId = await db.lifts.add({ name: 'OHP', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId, weight: 200, setAt: new Date('2026-01-01') })
    await db.cycles.add({ number: 1, startDate: new Date(), endDate: null, closedThroughWeek: 0 })
    await deloadTms(db, 0.05)

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'DELOAD ALL' }))

    await screen.findByText('Already cut this cycle: OHP')
    expect(screen.getByText('CONFIRM DELOAD −10%')).toBeDisabled()
    expect(await getCurrentTm(db, liftId)).toBe(190)
  })

  // 5% of a 45 lb TM rounds back to 45. Listing "OHP: 45 → 45" as a cut, and
  // writing it, spent the once-per-cycle guard on a cut that never happened.
  it('names a TM too light for the cut, and cuts only the rest', async () => {
    const ohp   = await db.lifts.add({ name: 'OHP',   order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    const bench = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId: ohp,   weight: 45,  setAt: new Date('2026-01-01') })
    await db.trainingMaxes.add({ liftId: bench, weight: 300, setAt: new Date('2026-01-01') })

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'DELOAD ALL' }))
    fireEvent.click(screen.getByRole('button', { name: 'Decrease deload percent' }))

    await screen.findByText(/Cut all active lifts’ training maxes by 5%\?/)
    expect(await screen.findByText(/Bench: 300 → 285 lb/)).toBeInTheDocument()
    expect(screen.getByText(/−5% rounds back to the same TM: OHP/)).toBeInTheDocument()
    expect(screen.queryByText(/OHP: 45 → 45/)).toBeNull()
    fireEvent.click(screen.getByText('CONFIRM DELOAD −5%'))

    await waitFor(() => expect(toast()).toBe('Cut 1 TM −5%'))
    expect(await db.trainingMaxes.where('liftId').equals(ohp).toArray()).toHaveLength(1)
  })

  // The write is the plan the confirm showed, not one worked out after the tap:
  // a TM that moved while the dialog was open is not cut from a base the user
  // never saw.
  it('writes the plan it showed, leaving a TM that moved meanwhile alone', async () => {
    const ohp   = await db.lifts.add({ name: 'OHP',   order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    const bench = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId: ohp,   weight: 200, setAt: new Date('2026-01-01') })
    await db.trainingMaxes.add({ liftId: bench, weight: 300, setAt: new Date('2026-01-01') })

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'DELOAD ALL' }))
    await screen.findByText(/OHP: 200 → 180 lb/)
    await setTm(db, ohp, 250) // another tab, while the confirm is open
    fireEvent.click(screen.getByText('CONFIRM DELOAD −10%'))

    await waitFor(() => expect(toast()).toBe('Cut 1 TM −10%'))
    expect(await getCurrentTm(db, ohp)).toBe(250)
    expect(await getCurrentTm(db, bench)).toBe(270)
  })

  it("a lift's own cut drops only that lift's TM", async () => {
    const ohp   = await db.lifts.add({ name: 'OHP',   order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    const bench = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId: ohp,   weight: 200, setAt: new Date('2026-01-01') })
    await db.trainingMaxes.add({ liftId: bench, weight: 300, setAt: new Date('2026-01-01') })

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'Deload Bench' }))
    fireEvent.click(screen.getByRole('button', { name: 'Increase deload percent' }))

    await screen.findByText(/Cut Bench's training max by 15%\?/)
    expect(await screen.findByText(/Bench: 300 → 255 lb/)).toBeInTheDocument()
    expect(screen.queryByText(/OHP: 200/)).toBeNull()
    fireEvent.click(screen.getByText('CONFIRM DELOAD −15%'))

    await waitFor(() => expect(toast()).toBe('Cut 1 TM −15%'))
    expect(await getCurrentTm(db, bench)).toBe(255)
    expect(await getCurrentTm(db, ohp)).toBe(200)
  })

  // A deload appends rows and an edit puts the TM back, so by the rule on
  // `destructive` its confirm is not the red one.
  it('does not danger-style the cut', async () => {
    const liftId = await db.lifts.add({ name: 'OHP', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId, weight: 200, setAt: new Date('2026-01-01') })

    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'DELOAD ALL' }))
    expect(await screen.findByText('CONFIRM DELOAD −10%')).not.toHaveClass('text-danger')
  })
})

// ─── Settings — training max editing ─────────────────────────────────────────

describe('Settings — TM editing', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
  })

  afterEach(drain)

  it('clicking edit shows Stepper for TM input', async () => {
    const liftId = await db.lifts.add({ name: 'OHP', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId, weight: 200, setAt: new Date() })

    renderSettings()
    // Wait for TM to load — "200 lb" only appears after tms() is populated
    await waitFor(() => expect(document.body.textContent).toContain('200 lb'))

    fireEvent.click(screen.getByText('edit'))

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'OHP training max' })).toHaveValue('200'))
    expect(screen.getByText('cancel')).toBeInTheDocument()
  })

  it('TM edit + Stepper + SAVE creates new TM record in DB', async () => {
    const liftId = await db.lifts.add({ name: 'OHP', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId, weight: 200, setAt: new Date('2026-01-01') })

    renderSettings()
    await waitFor(() => expect(document.body.textContent).toContain('200 lb'))

    fireEvent.click(screen.getByText('edit'))

    // Click + on the TM stepper (step=5, value=200 → 205)
    await waitFor(() => screen.getByRole('textbox', { name: 'OHP training max' }))
    const plusBtns = screen.getAllByText('+')
    fireEvent.click(plusBtns[0])

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const tms = await db.trainingMaxes.where('liftId').equals(liftId).sortBy('setAt')
      expect(tms.at(-1)?.weight).toBe(205)
    })
  })

  it('TM edit cancel hides Stepper without DB change', async () => {
    const liftId = await db.lifts.add({ name: 'OHP', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId, weight: 200, setAt: new Date() })

    renderSettings()
    await waitFor(() => expect(document.body.textContent).toContain('200 lb'))
    fireEvent.click(screen.getByText('edit'))
    await screen.findByText('cancel')

    fireEvent.click(screen.getByText('cancel'))

    await waitFor(() => {
      expect(screen.queryByText('cancel')).not.toBeInTheDocument()
    })
    const tms = await db.trainingMaxes.toArray()
    expect(tms).toHaveLength(1)
  })

  it('SAVE TM with value 0 does nothing (guard branch)', async () => {
    await db.lifts.add({ name: 'OHP', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    // No TM seeded → tmInput defaults to 0 via ?. ?? 0

    renderSettings()
    await waitFor(() => expect(document.body.textContent).toContain('OHP'))

    // click edit; tmInput = tms()[id] ?? 0 = undefined ?? 0 = 0
    fireEvent.click((await screen.findAllByText('edit'))[0])
    await screen.findByText('cancel')

    fireEvent.click(screen.getByText('SAVE')) // hits if (tmInput() <= 0) return

    // edit mode still open (setEditingTm(null) was NOT called)
    expect(screen.queryByText('cancel')).toBeInTheDocument()
    const tms = await db.trainingMaxes.toArray()
    expect(tms).toHaveLength(0)
  })
})

// ─── Settings — exercises ─────────────────────────────────────────────────────

describe('Settings — exercises', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
  })

  afterEach(drain)

  it('+ ADD EXERCISE shows form with name input', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('+ ADD EXERCISE'))

    expect(screen.getByLabelText('Exercise name')).toBeInTheDocument()
    expect(screen.getByText('ADD')).toBeInTheDocument()
  })

  it('adding a named exercise creates it in DB', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('+ ADD EXERCISE'))

    const nameInput = screen.getByLabelText('Exercise name') as HTMLInputElement
    nameInput.value = 'Pull-up'
    fireEvent.input(nameInput, { target: { value: 'Pull-up' } })

    fireEvent.click(screen.getByText('ADD'))

    await waitFor(async () => {
      const exercises = await db.exercises.toArray()
      expect(exercises.some(e => e.name === 'Pull-up')).toBe(true)
    })
  })

  it('shows active and archived exercises alphabetically', async () => {
    await db.exercises.bulkAdd([
      { name: 'Zercher Carry', type: 'distance' },
      { name: 'ab rollout', type: 'reps' },
      { name: 'Yoke Walk', type: 'distance', archived: true },
      { name: 'Back Extension', type: 'reps', archived: true },
    ])
    renderSettings()

    await screen.findByText('Zercher Carry')
    const text = document.body.textContent ?? ''
    expect(text.indexOf('ab rollout')).toBeLessThan(text.indexOf('Zercher Carry'))
    expect(text.indexOf('Back Extension')).toBeLessThan(text.indexOf('Yoke Walk'))
  })

  it('does not create a duplicate exercise and keeps the add form open', async () => {
    await db.exercises.add({ name: 'Pull-up', type: 'reps', archived: true })
    renderSettings()
    fireEvent.click(await screen.findByText('+ ADD EXERCISE'))
    fireEvent.input(screen.getByLabelText('Exercise name'), { target: { value: ' pull-UP ' } })
    fireEvent.click(screen.getByText('ADD'))

    await waitFor(() => expect(screen.getByText(/already exists/)).toBeInTheDocument())
    expect(await db.exercises.count()).toBe(1)
    expect(screen.getByLabelText('Exercise name')).toBeInTheDocument()
  })

  it('add exercise with empty name does nothing', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('+ ADD EXERCISE'))

    // Click ADD without filling name
    fireEvent.click(screen.getByText('ADD'))

    await waitFor(async () => {
      const exercises = await db.exercises.toArray()
      expect(exercises).toHaveLength(0)
    })
  })

  it('archive exercise (confirmed) marks it archived in DB', async () => {
    const exId = await db.exercises.add({ name: 'Dip', type: 'reps' })
    renderSettings()

    await screen.findByText('Dip')
    fireEvent.click(screen.getByText('archive'))

    await screen.findByText('Archive this exercise?')
    fireEvent.click(screen.getByText('ARCHIVE'))

    await waitFor(async () => {
      const ex = await db.exercises.get(exId)
      expect(ex?.archived).toBe(true)
    })
  })

  it('archive exercise cancelled does not archive', async () => {
    const exId = await db.exercises.add({ name: 'Dip', type: 'reps' })
    renderSettings()

    await screen.findByText('Dip')
    fireEvent.click(screen.getByText('archive'))

    await screen.findByText('Archive this exercise?')
    fireEvent.click(screen.getByText('CANCEL'))

    await waitFor(async () => {
      const ex = await db.exercises.get(exId)
      expect(ex?.archived).toBeFalsy()
    })
  })

  it('unarchive exercise marks it active again', async () => {
    const exId = await db.exercises.add({ name: 'Dip', type: 'reps', archived: true })
    renderSettings()

    await waitFor(() => expect(document.body.textContent).toContain('ARCHIVED'))
    fireEvent.click(await screen.findByText('unarchive'))

    await waitFor(async () => {
      const ex = await db.exercises.get(exId)
      expect(ex?.archived).toBe(false)
    })
  })

  it('renaming an exercise updates name in DB', async () => {
    const exId = await db.exercises.add({ name: 'Old Name', type: 'reps' })
    renderSettings()

    await screen.findByText('Old Name')
    fireEvent.click(screen.getByText('edit'))

    // Input appears with current name as value
    await waitFor(() => screen.getByDisplayValue('Old Name'))
    const input = screen.getByDisplayValue('Old Name') as HTMLInputElement
    input.value = 'New Name'
    fireEvent.input(input, { target: { value: 'New Name' } })

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const ex = await db.exercises.get(exId)
      expect(ex?.name).toBe('New Name')
    })
  })

  it('clicking SAVE with empty exercise name does nothing', async () => {
    const exId = await db.exercises.add({ name: 'Dip', type: 'reps' })
    renderSettings()

    await screen.findByText('Dip')
    const editBtns = await screen.findAllByText('edit')
    fireEvent.click(editBtns[0])

    await waitFor(() => screen.getByDisplayValue('Dip'))
    const input = screen.getByDisplayValue('Dip') as HTMLInputElement
    fireEvent.input(input, { target: { value: '' } })

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const ex = await db.exercises.get(exId)
      expect(ex?.name).toBe('Dip')
    })
  })

  it('renaming exercise with changed increment updates ATM increment in DB', async () => {
    const exId = await db.exercises.add({ name: 'Chinup', type: 'reps' })
    const tmId = await db.accessoryTrainingMaxes.add({ exerciseId: exId, weight: 50, incrementLb: 2.5, setAt: new Date() })

    renderSettings()
    await screen.findByText('Chinup')

    const editBtns = await screen.findAllByText('edit')
    fireEvent.click(editBtns[0]) // "ALL EXERCISES" edit button

    await waitFor(() => expect(document.body.textContent).toContain('Increment'))

    // Click + in the Increment stepper row to change 2.5 → 5
    const incLabel = screen.getByText('Increment')
    const incRow = incLabel.closest('div')!
    const plusBtn = Array.from(incRow.querySelectorAll('button')).find(b => b.textContent?.trim() === '+')!
    fireEvent.click(plusBtn)

    fireEvent.click(screen.getByText('SAVE'))

    // editExIncrement starts at 5 (default, set before accessoryIncrements loads)
    // after one + click (step=2.5): 7.5 ≠ 2.5 → line 96 fires
    await waitFor(async () => {
      const atm = await db.accessoryTrainingMaxes.get(tmId)
      expect(atm?.incrementLb).toBe(7.5)
    })
  })

  it('pressing Enter in ALL EXERCISES rename input saves the exercise name', async () => {
    const exId = await db.exercises.add({ name: 'OldName', type: 'reps' })
    renderSettings()
    await screen.findByText('OldName')

    fireEvent.click(screen.getByText('edit'))
    const input = await waitFor(() => screen.getByDisplayValue('OldName'))
    fireEvent.input(input, { target: { value: 'NewName' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(async () => {
      const ex = await db.exercises.get(exId)
      expect(ex?.name).toBe('NewName')
    })
  })

  it('pressing Escape in ALL EXERCISES rename input cancels editing', async () => {
    const exId = await db.exercises.add({ name: 'OldName', type: 'reps' })
    renderSettings()
    await screen.findByText('OldName')

    fireEvent.click(screen.getByText('edit'))
    const input = await waitFor(() => screen.getByDisplayValue('OldName'))
    fireEvent.keyDown(input, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByText('SAVE')).not.toBeInTheDocument())
    const ex = await db.exercises.get(exId)
    expect(ex?.name).toBe('OldName')
  })

})

// ─── Settings — rest timers ───────────────────────────────────────────────────

describe('Settings — rest timers', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
    // Seed a settings row so updateSettings can write to DB
    await db.settings.clear()
    await db.settings.add({
      restTimer1: 90, restTimer2: 180, restTimerFail: 300,
      theme: 'dark', barWeight: 45, plates: DEFAULT_PLATES,
    })
    // Sync the reactive store with the seeded DB values
    await loadSettings()
  })

  afterEach(drain)

  it('describes two completed-set bells and one failed-set bell', async () => {
    renderSettings()

    expect(await screen.findByText(/^first bell$/i)).toBeInTheDocument()
    expect(screen.getByText(/^second bell$/i)).toBeInTheDocument()
    expect(screen.getByText(/^failed-set bell$/i)).toBeInTheDocument()
    expect(screen.queryByText(/^between exercises$/i)).not.toBeInTheDocument()
  })

  it('timer + button increases restTimer1 by 30 s', async () => {
    renderSettings()

    // Wait for timer display "1:30" (90 s)
    await screen.findByText('1:30')

    // Find the + button in the first-bell row
    const timeEl = screen.getByText('1:30')
    const row = timeEl.closest('div')!
    const buttons = Array.from(row.querySelectorAll('button'))
    const plusBtn = buttons.find(b => b.textContent?.trim() === '+')!
    fireEvent.click(plusBtn)

    await waitFor(async () => {
      const s = await db.settings.toCollection().first()
      expect(s?.restTimer1).toBe(120) // 90 + 30
    })
  })

  it('timer - button decreases restTimer1 by 30 s', async () => {
    renderSettings()
    await screen.findByText('1:30')

    const timeEl = screen.getByText('1:30')
    const row = timeEl.closest('div')!
    const buttons = Array.from(row.querySelectorAll('button'))
    const minusBtn = buttons.find(b => b.textContent?.trim() === '-')!
    fireEvent.click(minusBtn)

    await waitFor(async () => {
      const s = await db.settings.toCollection().first()
      expect(s?.restTimer1).toBe(60) // 90 - 30
    })
  })

  // F24. Each stepper clamped only its own floor, so first bell > second bell
  // was reachable — and it made the first bell unfireable, because restStatus
  // tests the second checkpoint first.
  it('raising the first bell past the second carries the second along', async () => {
    renderSettings()
    await screen.findByText('1:30')

    // 90 → 120 → 150 → 180 → 210, which is past the second bell at 180.
    // Addressed by label, not by the displayed time: once the first bell
    // reaches 3:00 both rows read the same thing.
    for (let i = 0; i < 4; i++) {
      // Re-queried each time: the row re-renders on every update, so a cached
      // element reference is detached by the next click.
      fireEvent.click(screen.getByRole('button', { name: 'Increase first bell rest timer' }))
      await drain()
    }

    const saved = await db.settings.toCollection().first()
    expect(saved?.restTimer1).toBe(210)
    expect(saved?.restTimer2).toBe(210)
    expect(saved!.restTimer1).toBeLessThanOrEqual(saved!.restTimer2)
  })

  it('lowering the second bell below the first carries the first down', async () => {
    await db.settings.clear()
    // Both at 150: one step down on the second bell puts it BELOW the first,
    // which is the case the push exists for. Seeding them apart would let this
    // pass without the fix.
    await db.settings.add({
      restTimer1: 150, restTimer2: 150, restTimerFail: 300,
      theme: 'dark', barWeight: 45, plates: DEFAULT_PLATES,
    })
    await loadSettings()
    renderSettings()

    fireEvent.click(await screen.findByRole('button', { name: 'Decrease second bell rest timer' }))
    await drain()

    const saved = await db.settings.toCollection().first()
    expect(saved?.restTimer2).toBe(120)
    expect(saved?.restTimer1).toBe(120)
  })

  it('timer - button clamps at 30 s minimum', async () => {
    // Set timer to 30 (minimum)
    await db.settings.clear()
    await db.settings.add({
      restTimer1: 30, restTimer2: 180, restTimerFail: 300,
      theme: 'dark', barWeight: 45, plates: DEFAULT_PLATES,
    })
    await loadSettings()

    renderSettings()
    await screen.findByText('0:30')

    const timeEl = screen.getByText('0:30')
    const row = timeEl.closest('div')!
    const buttons = Array.from(row.querySelectorAll('button'))
    const minusBtn = buttons.find(b => b.textContent?.trim() === '-')!
    fireEvent.click(minusBtn)

    await waitFor(async () => {
      const s = await db.settings.toCollection().first()
      expect(s?.restTimer1).toBe(30) // clamped
    })
  })
})

// ─── Settings — plates ────────────────────────────────────────────────────────

describe('Settings — plates', () => {
  afterEach(drain)

  it('incrementing a plate weight absent from settings adds it to plates array', async () => {
    await db.settings.clear()
    await db.settings.add({
      restTimer1: 90, restTimer2: 180, restTimerFail: 300,
      theme: 'dark', barWeight: 45, plates: [],
    })
    await loadSettings()

    renderSettings()
    await screen.findByText('45 lb')

    const plateSpan = screen.getByText('45 lb')
    const row = plateSpan.closest('div')!
    const plusBtn = Array.from(row.querySelectorAll('button')).find(b => b.textContent?.trim() === '+')!
    fireEvent.click(plusBtn)

    await waitFor(async () => {
      const s = await db.settings.toCollection().first()
      expect(s?.plates?.some(p => p.weight === 45 && p.count > 0)).toBe(true)
    })
  })

  it('incrementing a plate weight already in settings updates its count', async () => {
    await db.settings.clear()
    await db.settings.add({
      restTimer1: 90, restTimer2: 180, restTimerFail: 300,
      theme: 'dark', barWeight: 45,
      // Single plate so the map callback only produces plain objects (no Proxy returned unchanged)
      plates: [{ weight: 45, count: 4 }],
    })
    await loadSettings()

    renderSettings()
    await screen.findByText('45 lb')

    const plateSpan = screen.getByText('45 lb')
    const row = plateSpan.closest('div')!
    const plusBtn = Array.from(row.querySelectorAll('button')).find(b => b.textContent?.trim() === '+')!
    fireEvent.click(plusBtn)

    await waitFor(async () => {
      const s = await db.settings.toCollection().first()
      const plate = s?.plates?.find(p => p.weight === 45)
      expect(plate?.count).toBe(5)
    })
  })


})

// ─── Settings — exercise with increment ──────────────────────────────────────

describe('Settings — exercise increment stepper', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
  })

  afterEach(drain)

  it('editing exercise with an accessory TM shows Increment stepper (ALL EXERCISES section)', async () => {
    const exId = await db.exercises.add({ name: 'Chinup', type: 'reps' })
    await db.accessoryTrainingMaxes.add({ exerciseId: exId, weight: 50, incrementLb: 2.5, setAt: new Date() })

    renderSettings()
    await screen.findByText('Chinup')

    const editBtns = await screen.findAllByText('edit')
    fireEvent.click(editBtns[0])

    await waitFor(() => expect(document.body.textContent).toContain('Increment'))
  })

  it('editing an exercise with an accessory TM shows Increment stepper', async () => {
    const exId = await db.exercises.add({ name: 'Chinup', type: 'reps' })
    await db.accessoryTrainingMaxes.add({ exerciseId: exId, weight: 50, incrementLb: 2.5, setAt: new Date() })

    renderSettings()
    await screen.findByText('Chinup')

    fireEvent.click(screen.getByText('edit')) // the exercise's edit (ALL EXERCISES list)

    await waitFor(() => expect(document.body.textContent).toContain('Increment'))
  })
})

// ─── Settings — import ────────────────────────────────────────────────────────

describe('Settings — import error', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
  })

  afterEach(drain)

  it('successful import shows "Import complete" toast', async () => {
    renderSettings()

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const validData = JSON.stringify({
      exportedAt: new Date().toISOString(), version: 1,
      lifts: [], trainingMaxes: [], accessoryTrainingMaxes: [],
      cycles: [], sessions: [], sets: [], exercises: [],
      liftAccessories: [], accessorySets: [], settings: [],
    })
    const goodFile = new File([validData], 'export.json', { type: 'application/json' })
    Object.defineProperty(fileInput, 'files', { value: [goodFile], configurable: true })
    fireEvent.change(fileInput)

    await screen.findByText(/Overwrite all data with export\.json/)
    fireEvent.click(screen.getByText('IMPORT'))

    await waitFor(() => expect(toast()).toBe('Import complete'))
  })

  // An import replaces every routine; a run in progress keyed by the old ids
  // would otherwise resume against whatever the backup put at those ids. The sets
  // that failed to save would turn up in a session they were never part of.
  it('drops a PT run in progress and the sets that failed to save, as it does the workout session', async () => {
    startPtRun(7)
    recordSaveFailure({ sessionId: 7, describe: 'Main set 3 · 170lb × 5', message: 'disk full' })
    showToast('') // the test before this one leaves "Import complete" standing
    try {
      renderSettings()
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      const empty = JSON.stringify({
        exportedAt: new Date().toISOString(), version: 1,
        lifts: [], trainingMaxes: [], cycles: [], sessions: [], sets: [], exercises: [], settings: [],
      })
      Object.defineProperty(fileInput, 'files', { value: [new File([empty], 'export.json')], configurable: true })
      fireEvent.change(fileInput)
      fireEvent.click(await screen.findByText('IMPORT'))

      await waitFor(() => expect(toast()).toBe('Import complete'))
      expect(gaps()).toEqual([])
      expect(ptSessionRoutineIds()).toEqual([])
    } finally {
      clearAllPtRuns()
    }
  })

  it('cancelling import confirmation dialog closes dialog without running import', async () => {
    // Seed a lift so we can verify it's not cleared by an import
    await db.lifts.add({ name: 'Bench', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    renderSettings()

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const validData = JSON.stringify({
      exportedAt: new Date().toISOString(), version: 1,
      lifts: [], trainingMaxes: [], accessoryTrainingMaxes: [],
      cycles: [], sessions: [], sets: [], exercises: [],
      liftAccessories: [], accessorySets: [], settings: [],
    })
    const goodFile = new File([validData], 'export.json', { type: 'application/json' })
    Object.defineProperty(fileInput, 'files', { value: [goodFile], configurable: true })
    fireEvent.change(fileInput)

    await screen.findByText(/Overwrite all data with export\.json/)
    fireEvent.click(screen.getByText('CANCEL'))

    // Dialog closes; the seeded lift was NOT wiped by import
    await waitFor(() => expect(screen.queryByText(/Overwrite all data/)).not.toBeInTheDocument())
    const lifts = await db.lifts.toArray()
    expect(lifts).toHaveLength(1) // not cleared → import did not run
  })

  it('shows error message when imported file contains invalid JSON', async () => {
    renderSettings()

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const badFile = new File(['{not valid json{{'], 'bad.json', { type: 'application/json' })
    Object.defineProperty(fileInput, 'files', { value: [badFile], configurable: true })
    fireEvent.change(fileInput)

    await screen.findByText(/Overwrite all data with bad\.json/)
    fireEvent.click(screen.getByText('IMPORT'))

    await waitFor(() => {
      const dangerEl = document.querySelector('.text-danger')
      expect(dangerEl?.textContent?.length).toBeGreaterThan(0)
    })
  })
})

describe('Settings — SUPPLEMENTAL', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
      db.settings.clear(),
    ])
    await seedLifts()
    await db.settings.add({ restTimer1: 90, restTimer2: 180, restTimerFail: 300, supplementalTemplate: 'fsl+bbb' })
    await loadSettings()
  })

  afterEach(drain)

  it('renders SUPPLEMENTAL section with a single set of template buttons', async () => {
    renderSettings()
    const fslBtns = await screen.findAllByText('FSL')
    expect(fslBtns.length).toBe(1)
  })

  // One switch for all cross-lift work, rather than a pause on each block.
  it('turns cross-lift supplemental off and back on, and saves it', async () => {
    renderSettings()
    const chip = await screen.findByRole('switch', { name: 'Cross-lift' })
    expect(chip).toHaveAttribute('aria-checked', 'true')
    expect(chip).toHaveTextContent('ON')

    fireEvent.click(chip)
    await waitFor(async () => expect((await db.settings.toArray())[0].crossLiftSupplemental).toBe(false))
    expect(chip).toHaveAttribute('aria-checked', 'false')
    expect(chip).toHaveTextContent('OFF')

    fireEvent.click(chip)
    await waitFor(async () => expect((await db.settings.toArray())[0].crossLiftSupplemental).toBe(true))
  })

  it('FSL+BBB button is highlighted by default', async () => {
    renderSettings()
    const btn = await screen.findByText('FSL+BBB')
    expect(btn.className).toContain('border-accent')
  })

  it('clicking BBS persists supplementalTemplate to settings in DB', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('BBS'))

    await waitFor(async () => {
      const row = await db.settings.toCollection().first()
      expect(row?.supplementalTemplate).toBe('bbs')
    })
  })

  it('clicking NONE persists supplementalTemplate to settings in DB', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('NONE'))

    await waitFor(async () => {
      const row = await db.settings.toCollection().first()
      expect(row?.supplementalTemplate).toBe('none')
    })
  })

  it('selected template button shows accent styling after click', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('SSL'))

    await waitFor(() => {
      expect(screen.getByText('SSL').className).toContain('border-accent')
    })
  })
})

// ─── Settings — skip deload (week 4) ─────────────────────────────────────────

describe('Settings — skip deload', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(),
      db.cycles.clear(), db.sessions.clear(),
      db.settings.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
  })

  afterEach(drain)

  // Seed 4 lifts + TMs + cycle + weeks 1-3 completed → currentCycleWeek = 4
  async function seedWeek4Context() {
    const liftIds = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    await Promise.all(liftIds.map(liftId =>
      db.trainingMaxes.add({ liftId, weight: 100, setAt: new Date() })
    ))
    for (const week of [1, 2, 3] as const) {
      for (const liftId of liftIds) {
        await db.sessions.add({ cycleId, liftId, week, date: new Date(), notes: null, status: 'completed' })
      }
    }
    return { cycleId, liftIds }
  }

  it('END CYCLE NOW button is visible only in week 4', async () => {
    await seedWeek4Context()
    renderSettings()
    await screen.findByText(/END CYCLE NOW/)
  })

  it('cancelling skip deload confirmation leaves DB unchanged', async () => {
    await seedWeek4Context()
    renderSettings()
    fireEvent.click(await screen.findByText(/END CYCLE NOW/))
    await screen.findByText('CANCEL')
    fireEvent.click(screen.getByText('CANCEL'))
    await drain()
    expect(await db.cycles.count()).toBe(1)
    expect(await db.sessions.count()).toBe(12) // weeks 1-3, 4 lifts each
  })

  it('confirming skip deload creates skipped week-4 sessions and advances cycle', async () => {
    await seedWeek4Context()
    renderSettings()

    fireEvent.click(await screen.findByText(/END CYCLE NOW/))
    await screen.findByText('CANCEL') // dialog open

    // Button reads END CYCLE NOW · TMS PROGRESS; the dialog confirm is exactly
    // 'END CYCLE', so an exact-string query hits the dialog unambiguously.
    fireEvent.click(screen.getByText('END CYCLE'))

    await waitFor(() => expect(document.body.textContent).toContain('CYCLE COMPLETE'))
    // New cycle created by advanceCycleIfComplete
    expect(await db.cycles.count()).toBe(2)
    // 12 (weeks 1-3) + 4 (skipped week 4) = 16 sessions
    const week4Sessions = await db.sessions.filter(s => s.week === 4).toArray()
    expect(week4Sessions).toHaveLength(4)
    expect(week4Sessions.every(s => s.status === 'skipped')).toBe(true)
  })

  it('confirming skip deload from mid-week-4 marks only pending sessions skipped', async () => {
    const { cycleId, liftIds } = await seedWeek4Context()
    // liftIds[0] already has a completed week-4 session
    await db.sessions.add({ cycleId, liftId: liftIds[0], week: 4, date: new Date(), notes: null, status: 'completed' })
    // liftIds[1] has a pending week-4 session
    await db.sessions.add({ cycleId, liftId: liftIds[1], week: 4, date: new Date(), notes: null, status: 'pending' })
    renderSettings()

    fireEvent.click(await screen.findByText(/END CYCLE NOW/))
    await screen.findByText('CANCEL')
    fireEvent.click(screen.getByText('END CYCLE'))

    await waitFor(() => expect(document.body.textContent).toContain('CYCLE COMPLETE'))

    const week4 = await db.sessions.filter(s => s.week === 4).toArray()
    const completed = week4.filter(s => s.status === 'completed')
    const skipped = week4.filter(s => s.status === 'skipped')
    expect(completed).toHaveLength(1) // liftIds[0] kept as completed
    expect(skipped.length).toBeGreaterThanOrEqual(3) // liftIds[1] + liftIds[2,3] created as skipped
  })

  it('CONTINUE in Settings CycleCompleteModal dismisses modal and reloads data (covers onDismiss)', async () => {
    await seedWeek4Context()
    renderSettings()

    fireEvent.click(await screen.findByText(/END CYCLE NOW/))
    await screen.findByText('CANCEL')
    fireEvent.click(screen.getByText('END CYCLE'))

    await waitFor(() => expect(document.body.textContent).toContain('CYCLE COMPLETE'))
    fireEvent.click(screen.getByText('CONTINUE'))

    await waitFor(() => expect(screen.queryByText('CYCLE COMPLETE')).toBeNull())
  })

  it('DELOAD ALL in Settings cycle completion confirms the cut and dismisses the dialog', async () => {
    const { liftIds } = await seedWeek4Context()
    renderSettings()

    fireEvent.click(await screen.findByText(/END CYCLE NOW/))
    await screen.findByText('CANCEL')
    fireEvent.click(screen.getByText('END CYCLE'))

    await waitFor(() => expect(document.body.textContent).toContain('CYCLE COMPLETE'))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'CYCLE COMPLETE' })).getByRole('button', { name: 'DELOAD ALL' }))
    await waitFor(() => expect(screen.getByText('CONFIRM DELOAD −10%')).toBeEnabled())
    fireEvent.click(screen.getByText('CONFIRM DELOAD −10%'))

    await waitFor(async () => {
      const tms = await db.trainingMaxes.where('liftId').equals(liftIds[0]).sortBy('setAt')
      // applyTmProgression: 100→105; then deloadTms: round(105*(1-0.10)/5)*5 = round(94.5/5)*5 = 95
      expect(tms[tms.length - 1].weight).toBe(95)
    })
    await waitFor(() => expect(screen.queryByText('CYCLE COMPLETE')).toBeNull())
  })

  it('double-increment in CycleCompleteModal (via Settings) updates TM and removes candidate', async () => {
    // Math (TM=100, progressionIncrement=5):
    //   Week 1: 85 lbs × 13 reps → e1RM=121.8, suggestedTm=110, delta=10% ✓
    //   Week 2: 90 lbs × 11 reps → e1RM=123.0, suggestedTm=110, delta=10% ✓
    //   Week 3: 95 lbs × 9  reps → e1RM=123.5, suggestedTm=110, delta=10% ✓
    //   After applyTmProgression: TM 100→105; onDoubleIncrement adds 5 more → 110.
    const [squatId, benchId, deadliftId, ohpId] = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })

    for (const liftId of [squatId, benchId, deadliftId, ohpId]) {
      await db.trainingMaxes.add({ liftId, weight: 100, setAt: new Date() })
    }

    // Weeks 1-3 for all lifts so currentCycleWeek()===4 and END CYCLE NOW is visible
    for (const week of [1, 2, 3] as const) {
      for (const liftId of [benchId, deadliftId, ohpId]) {
        await db.sessions.add({ cycleId, liftId, week, date: new Date(), notes: null, status: 'completed' })
      }
      // Squat gets qualifying AMRAP sets
      const sid = await db.sessions.add({
        cycleId, liftId: squatId, week, date: new Date(), notes: null, status: 'completed',
      })
      const amrapByWeek: Record<1 | 2 | 3, { weight: number; reps: number }> = {
        1: { weight: 85, reps: 13 },
        2: { weight: 90, reps: 11 },
        3: { weight: 95, reps: 9 },
      }
      const { weight, reps } = amrapByWeek[week]
      await db.sets.add({ sessionId: sid, type: 'main', setNumber: 3, weight, reps, isAmrap: true })
    }

    renderSettings()

    fireEvent.click(await screen.findByText(/END CYCLE NOW/))
    await screen.findByText('CANCEL')
    fireEvent.click(screen.getByText('END CYCLE'))

    await waitFor(() => expect(document.body.textContent).toContain('STRONG CYCLE'), { timeout: 5000 })
    const dblBtn = await screen.findByText('+10 LBS')
    fireEvent.click(dblBtn)

    // TM: 100 (start) + 5 (progression) + 5 (doubling) = 110
    await waitFor(async () => {
      const tms = await db.trainingMaxes.where('liftId').equals(squatId).sortBy('setAt')
      expect(tms[tms.length - 1].weight).toBe(110)
    })
    // Squat removed from STRONG CYCLE candidates
    await waitFor(() => expect(screen.queryByText('+10 LBS')).toBeNull())
  })
})

describe('Settings — current week (issue #52) + reopen', () => {
  beforeEach(async () => {
    await Promise.all([
      db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(),
      db.accessorySets.clear(),
      db.sessions.clear(),
      db.lifts.clear(),
      db.cycles.clear(),
    ])
  })

  afterEach(drain)

  const completeWeek = async (cycleId: number, liftIds: number[], week: 1 | 2 | 3 | 4) => {
    for (const liftId of liftIds) {
      await db.sessions.add({ cycleId, liftId, week, date: new Date(), notes: null, status: 'completed' })
    }
  }

  it('holds current week at the closed high-water mark after a lift is swapped mid-cycle', async () => {
    // Week 1 done for all four lifts; cycle closed through week 1.
    const ids = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null, closedThroughWeek: 1 })
    await completeWeek(cycleId, ids, 1)

    // Archive OHP, add a lift that owes no week-1 session. The old from-scratch
    // scan snapped back to week 1 here; the high-water mark must not.
    await db.lifts.update(ids[3], { archived: true })
    await db.lifts.add({ name: 'Row', order: 4, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })

    renderSettings()

    await waitFor(() => expect(screen.getByText(/Week 2 of/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /REOPEN WEEK 1/ })).toBeInTheDocument()
  })

  it('reopen drops the high-water mark and adds fresh pending sessions without editing history', async () => {
    // Weeks 1 and 2 complete → current week 3.
    const ids = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null, closedThroughWeek: 2 })
    await completeWeek(cycleId, ids, 1)
    await completeWeek(cycleId, ids, 2)

    renderSettings()
    await waitFor(() => expect(screen.getByText(/Week 3 of/)).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /REOPEN WEEK 1/ }))
    fireEvent.click(await screen.findByText('REOPEN'))

    await waitFor(async () => {
      const cycle = await db.cycles.get(cycleId)
      expect(cycle?.closedThroughWeek).toBe(0)
    })
    // Old completed history is untouched; a fresh pending row is added per lift.
    const week1 = await db.sessions.where('cycleId').equals(cycleId).filter(s => s.week === 1).toArray()
    expect(week1.filter(s => s.status === 'completed')).toHaveLength(4)
    expect(week1.filter(s => s.status === 'pending')).toHaveLength(4)
    // Week 2 is untouched, and the UI now sits on week 1.
    const week2 = await db.sessions.where('cycleId').equals(cycleId).filter(s => s.week === 2).toArray()
    expect(week2.every(s => s.status === 'completed')).toBe(true)
    await waitFor(() => expect(screen.getByText(/Week 1 of/)).toBeInTheDocument())
  })

  it('cancelling reopen leaves data unchanged', async () => {
    const ids = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null, closedThroughWeek: 2 })
    await completeWeek(cycleId, ids, 1)
    await completeWeek(cycleId, ids, 2)

    renderSettings()
    await waitFor(() => expect(screen.getByText(/Week 3 of/)).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /REOPEN WEEK 1/ }))
    fireEvent.click(await screen.findByText('CANCEL'))

    const cycle = await db.cycles.get(cycleId)
    expect(cycle?.closedThroughWeek).toBe(2)
    const week1 = await db.sessions.where('cycleId').equals(cycleId).filter(s => s.week === 1).toArray()
    expect(week1.every(s => s.status === 'completed')).toBe(true)
  })
})

describe('Settings — lift roster', () => {
  beforeEach(async () => {
    await Promise.all([
      db.exercises.clear(), db.accessoryTrainingMaxes.clear(),
      db.accessorySets.clear(), db.sessions.clear(), db.lifts.clear(),
      db.cycles.clear(), db.trainingMaxes.clear(), db.liftSupplementals.clear(),
    ])
    await loadSettings()
  })

  afterEach(drain)

  it('renaming a lift updates its name in the DB', async () => {
    const [squatId] = await seedLifts()
    renderSettings()
    // The lift's own row: equipment bands have rename buttons too, and they
    // render before the lifts have loaded.
    const squat = (await screen.findAllByText('Squat')).find(el => el.closest('div')?.textContent?.includes('rename'))!
    fireEvent.click(within(squat.closest('div')!).getByText('rename'))

    const input = await waitFor(() => {
      const el = screen.getAllByDisplayValue('Squat').find(e => e.tagName === 'INPUT')
      if (!el) throw new Error('edit input not ready')
      return el as HTMLInputElement
    })
    fireEvent.input(input, { target: { value: 'Front Squat' } })
    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => expect((await db.lifts.get(squatId))?.name).toBe('Front Squat'))
  })

  it('archiving a lift (confirmed) marks it archived in the DB', async () => {
    const ids = await seedLifts()
    renderSettings()
    await screen.findAllByText('archive')
    fireEvent.click(screen.getAllByText('archive')[0])

    await screen.findByText(/Archive this lift\?/)
    fireEvent.click(screen.getByText('ARCHIVE'))

    await waitFor(async () => expect((await db.lifts.get(ids[0]))?.archived).toBe(true))
  })

  it('archiving a cross-movement lift warns and KEEP CROSS keeps the block', async () => {
    const ids = await seedLifts() // Squat(0), Bench(1), Deadlift(2), OHP(3)
    // Squat's day runs a cross block off Bench's movement.
    await db.liftSupplementals.add({ liftId: ids[0], movementLiftId: ids[1], weightMode: 'fsl', percent: null, sets: 5, reps: 10, order: 0 })
    renderSettings()
    await screen.findAllByText('archive')
    fireEvent.click(screen.getAllByText('archive')[1]) // Bench

    await screen.findByText(/cross-lift movement for Squat/)
    fireEvent.click(screen.getByText('KEEP CROSS'))

    await waitFor(async () => expect((await db.lifts.get(ids[1]))?.archived).toBe(true))
    expect(await db.liftSupplementals.where('movementLiftId').equals(ids[1]).toArray()).toHaveLength(1)
  })

  it('archiving a cross-movement lift with REMOVE CROSS drops the block', async () => {
    const ids = await seedLifts()
    await db.liftSupplementals.add({ liftId: ids[0], movementLiftId: ids[1], weightMode: 'fsl', percent: null, sets: 5, reps: 10, order: 0 })
    renderSettings()
    await screen.findAllByText('archive')
    fireEvent.click(screen.getAllByText('archive')[1])

    await screen.findByText(/cross-lift movement for Squat/)
    fireEvent.click(screen.getByText('REMOVE CROSS'))

    await waitFor(async () => expect((await db.lifts.get(ids[1]))?.archived).toBe(true))
    expect(await db.liftSupplementals.where('movementLiftId').equals(ids[1]).toArray()).toHaveLength(0)
  })

  it('archiving the last remaining active lift is blocked with a toast', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 0, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    renderSettings()
    await screen.findByText('archive')
    fireEvent.click(screen.getByText('archive'))

    await waitFor(() => expect(toast()).toBe('Keep at least one active lift'))
    expect((await db.lifts.get(liftId))?.archived).toBeFalsy()
  })

  it('moving a lift down swaps its order with the next lift', async () => {
    const ids = await seedLifts() // Squat(0), Bench(1), Deadlift(2), OHP(3)
    renderSettings()
    const downBtns = await screen.findAllByLabelText(/^Move .* down$/)
    fireEvent.click(downBtns[0]) // Squat down past Bench

    await waitFor(async () => {
      expect((await db.lifts.get(ids[0]))?.order).toBe(1)
      expect((await db.lifts.get(ids[1]))?.order).toBe(0)
    })
  })

  it('adding a lift opens the setup modal against a draft, persisting only on commit', async () => {
    await seedLifts()
    renderSettings()
    await screen.findByText('+ ADD LIFT')
    fireEvent.click(screen.getByText('+ ADD LIFT'))

    const nameInput = await screen.findByLabelText('Lift name')
    fireEvent.input(nameInput, { target: { value: 'Row' } })
    fireEvent.click(screen.getByText('ADD'))

    // Draft modal opens; the lift is not written until DONE.
    await screen.findByText('DONE')
    expect((await db.lifts.toArray()).some(l => l.name === 'Row')).toBe(false)
  })

  it('cancelling the draft setup restores the add form with the entered name intact', async () => {
    await seedLifts()
    renderSettings()
    await screen.findByText('+ ADD LIFT')
    fireEvent.click(screen.getByText('+ ADD LIFT'))

    const nameInput = await screen.findByLabelText('Lift name')
    fireEvent.input(nameInput, { target: { value: 'Row' } })
    fireEvent.click(screen.getByText('ADD'))

    await screen.findByText('DONE')
    fireEvent.click(screen.getByText('CANCEL'))

    await waitFor(() => expect(screen.queryByText('DONE')).not.toBeInTheDocument())
    const restored = await screen.findByLabelText('Lift name') as HTMLInputElement
    expect(restored.value).toBe('Row')
  })

  it('opening setup on an existing lift then cancelling closes the modal', async () => {
    await seedLifts()
    renderSettings()
    await screen.findAllByText('setup')
    fireEvent.click(screen.getAllByText('setup')[0])

    await screen.findByText('DONE')
    fireEvent.click(screen.getByText('CANCEL'))

    await waitFor(() => expect(screen.queryByText('DONE')).not.toBeInTheDocument())
  })
})

describe('Settings — CYCLE SHAPE', () => {
  beforeEach(async () => {
    await Promise.all([db.lifts.clear(), db.cycles.clear(), db.sessions.clear(), db.settings.clear()])
    await loadSettings()
  })

  afterEach(drain)

  it('shows all four cycle shapes at once, without needing a toggle first', async () => {
    renderSettings()
    await screen.findByText(/3-WEEK · NO DELOAD/)
    // The supplemental modes used to be hidden until the deload week was on.
    screen.getByText('NO SUPPLEMENTAL')
    screen.getByText('SUPPLEMENTAL AT DELOAD %')
    screen.getByText('SUPPLEMENTAL AT NORMAL %')
  })

  it('picking a 4-week shape writes both the deload week and the supplemental mode', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('NO SUPPLEMENTAL'))

    await waitFor(async () => {
      const row = await db.settings.toCollection().first()
      expect(row?.hasDeloadWeek).toBe(true)
      expect(row?.deloadSupplemental).toBe('skip')
    })
  })

  it('switching to 3-week preserves the supplemental mode for switching back', async () => {
    renderSettings()
    fireEvent.click(await screen.findByText('SUPPLEMENTAL AT DELOAD %'))
    await waitFor(async () => {
      expect((await db.settings.toCollection().first())?.deloadSupplemental).toBe('deload')
    })

    fireEvent.click(screen.getByText(/3-WEEK · NO DELOAD/))
    await waitFor(async () => {
      const row = await db.settings.toCollection().first()
      expect(row?.hasDeloadWeek).toBe(false)
      // Retained, not reset — switching back restores the prior choice.
      expect(row?.deloadSupplemental).toBe('deload')
    })
  })
})


// ─── Settings — cycle shape reconcile ────────────────────────────────────────

describe('Settings — cycle shape reconcile', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.trainingMaxes.clear(), db.cycles.clear(),
      db.sessions.clear(), db.settings.clear(), db.exercises.clear(),
      db.accessoryTrainingMaxes.clear(), db.accessorySets.clear(),
    ])
    await db.settings.add({ restTimer1: 90, restTimer2: 180, restTimerFail: 300, hasDeloadWeek: true })
    await loadSettings()
  })

  afterEach(drain)

  // Weeks 1-3 completed for every lift → closed = 3, so a 4-week cycle sits on
  // its deload and a 3-week cycle is already finished.
  async function seedThroughWeek3() {
    const liftIds = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    await Promise.all(liftIds.map(liftId => db.trainingMaxes.add({ liftId, weight: 100, setAt: new Date() })))
    for (const week of [1, 2, 3] as const) {
      for (const liftId of liftIds) {
        await db.sessions.add({ cycleId, liftId, week, date: new Date(), notes: null, status: 'completed' })
      }
    }
    return { cycleId, liftIds }
  }

  it('4→3 during the deload completes the cycle and progresses TMs', async () => {
    const { liftIds } = await seedThroughWeek3()
    renderSettings()
    await screen.findByText(/END CYCLE NOW/) // on week 4

    fireEvent.click(screen.getByText(/3-WEEK · NO DELOAD/))

    await waitFor(() => expect(document.body.textContent).toContain('CYCLE COMPLETE'))
    expect(await db.cycles.count()).toBe(2)
    const tms = await db.trainingMaxes.where('liftId').equals(liftIds[0]).sortBy('setAt')
    expect(tms.at(-1)!.weight).toBeGreaterThan(100) // progressed, not cut
  })

  it('4→3 retires an unfinished deload session as skipped, keeping completed ones', async () => {
    const { cycleId, liftIds } = await seedThroughWeek3()
    await db.sessions.add({ cycleId, liftId: liftIds[0], week: 4, date: new Date(), notes: null, status: 'completed' })
    await db.sessions.add({ cycleId, liftId: liftIds[1], week: 4, date: new Date(), notes: null, status: 'pending' })

    renderSettings()
    await screen.findByText(/END CYCLE NOW/)
    fireEvent.click(screen.getByText(/3-WEEK · NO DELOAD/))

    await waitFor(() => expect(document.body.textContent).toContain('CYCLE COMPLETE'))
    const week4 = await db.sessions.filter(s => s.week === 4).toArray()
    // The logged deload day survives as history; the unfinished one is retired.
    expect(week4.find(s => s.liftId === liftIds[0])!.status).toBe('completed')
    expect(week4.find(s => s.liftId === liftIds[1])!.status).toBe('skipped')
    expect(week4.some(s => s.status === 'pending')).toBe(false)
  })

  it('4→3 early in the cycle just drops the deload, without ending the cycle', async () => {
    const liftIds = await seedLifts()
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    await Promise.all(liftIds.map(liftId => db.trainingMaxes.add({ liftId, weight: 100, setAt: new Date() })))
    for (const liftId of liftIds) {
      await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    }

    renderSettings()
    await screen.findByText(/3-WEEK · NO DELOAD/)
    fireEvent.click(screen.getByText(/3-WEEK · NO DELOAD/))

    await waitFor(async () => expect(await db.cycles.count()).toBe(1)) // no rollover
    expect(document.body.textContent).not.toContain('CYCLE COMPLETE')
    // Week picker drops to 1-3.
    expect(screen.queryByRole('button', { name: /WEEK 4/ })).not.toBeInTheDocument()
  })

  it('3→4 extends the current cycle with a deload week', async () => {
    await db.settings.clear()
    await db.settings.add({ restTimer1: 90, restTimer2: 180, restTimerFail: 300, hasDeloadWeek: false })
    await loadSettings()
    await seedThroughWeek3()

    renderSettings()
    // 3-week cycle finished through its final week; no week 4 exists yet.
    await screen.findByText('SUPPLEMENTAL AT NORMAL %')
    await screen.findByText(/Week 3 of 3/)

    fireEvent.click(screen.getByText('SUPPLEMENTAL AT NORMAL %'))

    // Cycle extends in place — week 4 opens, nothing rolls over.
    await waitFor(() => expect(screen.getByText(/Week 4 of 4/)).toBeInTheDocument())
    expect(await db.cycles.count()).toBe(1)
    expect(document.body.textContent).not.toContain('CYCLE COMPLETE')
  })
})

// ─── PT in the DATA group ─────────────────────────────────────────────────────

describe('Settings — PT data', () => {
  const clearPt = () => Promise.all([
    db.ptRoutines.clear(), db.ptExercises.clear(),
    db.ptSessions.clear(), db.ptSetChecks.clear(), db.ptNotes.clear(),
  ])

  const seedPtRun = async () => {
    const routineId = await savePtRoutine(db, {
      name: 'Rehab',
      exercises: [{
        name: 'Wall slide', sets: 1, measure: 'reps', targetReps: 10, resistanceKind: 'none',
      }],
    })
    const exercise = (await getPtRoutine(db, routineId))!.exercises[0]
    await commitPtRun(db, {
      routineId,
      date: new Date(2026, 8, 16),
      checks: [{ ptExerciseId: exercise.id!, setNumber: 1, done: true }],
    })
    return { routineId, exercise }
  }

  beforeEach(async () => {
    await clearPt()
    await Promise.all([
      db.exercises.clear(), db.accessoryTrainingMaxes.clear(),
      db.accessorySets.clear(), db.sessions.clear(), db.lifts.clear(), db.cycles.clear(),
    ])
  })

  afterEach(drain)

  it('offers no PT CSV button before there is any PT history', async () => {
    renderSettings()
    await screen.findByText('EXPORT CSV')
    expect(screen.queryByText('EXPORT PT CSV')).toBeNull()
  })

  it('offers the PT CSV button once a run exists', async () => {
    await seedPtRun()
    renderSettings()
    await screen.findByText('EXPORT PT CSV')
  })

  it('CLEANUP ORPHANS removes PT rows whose session is gone', async () => {
    const { exercise } = await seedPtRun()
    await db.ptSetChecks.add({ sessionId: 9999, ptExerciseId: exercise.id!, setNumber: 1, done: true })
    await db.ptNotes.add({ sessionId: 9999, ptExerciseId: exercise.id!, notes: 'orphan' })

    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CLEANUP'))

    await waitFor(async () => expect(await db.ptNotes.count()).toBe(0))
    // The healthy run is untouched.
    expect(await db.ptSetChecks.count()).toBe(1)
    expect(await db.ptSessions.count()).toBe(1)
  })

  it('counts the PT rows it removed in the toast', async () => {
    const { exercise } = await seedPtRun()
    await db.ptSetChecks.add({ sessionId: 9999, ptExerciseId: exercise.id!, setNumber: 1, done: true })

    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CLEANUP'))

    await waitFor(() => expect(toast()).toMatch(/Removed 1 orphan rows/))
  })

  it('leaves a healthy PT database alone', async () => {
    await seedPtRun()

    renderSettings()
    fireEvent.click(await screen.findByText('CLEANUP ORPHANS'))
    fireEvent.click(await screen.findByText('CLEANUP'))

    await waitFor(() => expect(toast()).toBe('No orphan data found'))
    expect(await db.ptSetChecks.count()).toBe(1)
    expect(await db.ptExercises.count()).toBe(1)
  })
})
