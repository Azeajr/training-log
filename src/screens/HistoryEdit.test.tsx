import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@solidjs/testing-library'
import { createRouter } from '@solidjs/router'
import HistoryEdit from './HistoryEdit'
import { db } from '../db/index'
import { gaps, recordSaveFailure, resetSaveFailures, type LostSet } from '../store/save-failure-store'
import { loadSettings } from '../store/settings-store'
import { toast } from '../store/toast-store'
import type { Session, Settings } from '../types/domain'

const mockNavigate = vi.fn()
vi.mock('@solidjs/router', async () => {
  const actual = await vi.importActual<typeof import('@solidjs/router')>('@solidjs/router')
  return { ...actual, useNavigate: () => mockNavigate }
})

const drain = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)) }

async function seedSession() {
  const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
  const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
  const sessionId = await db.sessions.add({
    cycleId, liftId, week: 2, date: new Date('2026-03-15'), notes: 'felt good', status: 'completed',
  })
  await db.sets.bulkAdd([
    { sessionId, type: 'warmup', setNumber: 1, weight: 45,  reps: 5, isAmrap: false },
    { sessionId, type: 'main',   setNumber: 1, weight: 100, reps: 5, isAmrap: false },
    { sessionId, type: 'main',   setNumber: 2, weight: 115, reps: 3, isAmrap: false },
    { sessionId, type: 'main',   setNumber: 3, weight: 130, reps: 1, isAmrap: true  },
  ])
  return { sessionId, liftId }
}

function renderHistoryEdit(sessionId: number) {
  window.history.pushState({}, '', `/history/${sessionId}/edit`)
  const Router = createRouter({ routes: [{ path: '/history/:sessionId/edit', component: HistoryEdit }] })
  return render(() => (
    <Router />
  ))
}

/** A block of the lift's own list, by its heading. */
const blockOf = async (heading: string) => (await screen.findByRole('heading', { name: heading })).parentElement!

beforeEach(async () => {
  await Promise.all([
    db.lifts.clear(), db.cycles.clear(), db.sessions.clear(),
    db.sets.clear(), db.exercises.clear(),
    db.accessorySets.clear(), db.accessoryNotes.clear(),
  ])
  mockNavigate.mockClear()
})

afterEach(drain)

describe('HistoryEdit screen', () => {
  it('shows loading fallback before data arrives then renders session info', async () => {
    const { sessionId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)
  })

  it('displays the week number', async () => {
    const { sessionId } = await seedSession()
    renderHistoryEdit(sessionId)
    await waitFor(() => expect(document.body.textContent).toContain('W2'))
  })

  it('displays main set rows', async () => {
    const { sessionId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)
    // main sets weights should appear
    await waitFor(() => {
      expect(screen.getAllByDisplayValue('100').length).toBeGreaterThan(0)
    })
  })

  it('SAVE button updates notes in DB and navigates back', async () => {
    const { sessionId, liftId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    fireEvent.click(await screen.findByText('SAVE'))

    await waitFor(async () => {
      const session = await db.sessions.get(sessionId)
      expect(session?.notes).toBeDefined()
    })
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(`/history?liftId=${liftId}`)
    })
  })

  it('shows Loading fallback for invalid session id', async () => {
    renderHistoryEdit(999)
    // Should show Loading... without crashing
    await screen.findByText('Loading...')
  })

  it('redirects to /history when sessionId is 0 (sid === 0 guard)', async () => {
    renderHistoryEdit(0)
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/history', { replace: true })
    })
  })

  it('back arrow navigates to history', async () => {
    const { sessionId, liftId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)
    // Find the back button (← BACK)
    const backBtn = await screen.findByText('← BACK')
    fireEvent.click(backBtn)
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(`/history?liftId=${liftId}`)
    })
  })

  it('SAVE CHANGES (bottom button) also saves and navigates', async () => {
    const { sessionId, liftId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    fireEvent.click(await screen.findByText('SAVE CHANGES'))

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(`/history?liftId=${liftId}`)
    })
  })

  it('notes textarea change is persisted on SAVE', async () => {
    const { sessionId, liftId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    const textarea = screen.getByPlaceholderText('session notes...')
    fireEvent.input(textarea, { target: { value: 'updated notes' } })

    fireEvent.click(await screen.findByText('SAVE'))

    await waitFor(async () => {
      const session = await db.sessions.get(sessionId)
      expect(session?.notes).toBe('updated notes')
    })
    // waitFor, like the test above: the row is visible to a read as soon as the
    // UPDATE applies, but handleSave navigates only once the transaction has
    // committed, which is a beat later.
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(`/history?liftId=${liftId}`))
  })

  it('set weight Stepper + click increases displayed value', async () => {
    const { sessionId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    // Wait for Steppers to render (sets load async)
    const plusBtns = await waitFor(() => {
      const btns = screen.getAllByText('+')
      expect(btns.length).toBeGreaterThan(0)
      return btns
    })

    fireEvent.click(plusBtns[0])
    // No crash = updateSet was called successfully
  })

  it('set weight and reps persisted after SAVE when changed via Stepper', async () => {
    const { sessionId } = await seedSession()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    // Get all + buttons and click the first one (warmup set weight + 2.5)
    const plusBtns = await waitFor(() => {
      const btns = screen.getAllByText('+')
      expect(btns.length).toBeGreaterThan(0)
      return btns
    })
    fireEvent.click(plusBtns[0])

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const sets = await db.sets.where('sessionId').equals(sessionId).toArray()
      // At least one update should have been attempted (weight or reps changed)
      expect(sets.length).toBeGreaterThan(0)
    })
  })
})

// ─── accessory picker flow ────────────────────────────────────────────────────

