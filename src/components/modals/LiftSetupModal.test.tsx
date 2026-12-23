// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library'
import { db } from '../../db/index'
import { __resetForTest } from '../../db/sqlite-client'
import LiftSetupModal from './LiftSetupModal'
import { patchSettings } from '../../store/settings-store'

beforeEach(async () => { await __resetForTest() })
afterEach(() => vi.restoreAllMocks())

// ── F49 ─────────────────────────────────────────────────────────────────────
// The modal rendered fully interactive before load() resolved, and load() then
// wrote over whatever the user had touched: plateMode and implementBase are
// seeded with defaults ('paired', settings.barWeight) at setup, and for an
// existing lift load() replaces them after an awaited query. Tapping NONE
// before the query settled showed `none`, then flipped back to `paired` on its
// own. The same await also means a lift stored as `none` displays the WRONG
// equipment mode until load() lands.
describe('LiftSetupModal load race (F49)', () => {
  const seedLift = () =>
    db.lifts.add({
      name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95,
      liftType: 'upper', plateMode: 'none',
    } as never)

  it('does not accept edits to equipment before the stored values arrive', async () => {
    const liftId = await seedLift()
    render(() => <LiftSetupModal liftId={liftId} onCommit={() => {}} onCancel={() => {}} />)

    // Before load settles the displayed mode is a default, not this lift's.
    // Nothing here may be edited into, or load() will silently undo it.
    const chips = screen.getAllByRole('radio', { name: /PER SIDE|TOTAL|NONE/i })
    expect(chips.length).toBeGreaterThan(0)
    for (const chip of chips) expect(chip).toHaveAttribute('aria-disabled', 'true')
  })

  it('shows the stored equipment mode once loaded, and is editable then', async () => {
    const liftId = await seedLift()
    render(() => <LiftSetupModal liftId={liftId} onCommit={() => {}} onCancel={() => {}} />)

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: /^NONE$/i })).not.toHaveAttribute('aria-disabled')
    })
    // Stored as 'none', so the base-weight stepper is withheld.
    expect(screen.queryByText('base lb')).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: /^PER SIDE$/i }))
    await waitFor(() => expect(screen.getByText('base lb')).toBeInTheDocument())
  })

  it('does not revert a choice made after loading', async () => {
    const liftId = await seedLift()
    render(() => <LiftSetupModal liftId={liftId} onCommit={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: /^NONE$/i })).not.toHaveAttribute('aria-disabled')
    })

    fireEvent.click(screen.getByRole('radio', { name: /^TOTAL$/i }))
    await new Promise(r => setTimeout(r, 30))
    expect(screen.getByText('base lb')).toBeInTheDocument()
  })
})

// ── F50 ─────────────────────────────────────────────────────────────────────
// `handleCommit` had a try/finally and no catch, and its button called it as
// `void handleCommit()`. A rejected transaction was therefore discarded
// entirely: `onCommit` never fired, SAVING… reverted to SAVE, the dialog stayed
// open, and nothing in it said anything had gone wrong. The user sees a dialog
// that simply refused to close.
describe('LiftSetupModal — a rejected commit (F50)', () => {
  const seedLift = () =>
    db.lifts.add({
      name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95,
      liftType: 'upper', plateMode: 'paired',
    } as never)

  const openLoaded = async () => {
    const liftId = await seedLift()
    const onCommit = vi.fn()
    render(() => <LiftSetupModal liftId={liftId} onCommit={onCommit} onCancel={() => {}} />)
    await waitFor(() => expect(screen.getByRole('radio', { name: /^NONE$/i })).not.toHaveAttribute('aria-disabled'))
    return { onCommit }
  }

  it('says the save failed instead of silently refusing to close', async () => {
    const { onCommit } = await openLoaded()
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('SQLITE_IOERR'))

    fireEvent.click(screen.getByText('DONE'))

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(document.body.textContent).toContain('SQLITE_IOERR')
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('keeps the buffered edits so the work is not lost', async () => {
    await openLoaded()
    fireEvent.click(screen.getByRole('radio', { name: /^TOTAL$/i }))
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('SQLITE_IOERR'))

    fireEvent.click(screen.getByText('DONE'))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())

    // The dialog is still the user's dialog, with their choice intact.
    expect(screen.getByText('base lb')).toBeInTheDocument()
  })

  it('lets the user try again once the failure clears', async () => {
    const { onCommit } = await openLoaded()
    const spy = vi.spyOn(db, 'transaction')
    spy.mockRejectedValueOnce(new Error('SQLITE_IOERR'))

    fireEvent.click(screen.getByText('DONE'))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())

    spy.mockRestore()
    fireEvent.click(screen.getByText('DONE'))
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('re-enables the button — a stuck SAVING… is its own dead end', async () => {
    await openLoaded()
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('SQLITE_IOERR'))

    fireEvent.click(screen.getByText('DONE'))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(screen.getByText('DONE')).not.toBeDisabled()
  })
})

// Blocks are still set up here with cross-lift switched off in Settings; say
// so, or they look live and then never appear.
describe('LiftSetupModal — cross-lift switched off', () => {
  const seedBlock = async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' } as never)
    const squat = await db.lifts.add({ name: 'Squat', order: 2, progressionIncrement: 10, baseWeight: 135, liftType: 'lower' } as never)
    await db.liftSupplementals.add({ liftId, movementLiftId: squat, weightMode: 'fsl', percent: null, sets: 5, reps: 5, order: 1 })
    return liftId
  }

  it('says the blocks will not run', async () => {
    const liftId = await seedBlock()
    patchSettings({ crossLiftSupplemental: false })
    try {
      render(() => <LiftSetupModal liftId={liftId} onCommit={() => {}} onCancel={() => {}} />)
      expect(await screen.findByText(/off in Settings/)).toBeInTheDocument()
    } finally {
      patchSettings({ crossLiftSupplemental: true })
    }
  })

  // Above "none" the note warned about blocks that do not exist.
  it('says nothing when there are no blocks', async () => {
    const liftId = await db.lifts.add({ name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' } as never)
    patchSettings({ crossLiftSupplemental: false })
    try {
      render(() => <LiftSetupModal liftId={liftId} onCommit={() => {}} onCancel={() => {}} />)
      await screen.findByText('none')
      expect(screen.queryByText(/off in Settings/)).toBeNull()
    } finally {
      patchSettings({ crossLiftSupplemental: true })
    }
  })

  it('says nothing when it is on', async () => {
    const liftId = await seedBlock()
    render(() => <LiftSetupModal liftId={liftId} onCommit={() => {}} onCancel={() => {}} />)
    await waitFor(() => expect(screen.queryByText('none')).toBeNull())
    expect(screen.queryByText(/off in Settings/)).toBeNull()
  })
})