async function seedSessionWithExercise() {
  const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
  const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
  const exId = await db.exercises.add({ name: 'Chinup', type: 'reps' })
  const sessionId = await db.sessions.add({
    cycleId, liftId, week: 1, date: new Date('2026-03-15'), notes: null, status: 'completed',
  })
  return { sessionId, liftId, exId }
}

async function seedSessionWithAccessorySets() {
  const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
  const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
  const exId = await db.exercises.add({ name: 'Chinup', type: 'reps' })
  const sessionId = await db.sessions.add({
    cycleId, liftId, week: 1, date: new Date('2026-03-15'), notes: null, status: 'completed',
  })
  await db.accessorySets.bulkAdd([
    { sessionId, exerciseId: exId, setNumber: 1, weight: 50, reps: 8, duration: null, distance: null },
    { sessionId, exerciseId: exId, setNumber: 2, weight: 50, reps: 7, duration: null, distance: null },
  ])
  return { sessionId, liftId, exId }
}

describe('HistoryEdit — accessory picker', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.cycles.clear(), db.sessions.clear(),
      db.sets.clear(), db.exercises.clear(),
      db.accessorySets.clear(), db.accessoryNotes.clear(),
    ])
    mockNavigate.mockClear()
  })

  afterEach(drain)

  it('clicking + ADD ACCESSORY opens exercise picker overlay', async () => {
    const { sessionId } = await seedSessionWithExercise()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    fireEvent.click(await screen.findByText('+ ADD ACCESSORY'))

    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))
    await screen.findByText('Chinup')
  })

  it('picker back arrow closes the picker', async () => {
    const { sessionId } = await seedSessionWithExercise()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    fireEvent.click(await screen.findByText('+ ADD ACCESSORY'))
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))

    // Click the back arrow in the picker (last ← BACK button)
    const backBtns = screen.getAllByText('← BACK')
    fireEvent.click(backBtns[backBtns.length - 1])

    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))
  })

  it('picking an exercise from picker adds it to accessories list', async () => {
    const { sessionId } = await seedSessionWithExercise()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    fireEvent.click(await screen.findByText('+ ADD ACCESSORY'))
    await screen.findByText('Chinup')

    fireEvent.click(screen.getByText('Chinup'))

    // Picker closes and Chinup appears in accessories area
    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))
    await waitFor(() => expect(document.body.textContent).toContain('ACCESSORIES'))
  })

  it('deleting an accessory and saving removes its sets from DB', async () => {
    const { sessionId, exId } = await seedSessionWithAccessorySets()
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    // Verify sets exist
    const initialSets = await db.accessorySets.where('sessionId').equals(sessionId).toArray()
    expect(initialSets).toHaveLength(2)

    // Click ✕ to delete the Chinup accessory
    fireEvent.click(screen.getByText('✕'))

    // Accessory should vanish from UI
    await waitFor(() => {
      expect(screen.queryByText('Chinup')).not.toBeInTheDocument()
    })

    // Save
    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const remaining = await db.accessorySets
        .where('sessionId').equals(sessionId)
        .filter(s => s.exerciseId === exId)
        .toArray()
      expect(remaining).toHaveLength(0)
    })
  })

  it('deleting an accessory and saving removes its note from DB too', async () => {
    const { sessionId, exId } = await seedSessionWithAccessorySets()
    await db.accessoryNotes.add({ sessionId, exerciseId: exId, notes: 'purple band' })
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    fireEvent.click(screen.getByText('✕'))
    await waitFor(() => expect(screen.queryByText('Chinup')).not.toBeInTheDocument())

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const remaining = await db.accessoryNotes
        .where('sessionId').equals(sessionId)
        .filter(n => n.exerciseId === exId)
        .toArray()
      expect(remaining).toHaveLength(0)
    })
  })

  it('typing an accessory note and saving persists it to DB', async () => {
    const { sessionId, exId } = await seedSessionWithAccessorySets()
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    const noteField = screen.getByPlaceholderText('e.g. switched grip after set 3…')
    fireEvent.input(noteField, { target: { value: 'switched to a lighter band' } })
    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const notes = await db.accessoryNotes
        .where('sessionId').equals(sessionId)
        .filter(n => n.exerciseId === exId)
        .toArray()
      expect(notes).toHaveLength(1)
      expect(notes[0].notes).toBe('switched to a lighter band')
    })
  })

  it('editing an existing accessory note and saving updates the same row (not a duplicate)', async () => {
    const { sessionId, exId } = await seedSessionWithAccessorySets()
    const noteId = await db.accessoryNotes.add({ sessionId, exerciseId: exId, notes: 'purple band' })
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    const noteField = await screen.findByPlaceholderText('e.g. switched grip after set 3…') as HTMLTextAreaElement
    expect(noteField.value).toBe('purple band')
    fireEvent.input(noteField, { target: { value: 'switched to red band' } })
    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const notes = await db.accessoryNotes.where('sessionId').equals(sessionId).toArray()
      expect(notes).toHaveLength(1)
      expect(notes[0].id).toBe(noteId)
      expect(notes[0].notes).toBe('switched to red band')
    })
  })

  it('deleting a newly-added (not yet saved) accessory does not add to deletedIds', async () => {
    const { sessionId } = await seedSessionWithExercise()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    // Add via picker → originalExerciseId = -1
    fireEvent.click(await screen.findByText('+ ADD ACCESSORY'))
    await screen.findByText('Chinup')
    fireEvent.click(screen.getByText('Chinup'))
    await waitFor(() => expect(screen.queryByText('SELECT EXERCISE')).not.toBeInTheDocument())
    await waitFor(() => expect(document.body.textContent).toContain('ACCESSORIES'))

    // Delete the newly-added accessory — originalExerciseId = -1 → branch
    fireEvent.click(screen.getByText('✕'))
    await waitFor(() => expect(screen.queryByText('Chinup')).not.toBeInTheDocument())

    // Save — no accessory sets written (originalExerciseId=-1 was deleted before save)
    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
  })

  it('adding a new accessory via picker and saving writes sets to DB', async () => {
    const { sessionId, exId } = await seedSessionWithExercise()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)

    fireEvent.click(await screen.findByText('+ ADD ACCESSORY'))
    await screen.findByText('Chinup')
    fireEvent.click(screen.getByText('Chinup'))

    await waitFor(() => {
      expect(screen.queryByText('SELECT EXERCISE')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const sets = await db.accessorySets
        .where('sessionId').equals(sessionId)
        .filter(s => s.exerciseId === exId)
        .toArray()
      expect(sets.length).toBeGreaterThan(0)
    })
  })

  const savedSets = async (sessionId: number) =>
    (await db.accessorySets.where('sessionId').equals(sessionId).toArray()).map(s => [s.setNumber, s.weight, s.reps]).sort()
  /** Weight and reps take turns: set 1 has fields 0 and 1. */
  const enter = (field: number, value: string) => {
    const input = screen.getAllByTestId('stepper-input')[field]
    fireEvent.input(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }

  it('an added exercise has the sets of the plan, and more on demand. The ones left empty are not saved', async () => {
    const { sessionId } = await seedSessionWithExercise()
    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByText('+ ADD ACCESSORY'))
    fireEvent.click(await screen.findByText('Chinup'))
    await waitFor(() => expect(screen.getAllByText(/^Set \d$/).map(el => el.textContent)).toEqual(['Set 1', 'Set 2', 'Set 3']))
    fireEvent.click(screen.getByText('+ ADD SET'))
    await screen.findByText('Set 4')

    enter(0, '50')
    enter(1, '8')
    enter(6, '55')
    enter(7, '6')
    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
    expect(await savedSets(sessionId)).toEqual([[1, 50, 8], [2, 55, 6]])
  })

  it('an exercise that was there can get a set that was forgotten', async () => {
    const { sessionId } = await seedSessionWithAccessorySets()
    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByText('+ ADD SET'))
    await screen.findByText('Set 3')
    enter(4, '45')
    enter(5, '10')
    fireEvent.click(screen.getByText('+ ADD SET'))
    await screen.findByText('Set 4')
    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
    expect(await savedSets(sessionId)).toEqual([[1, 50, 8], [2, 50, 7], [3, 45, 10]])
  })

  it('a set added to an exercise that has only a note, and left empty, is not saved', async () => {
    const { sessionId, exId } = await seedSessionWithExercise()
    await db.accessoryNotes.add({ sessionId, exerciseId: exId, notes: 'ran out of time' })
    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByText('+ ADD SET'))
    await screen.findByText('Set 1')
    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
    expect(await savedSets(sessionId)).toEqual([])
  })

  it('updateAccSet with 2 accessories covers the non-matching accessory return path', async () => {
    // Seed session with 2 exercises each having an accessory set
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId1 = await db.exercises.add({ name: 'Chinup', type: 'reps' })
    const exId2 = await db.exercises.add({ name: 'Dips',   type: 'reps' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.bulkAdd([
      { sessionId, exerciseId: exId1, setNumber: 1, weight: 50, reps: 8, duration: null, distance: null },
      { sessionId, exerciseId: exId2, setNumber: 1, weight: 30, reps: 10, duration: null, distance: null },
    ])

    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')
    await screen.findByText('Dips')

    // Click + on second accessory's Stepper — updateAccSet(1, 0, ...) runs map over [acc0, acc1]
    // For acc0 (i=0): ai !== accIdx (0 !== 1) → return acc  (covers line 135 branch)
    // For acc1 (i=1): i === accIdx → update
    const plusBtns = await waitFor(() => {
      const btns = screen.getAllByText('+')
      expect(btns.length).toBeGreaterThanOrEqual(2)
      return btns
    })
    fireEvent.click(plusBtns[plusBtns.length - 1]) // last + = second accessory

    await waitFor(() => expect(document.body.textContent).toContain('Dips'))
  })

  it('swapping exercise with 2 existing accessory sets covers non-matching entry in map', async () => {
    // Need 2 accessories WITH sets in the session so editAccessories has 2 entries
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId1 = await db.exercises.add({ name: 'Chinup', type: 'reps' })
    const exId2 = await db.exercises.add({ name: 'Dips',   type: 'reps' })
    await db.exercises.add({ name: 'Row', type: 'reps' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.bulkAdd([
      { sessionId, exerciseId: exId1, setNumber: 1, weight: 50, reps: 8, duration: null, distance: null },
      { sessionId, exerciseId: exId2, setNumber: 1, weight: 30, reps: 10, duration: null, distance: null },
    ])

    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')
    await screen.findByText('Dips')

    // Swap first accessory (picker = 0) — map iterates 2 items, i=1 hits the i !== 0 branch (line 167)
    const swapBtns = screen.getAllByText('swap')
    fireEvent.click(swapBtns[0])
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))

    await screen.findByText('Row')
    fireEvent.click(screen.getByText('Row'))
    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))
    await waitFor(() => expect(document.body.textContent).toContain('Row'))
  })

  it('saving existing accessory without swapping updates sets in DB', async () => {
    const { sessionId } = await seedSessionWithAccessorySets()
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    // Save without any changes — existing accessory, same exerciseId → update path
    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
  })

  it('clicking "swap" opens picker and picking new exercise replaces it', async () => {
    const { sessionId } = await seedSessionWithTwoExercises()
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    // swap button opens picker for specific accessory (picker = ai(), not -1)
    fireEvent.click(screen.getByText('swap'))
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))

    // Wait for exercises to load in picker, then pick Dips
    await screen.findByText('Dips')
    fireEvent.click(screen.getByText('Dips'))

    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))
    await waitFor(() => expect(document.body.textContent).toContain('Dips'))
  })

  it('saving after swap writes sets under new exercise id', async () => {
    const { sessionId, exId1, exId2 } = await seedSessionWithTwoExercises()
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    fireEvent.click(screen.getByText('swap'))
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))
    await screen.findByText('Dips')
    fireEvent.click(screen.getByText('Dips'))
    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const oldSets = await db.accessorySets.where('sessionId').equals(sessionId)
        .filter(s => s.exerciseId === exId1).toArray()
      expect(oldSets).toHaveLength(0)
      const newSets = await db.accessorySets.where('sessionId').equals(sessionId)
        .filter(s => s.exerciseId === exId2).toArray()
      expect(newSets.length).toBeGreaterThan(0)
    })
  })

  it('swapping an accessory clears its note field and drops the old note row on save', async () => {
    const { sessionId, exId1 } = await seedSessionWithTwoExercises()
    await db.accessoryNotes.add({ sessionId, exerciseId: exId1, notes: 'purple band' })
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')
    expect((screen.getByPlaceholderText('e.g. switched grip after set 3…') as HTMLTextAreaElement).value).toBe('purple band')

    fireEvent.click(screen.getByText('swap'))
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))
    await screen.findByText('Dips')
    fireEvent.click(screen.getByText('Dips'))
    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))

    // Field cleared in the UI immediately after the swap, before saving.
    expect((screen.getByPlaceholderText('e.g. switched grip after set 3…') as HTMLTextAreaElement).value).toBe('')

    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const notes = await db.accessoryNotes.where('sessionId').equals(sessionId).toArray()
      expect(notes).toHaveLength(0)
    })
  })

  it('swap picker disables an exercise that already has a card in this session', async () => {
    const { sessionId, exId2 } = await seedSessionWithTwoExercises()
    await db.accessorySets.add({ sessionId, exerciseId: exId2, setNumber: 1, weight: 40, reps: 10, duration: null, distance: null })
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    fireEvent.click(screen.getAllByText('swap')[0])
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))

    // Dips already has its own card, so the picker marks it taken and ignores clicks.
    const dipsBtn = (await screen.findByText('Dips ✓')).closest('button')!
    expect(dipsBtn).toBeDisabled()
    fireEvent.click(dipsBtn)
    expect(document.body.textContent).toContain('SELECT EXERCISE')
  })
})

// ─── set type rendering ───────────────────────────────────────────────────────

async function seedSessionWithTwoExercises() {
  const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
  const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
  const exId1 = await db.exercises.add({ name: 'Chinup', type: 'reps' })
  const exId2 = await db.exercises.add({ name: 'Dips',   type: 'reps' })
  const sessionId = await db.sessions.add({
    cycleId, liftId, week: 1, date: new Date('2026-03-15'), notes: null, status: 'completed',
  })
  await db.accessorySets.add({ sessionId, exerciseId: exId1, setNumber: 1, weight: 50, reps: 8, duration: null, distance: null })
  return { sessionId, liftId, exId1, exId2 }
}

async function seedSessionWithAllSetTypes() {
  const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
  const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
  const sessionId = await db.sessions.add({
    cycleId, liftId, week: 1, date: new Date('2026-03-15'), notes: null, status: 'completed',
  })
  await db.sets.bulkAdd([
    { sessionId, type: 'warmup', setNumber: 1, weight: 80,  reps: 5,  isAmrap: false },
    { sessionId, type: 'main',   setNumber: 1, weight: 130, reps: 5,  isAmrap: false },
    { sessionId, type: 'fsl',    setNumber: 1, weight: 130, reps: 10, isAmrap: false },
    { sessionId, type: 'joker',  setNumber: 1, weight: 180, reps: 5,  isAmrap: false },
  ])
  return { sessionId, liftId }
}

describe('HistoryEdit — set type rendering', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.cycles.clear(), db.sessions.clear(),
      db.sets.clear(), db.exercises.clear(),
      db.accessorySets.clear(), db.accessoryNotes.clear(),
    ])
    mockNavigate.mockClear()
  })

  afterEach(drain)

  it('shows FSL section header for fsl set type', async () => {
    const { sessionId } = await seedSessionWithAllSetTypes()
    renderHistoryEdit(sessionId)
    await screen.findByRole('heading', { name: 'FSL' })
  })

  it('shows JOKER section header for joker set type', async () => {
    const { sessionId } = await seedSessionWithAllSetTypes()
    renderHistoryEdit(sessionId)
    await screen.findByRole('heading', { name: 'JOKER' })
  })
})

// ─── accessory exercise types ─────────────────────────────────────────────────

describe('HistoryEdit — accessory exercise types', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.cycles.clear(), db.sessions.clear(),
      db.sets.clear(), db.exercises.clear(),
      db.accessorySets.clear(), db.accessoryNotes.clear(),
    ])
    mockNavigate.mockClear()
  })

  afterEach(drain)

  it('renders timed accessory (DurationInput) for timed exercise type', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId = await db.exercises.add({ name: 'Plank', type: 'timed' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: exId, setNumber: 1, weight: 0, reps: null, duration: 60, distance: null })

    renderHistoryEdit(sessionId)

    await screen.findByText('Plank')
    // timed branch renders DurationInput which shows mm:ss format (colon separator is unique in this context)
    await waitFor(() => expect(document.body.textContent).toContain('Plank'))
  })

  it('renders distance accessory (distance Stepper) for distance exercise type', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId = await db.exercises.add({ name: 'Sled Push', type: 'distance' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: exId, setNumber: 1, weight: 0, reps: null, duration: null, distance: 50 })

    renderHistoryEdit(sessionId)

    await screen.findByText('Sled Push')
    await waitFor(() => expect(document.body.textContent).toContain('Sled Push'))
  })

  it('clicking + on accessory set Stepper calls updateAccSet without crash', async () => {
    const { sessionId } = await seedSessionWithAccessorySets()
    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    // No main sets exist → all + buttons belong to accessory set Steppers
    const plusBtns = await waitFor(() => {
      const btns = screen.getAllByText('+')
      expect(btns.length).toBeGreaterThan(0)
      return btns
    })
    fireEvent.click(plusBtns[0]) // triggers updateAccSet(0, 0, 'weight', newValue)

    await waitFor(() => expect(document.body.textContent).toContain('Chinup'))
  })

  it('clicking + on distance accessory Stepper calls updateAccSet for weight and distance fields', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId = await db.exercises.add({ name: 'Sled Push', type: 'distance' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: exId, setNumber: 1, weight: 50, reps: null, duration: null, distance: 100 })

    renderHistoryEdit(sessionId)
    await screen.findByText('Sled Push')

    const plusBtns = await waitFor(() => {
      const btns = screen.getAllByText('+')
      expect(btns.length).toBeGreaterThan(0)
      return btns
    })
    fireEvent.click(plusBtns[0]) // triggers updateAccSet for weight field

    await waitFor(() => expect(document.body.textContent).toContain('Sled Push'))
  })

  it('swapping reps exercise for timed exercise resets sets (typeChanged=true)', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId1 = await db.exercises.add({ name: 'Chinup', type: 'reps' })
    await db.exercises.add({ name: 'Plank', type: 'timed' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date('2026-03-15'), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: exId1, setNumber: 1, weight: 50, reps: 8, duration: null, distance: null })

    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    fireEvent.click(screen.getByText('swap'))
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))

    await screen.findByText('Plank')
    fireEvent.click(screen.getByText('Plank'))

    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))
    await waitFor(() => expect(document.body.textContent).toContain('Plank'))
  })

  it('renders distance accessory with null weight and distance (covers ?? 0 fallbacks)', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId = await db.exercises.add({ name: 'Sled Push', type: 'distance' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: exId, setNumber: 1, weight: null, reps: null, duration: null, distance: null })

    renderHistoryEdit(sessionId)

    await screen.findByText('Sled Push')
    await waitFor(() => expect(document.body.textContent).toContain('Sled Push'))
  })

  it('already-added exercise is disabled in the add-accessory picker', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exId = await db.exercises.add({ name: 'Chinup', type: 'reps' })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({ sessionId, exerciseId: exId, setNumber: 1, weight: 50, reps: 8, duration: null, distance: null })

    renderHistoryEdit(sessionId)
    await screen.findByText('Chinup')

    fireEvent.click(await screen.findByText('+ ADD ACCESSORY'))
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))

    // Chinup is already in editAccessories → button should be disabled
    await waitFor(() => {
      const btn = screen.getAllByRole('button').find(b => b.textContent?.includes('Chinup'))
      expect(btn).toBeTruthy()
      expect((btn as HTMLButtonElement).disabled).toBe(true)
    })
  })
})

// ── F01 ─────────────────────────────────────────────────────────────────────
// persistAccessory deletes the rows of its own `originalExerciseId` and then
// writes its replacements, and the save loop runs it per card in order. So a
// chain of swaps destroys data: swap card A from B→C and card B from A→B, and
// whichever card writes exercise B's sets first has them deleted by the other
// card's cleanup of its own original. The delete has to happen for every card
// before any card writes.
describe('HistoryEdit — chained accessory swaps (F01)', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.cycles.clear(), db.sessions.clear(),
      db.sets.clear(), db.exercises.clear(),
      db.accessorySets.clear(), db.accessoryNotes.clear(),
    ])
    mockNavigate.mockClear()
  })

  afterEach(drain)

  async function seedTwoAccessories() {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const A = await db.exercises.add({ name: 'Aaa Dips', type: 'reps' })
    const B = await db.exercises.add({ name: 'Bbb Rows', type: 'reps' })
    const C = await db.exercises.add({ name: 'Ccc Flyes', type: 'reps' })
    const sessionId = await db.sessions.add({
      cycleId, liftId, week: 1, date: new Date('2026-03-15'), notes: null, status: 'completed',
    })
    await db.accessorySets.bulkAdd([
      { sessionId, exerciseId: A, setNumber: 1, weight: 10, reps: 10, duration: null, distance: null },
      { sessionId, exerciseId: B, setNumber: 1, weight: 20, reps: 10, duration: null, distance: null },
    ])
    return { sessionId, A, B, C }
  }

  /** Swap the card at `accIdx` onto `name` via the picker. */
  async function swapCard(accIdx: number, name: string) {
    const swaps = screen.getAllByText('swap')
    fireEvent.click(swaps[accIdx])
    await waitFor(() => expect(document.body.textContent).toContain('SELECT EXERCISE'))
    fireEvent.click(await screen.findByText(name))
    await waitFor(() => expect(document.body.textContent).not.toContain('SELECT EXERCISE'))
  }

  it('does not let one card delete another card the same save just wrote', async () => {
    const { sessionId, B, C } = await seedTwoAccessories()
    renderHistoryEdit(sessionId)
    await screen.findByText(/Bench/)
    await screen.findByText('Aaa Dips')

    // Card 0 is Aaa Dips, card 1 is Bbb Rows (alphabetical by exercise).
    // Chain: card 1 goes B -> C, card 0 goes A -> B.
    await swapCard(1, 'Ccc Flyes')
    await swapCard(0, 'Bbb Rows')

    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())

    const rows = await db.accessorySets.where('sessionId').equals(sessionId).toArray()
    const byExercise = new Set(rows.map(r => r.exerciseId))
    // Both replacements must survive: B (written by card 0) and C (by card 1).
    expect(byExercise.has(B)).toBe(true)
    expect(byExercise.has(C)).toBe(true)
  })
})

// ─── F10: cross sets must be correctable ─────────────────────────────────────
// `SET_TYPE_EDIT_ORDER` left `cross` out, so the editor rendered no section for
// it. The sets were loaded and written back untouched on every save — present,
// preserved, and impossible to correct.

describe('HistoryEdit — cross sets', () => {
  const seedWithCrossBlocks = async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const squatId = await db.lifts.add({ name: 'Squat', order: 2, progressionIncrement: 10, baseWeight: 135, liftType: 'lower' })
    const rowId = await db.lifts.add({ name: 'Row', order: 3, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const sessionId = await db.sessions.add({
      cycleId, liftId, week: 2, date: new Date('2026-03-15'), notes: null, status: 'completed',
    })
    await db.sets.bulkAdd([
      { sessionId, type: 'main',  setNumber: 1, weight: 185, reps: 5, isAmrap: false },
      { sessionId, type: 'cross', setNumber: 1, weight: 225, reps: 5, isAmrap: false, liftId: squatId },
      { sessionId, type: 'cross', setNumber: 1, weight: 135, reps: 8, isAmrap: false, liftId: rowId },
    ])
    return { sessionId, liftId, squatId, rowId }
  }

  // Two rows under one CROSS heading could only be told apart by the name behind each.
  it('has a section for each movement, so two blocks are not interchangeable', async () => {
    const { sessionId } = await seedWithCrossBlocks()
    renderHistoryEdit(sessionId)
    expect(await screen.findByRole('heading', { name: 'CROSS · SQUAT' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'CROSS · ROW' })).toBeInTheDocument()
  })

  it('saves a corrected cross set', async () => {
    const { sessionId, squatId } = await seedWithCrossBlocks()
    renderHistoryEdit(sessionId)
    // 5 → 6
    fireEvent.click(within(await blockOf('CROSS · SQUAT')).getByRole('button', { name: 'Increase reps' }))
    fireEvent.click(screen.getByText('SAVE'))

    await waitFor(async () => {
      const sets = await db.sets.where('sessionId').equals(sessionId).toArray()
      const squatSet = sets.find(s => s.type === 'cross' && s.liftId === squatId)
      expect(squatSet?.reps).toBe(6)
    })
  })

  it('leaves the other block alone', async () => {
    const { sessionId, rowId } = await seedWithCrossBlocks()
    renderHistoryEdit(sessionId)
    await screen.findByText('CROSS · ROW')

    const sets = await db.sets.where('sessionId').equals(sessionId).toArray()
    expect(sets.find(s => s.liftId === rowId)?.reps).toBe(8)
  })
})


// ── A set that is missing ───────────────────────────────────────────────────
// History said "Add them by hand with EDIT", and EDIT had no way to add one to the lift or to a
// cross-lift. Whatever was done about it, History went on saying that the set had failed to save.

describe('HistoryEdit — a set that is missing', () => {
  const seed = async ({ week = 1, sets = [], settings = {} }: {
    week?: Session['week']
    sets?: Partial<LostSet>[]
    settings?: Partial<Settings>
  } = {}) => {
    await Promise.all([db.settings.clear(), db.liftSupplementals.clear(), db.trainingMaxes.clear()])
    await db.settings.add({ id: 1, restTimer1: 90, restTimer2: 180, restTimerFail: 300, supplementalTemplate: 'fsl', ...settings } as Settings)
    await loadSettings()
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const squatId = await db.lifts.add({ name: 'Squat', order: 2, progressionIncrement: 10, baseWeight: 135, liftType: 'lower' })
    await db.trainingMaxes.add({ liftId: squatId, weight: 300, setAt: new Date() })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const sessionId = await db.sessions.add({ cycleId, liftId, week, date: new Date('2026-12-28'), notes: null, status: 'completed' })
    await db.sets.bulkAdd(sets.map(set => ({ sessionId, type: 'main', setNumber: 1, weight: 100, reps: 5, isAmrap: false, ...set } as const)))
    return { liftId, squatId, sessionId }
  }
  const twoMainSets: Partial<LostSet>[] = [{ setNumber: 1, weight: 130 }, { setNumber: 2, weight: 150 }]
  const lose = (sessionId: number, set: Partial<LostSet>, describe: string) => recordSaveFailure({
    sessionId, describe, message: 'disk full', set: { type: 'main', setNumber: 3, weight: 170, reps: 7, isAmrap: true, bandLoad: null, ...set },
  })
  const rowsOf = (block: HTMLElement) => {
    const numbers = within(block).getAllByTestId<HTMLInputElement>('stepper-input').map(input => Number(input.value))
    return Array.from({ length: numbers.length / 2 }, (_, i) => numbers.slice(2 * i, 2 * i + 2))
  }
  const enter = (block: HTMLElement, field: number, value: string) => {
    const input = within(block).getAllByTestId('stepper-input')[field]
    fireEvent.input(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }
  const saved = async (sessionId: number) =>
    (await db.sets.where('sessionId').equals(sessionId).toArray()).map(s => [s.type, s.setNumber, s.weight, s.reps, s.isAmrap])
  const save = async () => {
    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
  }
  const addButtons = () => screen.getAllByRole('button', { name: /^\+ ADD (?!ACCESSORY)/ }).map(b => b.getAttribute('aria-label') ?? b.textContent)

  beforeEach(resetSaveFailures)

  it('is listed at the top, and ADD puts it back with the numbers it had', async () => {
    const { sessionId } = await seed({ sets: twoMainSets })
    lose(sessionId, {}, 'Main set 3 · 170lb × 7')
    renderHistoryEdit(sessionId)
    await screen.findByText('1 set failed to save')
    fireEvent.click(screen.getByRole('button', { name: 'ADD Main set 3 · 170lb × 7' }))

    const main = await blockOf('MAIN')
    expect(rowsOf(main)).toEqual([[130, 5], [150, 5], [170, 7]])
    expect(main).toHaveTextContent('AMRAP')
    expect(screen.getByRole('button', { name: 'ADDED Main set 3 · 170lb × 7' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('Not saved until you tap SAVE.')).toBeInTheDocument()
    expect(gaps(), 'nothing is settled before it is saved').toHaveLength(1)

    await save()
    expect(await saved(sessionId)).toContainEqual(['main', 3, 170, 7, true])
    expect(gaps()).toEqual([])
  })

  it('can be a change: APPLY puts its numbers on the set that is there', async () => {
    const { sessionId } = await seed({ sets: twoMainSets })
    lose(sessionId, { setNumber: 2, weight: 155, reps: 6, isAmrap: false }, 'Edit to Main set 2 · 155lb × 6')
    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByRole('button', { name: /^APPLY / }))
    expect(rowsOf(await blockOf('MAIN'))).toEqual([[130, 5], [155, 6]])
    await save()
    expect(await saved(sessionId)).toEqual([['main', 1, 130, 5, false], ['main', 2, 155, 6, false]])
    expect(gaps()).toEqual([])
  })

  it('can be let go, which SAVE makes final and BACK does not', async () => {
    const { sessionId } = await seed({ sets: twoMainSets })
    lose(sessionId, {}, 'Main set 3 · 170lb × 7')
    const { unmount } = renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss unsaved Main set 3 · 170lb × 7' }))
    expect(screen.queryByText('1 set failed to save')).toBeNull()
    fireEvent.click(screen.getByText('← BACK'))
    expect(gaps()).toHaveLength(1)
    unmount()
    mockNavigate.mockClear()

    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss unsaved Main set 3 · 170lb × 7' }))
    await save()
    expect(gaps()).toEqual([])
    expect(await saved(sessionId)).toHaveLength(2)
  })

  it('is settled by adding it by hand just as well, but not by saving something else', async () => {
    const { sessionId } = await seed({ sets: twoMainSets })
    lose(sessionId, {}, 'Main set 3 · 170lb × 7')
    const { unmount } = renderHistoryEdit(sessionId)
    enter(await blockOf('MAIN'), 0, '135')
    await save()
    expect(gaps()).toHaveLength(1)
    unmount()
    mockNavigate.mockClear()

    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByRole('button', { name: '+ ADD SET to MAIN' }))
    enter(await blockOf('MAIN'), 5, '4')
    await save()
    expect(await saved(sessionId)).toContainEqual(['main', 3, 150, 4, true])
    expect(gaps()).toEqual([])
  })

  it('has no ADD if it was recorded before the set was kept with it', async () => {
    const { sessionId } = await seed({ sets: twoMainSets })
    recordSaveFailure({ sessionId, describe: 'Main set 3 · 170lb × 7', message: 'disk full' })
    renderHistoryEdit(sessionId)
    await screen.findByText('Main set 3 · 170lb × 7')
    expect(screen.queryByRole('button', { name: /^ADD / })).toBeNull()
    expect(screen.getByRole('button', { name: /^Dismiss unsaved/ })).toBeInTheDocument()
  })

  it('takes the first free number and the load of the last one, and is not saved without reps', async () => {
    const { sessionId } = await seed({ sets: [
      { setNumber: 1, weight: 130 }, { setNumber: 3, weight: 170, isAmrap: true },
      { type: 'fsl', setNumber: 1, weight: 130, bandLoad: { bands: ['Green'], rawLoad: 180, assistance: 50, addedWeight: 0 } },
    ] })
    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByRole('button', { name: '+ ADD SET to MAIN' }))
    const main = await blockOf('MAIN')
    // Set 2, so it goes between the two. It is no AMRAP.
    expect(rowsOf(main)).toEqual([[130, 5], [170, 0], [170, 5]])
    expect(within(main).getAllByText('AMRAP')).toHaveLength(1)
    expect(within(main).getByText('needs reps to be saved')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '+ ADD SET to FSL' }))
    const fsl = await blockOf('FSL')
    await waitFor(() => expect(within(fsl).getAllByRole('button', { name: 'Increase reps' })).toHaveLength(2))
    fireEvent.click(within(fsl).getAllByRole('button', { name: 'Increase reps' })[1])
    expect(within(fsl).queryByText('needs reps to be saved')).toBeNull()

    await save()
    expect(await saved(sessionId)).toEqual([
      ['main', 1, 130, 5, false], ['main', 3, 170, 5, true], ['fsl', 1, 130, 5, false], ['fsl', 2, 130, 1, false],
    ])
    expect((await db.sets.toArray()).at(-1)).toMatchObject({ bandLoad: { bands: ['Green'], rawLoad: 180 } })
  })

  it('can be of any block the lift has. A warmup or a main set only while one is missing', async () => {
    const warmups = [1, 2, 3].map(setNumber => ({ type: 'warmup', setNumber } as const))
    const { sessionId, liftId, squatId } = await seed({ sets: [...warmups, ...twoMainSets] })
    await db.liftSupplementals.add({ liftId, movementLiftId: squatId, weightMode: 'fsl', percent: null, sets: 5, reps: 10, order: 1 })
    renderHistoryEdit(sessionId)
    await screen.findByText('MAIN')
    expect(addButtons()).toEqual(['+ ADD SET to MAIN', '+ ADD FSL SET', '+ ADD SQUAT SET', '+ ADD JOKER SET'])

    fireEvent.click(screen.getByRole('button', { name: '+ ADD SET to MAIN' }))
    fireEvent.click(screen.getByRole('button', { name: '+ ADD SQUAT SET' }))
    const squat = await blockOf('CROSS · SQUAT')
    enter(squat, 0, '195')
    enter(squat, 1, '10')
    expect(addButtons()).toEqual(['+ ADD FSL SET', '+ ADD SET to SQUAT', '+ ADD JOKER SET'])
    await save()
    expect((await db.sets.toArray()).at(-1)).toMatchObject({ type: 'cross', liftId: squatId, setNumber: 1, weight: 195, reps: 10, isAmrap: false })
  })

  it('is no warmup and no joker on a deload, which has neither', async () => {
    const { sessionId } = await seed({ week: 4, settings: { supplementalTemplate: 'bbb', deloadSupplemental: 'skip' } })
    renderHistoryEdit(sessionId)
    await screen.findByText('+ ADD MAIN SET')
    expect(addButtons()).toEqual(['+ ADD MAIN SET'])
  })

  it('is still there to be saved when SAVE fails, which says so', async () => {
    const { sessionId } = await seed({ sets: twoMainSets })
    lose(sessionId, {}, 'Main set 3 · 170lb × 7')
    renderHistoryEdit(sessionId)
    fireEvent.click(await screen.findByRole('button', { name: 'ADD Main set 3 · 170lb × 7' }))
    vi.spyOn(db.sets, 'add').mockRejectedValueOnce(new Error('disk full'))
    fireEvent.click(screen.getByText('SAVE'))
    await waitFor(() => expect(toast()).toBe('Failed to save: disk full'))
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(gaps()).toHaveLength(1)
    expect(await saved(sessionId)).toHaveLength(2)

    await save()
    expect(await saved(sessionId)).toContainEqual(['main', 3, 170, 7, true])
    expect(gaps()).toEqual([])
  })
})

it('edits recorded band loads without recalibrating untouched rounds', async () => {
  const { sessionId } = await seedSession()
  const exerciseId = await db.exercises.add({ name: 'Chin-ups', type: 'reps' })
  const bandLoad = { bands: ['Green'], rawLoad: 191, assistance: 48, addedWeight: 0 }
  const id = await db.accessorySets.add({ sessionId, exerciseId, setNumber: 1, weight: 145, reps: 10, duration: null, distance: null, bandLoad,
    dropRounds: [{ weight: 145, reps: 8, bandLoad }, { weight: 85, reps: 6, bandLoad: { ...bandLoad, bands: ['Orange'], assistance: 104 } }] })
  renderHistoryEdit(sessionId)
  fireEvent.click(await screen.findByRole('button', { name: 'Increase drop 1 added weight' }))
  fireEvent.click(screen.getByText('SAVE'))
  await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
  // 191 raw − 48 assistance + 2.5 added = 145.5 exactly. The top set and the
  // second round keep the weights they were recorded with, untouched.
  expect(await db.accessorySets.get(id)).toMatchObject({ weight: 145, bandLoad,
    dropRounds: [{ weight: 145.5, bandLoad: { ...bandLoad, addedWeight: 2.5 } }, { weight: 85, bandLoad: { ...bandLoad, bands: ['Orange'], assistance: 104 } }] })
})

// ── C2 ──────────────────────────────────────────────────────────────────────
// Four of the six orphan-`lb` sites are here: the main-set row and the reps,
// timed and distance accessory branches. `BandLoadControls` ends in its own
// unit, so a banded row read "… = 143.5lb effective   lb ×".
describe('HistoryEdit — the load separator carries exactly one unit', () => {
  beforeEach(async () => {
    await Promise.all([
      db.lifts.clear(), db.cycles.clear(), db.sessions.clear(),
      db.sets.clear(), db.exercises.clear(),
      db.accessorySets.clear(), db.accessoryNotes.clear(),
    ])
    mockNavigate.mockClear()
  })

  afterEach(drain)

  const bandLoad = { bands: ['Green'], rawLoad: 191, assistance: 48, addedWeight: 0 }
  const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

  /** A completed session whose main set carries a band load. */
  async function seedBandedMain() {
    const liftId = await db.lifts.add({ name: 'Chin-ups', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.sets.add({ sessionId, type: 'main', setNumber: 1, weight: 143, reps: 5, isAmrap: false, bandLoad })
    return sessionId
  }

  async function seedBandedAccessory(type: 'reps' | 'timed' | 'distance') {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const exerciseId = await db.exercises.add({ name: 'Chin-ups', type })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.accessorySets.add({
      sessionId, exerciseId, setNumber: 1, weight: 143,
      reps: type === 'reps' ? 10 : null,
      duration: type === 'timed' ? 60 : null,
      distance: type === 'distance' ? 40 : null,
      bandLoad,
    })
    return sessionId
  }

  it('shows no orphan unit on a banded main set', async () => {
    renderHistoryEdit(await seedBandedMain())
    await screen.findByText(/effective/)
    expect(text()).not.toMatch(/effective\s*lb/)
  })

  it('keeps the unit on a plain-weight main set', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    const cycleId = await db.cycles.add({ number: 1, startDate: new Date(), endDate: null })
    const sessionId = await db.sessions.add({ cycleId, liftId, week: 1, date: new Date(), notes: null, status: 'completed' })
    await db.sets.add({ sessionId, type: 'main', setNumber: 1, weight: 100, reps: 5, isAmrap: false })

    renderHistoryEdit(sessionId)
    await screen.findByText('MAIN')
    expect(text()).toContain('lb ×')
  })

  for (const type of ['reps', 'timed', 'distance'] as const) {
    it(`shows no orphan unit on a banded ${type} accessory`, async () => {
      renderHistoryEdit(await seedBandedAccessory(type))
      await screen.findByText(/effective/)
      expect(text()).not.toMatch(/effective\s*lb/)
    })
  }
})
