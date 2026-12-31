import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@solidjs/testing-library'
import { db } from '../db/index'
import { updateSettings } from '../store/settings-store'
import { toast } from '../store/toast-store'
import { assistancePage, assistanceRules, type AssistancePlan } from '../test/assistance-walk'
import { follow, settle, settleAfterEach } from '../test/walk'
import { buttonsIn, tap } from '../test/page'
import { holdNextSave, leaveAndComeBack, openWorkout, persistWorkout, workoutPage } from '../test/workout-page'
import { workoutRules, type Plan } from '../test/workout-rules'

// What went wrong once, each in as few taps as it takes and on the app's own plan. The walks
// beside this file try every order, on a shorter one.
persistWorkout()
settleAfterEach()
afterEach(() => { vi.restoreAllMocks() })

const anything = { upTo: { supplemental: 9, warmups: 3, cross: 5 }, also: [] }
const WEEK_1: Plan = { week: 1, supplementalWeek: 1, supplemental: 5, ...anything }
const WITH_SQUAT: Plan = { ...WEEK_1, blocks: [{ liftId: 2, name: 'Squat', sets: 5, weight: 195, reps: 5 }] }
const lift = (plan: Plan, ...actions: string[]) => follow(workoutRules(plan), workoutPage(plan), ...actions)
const MAIN_SETS = ['SKIP REMAINING WARMUPS', 'LOG', 'LOG', 'LOG']
const ALL_SETS = [...MAIN_SETS, 'LOG', 'LOG', 'LOG', 'LOG', 'LOG']

const DIPS_OR_FLYES: AssistancePlan = { exercises: { Dips: 60, Flyes: 30 }, sets: 3, upTo: 9, also: [] }
const card = (...actions: string[]) => follow(assistanceRules(DIPS_OR_FLYES), assistancePage(DIPS_OR_FLYES), ...actions)

describe('another exercise in the slot', () => {
  it('starts with its own weight and reps', async () => {
    expect(await card('choose Dips', 'dial Dips', 'swap for Flyes')).toEqual(expect.arrayContaining([
      'in the slot: Flyes @ 30lb', 'Flyes 1: current 30 x 10',
    ]))
  })

  it('leaves the focus on the swap button', async () => {
    await card('choose Dips')
    const [swap] = buttonsIn(document.querySelector('[data-section="assist-push"]'), 'swap')
    swap.focus()
    fireEvent.click(swap)
    await settle()
    tap(document.querySelector('[role="dialog"]'), /^Flyes/)
    await settle()
    expect(swap).toBe(document.activeElement)
  })

  it('does not take over an open note, or a set that was open for a change', async () => {
    await card('choose Dips', 'LOG Dips', 'open Dips 1')
    tap(document, '+ NOTE')
    tap(document.querySelector('[data-section="assist-push"]'), 'swap')
    await settle()
    tap(document.querySelector('[role="dialog"]'), /^Flyes/)
    await settle()
    tap(document, 'KEEP')
    await settle()
    const slot = document.querySelector('[data-section="assist-push"]')!
    expect(slot.textContent).toContain('Flyes')
    expect(buttonsIn(slot, 'SAVE')).toEqual([])
    expect(slot.querySelector('textarea')).toBeNull()
  })
})

describe('a set added to an assistance exercise', () => {
  const ADDED = ['choose Dips', 'LOG Dips', 'LOG Dips', 'LOG Dips', '+ ADD SET Dips']

  it('is still there after a look at another screen', async () => {
    expect(await card(...ADDED, 'leave and come back')).toEqual(expect.arrayContaining([
      'Dips 4: current 60 x 10 with REMOVE', 'bar: PUSH 3/4',
    ]))
  })

  it('waits when the set before it is undone and logged again', async () => {
    expect(await card(...ADDED, 'undo Dips', 'LOG Dips')).toContain('Dips 4: current 60 x 10 with REMOVE')
  })

  it('is asked about on FINISH', async () => {
    await card(...ADDED)
    tap(document, 'FINISH')
    await settle()
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toMatch(/Still outstanding: .*PUSH 1/)
  })
})

describe('what a set weighs', () => {
  it('a weight dialled for the next cross-lift set stays when the lift goes on', async () => {
    expect(await lift(WITH_SQUAT, 'SKIP REMAINING WARMUPS', 'cross LOG 2', 'cross dial 2', 'LOG')).toContain('Squat 2: current 200 x 6')
  })

  it('the supplemental sets still to do follow a change to the last one', async () => {
    expect(await lift(WEEK_1, ...MAIN_SETS, 'LOG', 'change supplemental 1')).toEqual(expect.arrayContaining([
      'supplemental 2: current 135 x 5', 'supplemental 5: to do 135 x 5',
    ]))
  })

  it('an added one follows in weight and in reps', async () => {
    expect(await lift(WEEK_1, ...ALL_SETS, '+ ADD SET', 'LOG', '+ ADD SET', 'change supplemental 6'))
      .toContain('supplemental 7: current 135 x 6 with REMOVE')
  })

  it('on a deload they stay at the week they are planned at', async () => {
    const deload: Plan = { week: 4, supplementalWeek: 1, supplemental: 5, ...anything }
    expect(await lift(deload, 'LOG', 'LOG', 'change main 1')).toContain('supplemental 1: to do 130 x 5')
  })
})

describe('another supplemental scheme, chosen in Settings halfway', () => {
  const HALFWAY = [...MAIN_SETS, 'LOG', 'LOG']
  const heading = () => document.querySelector('[data-section="supplemental"]')?.textContent

  it('leaves the sets that are done, with their undo, and has the ones that are left', async () => {
    expect(await lift(WEEK_1, ...HALFWAY, 'choose BBB and come back')).toEqual(expect.arrayContaining([
      'supplemental 1: done 130 x 5', 'supplemental 2: done 130 x 5 with undo',
      'supplemental 3: current 100 x 10', 'supplemental 5: to do 100 x 10', 'bar: MAIN 3/3, BBB 2/5',
    ]))
    expect(heading()).toMatch(/BBB\s+3 × 10/)
  })

  it('leaves them when there are to be no more', async () => {
    await lift(WEEK_1, ...HALFWAY)
    await leaveAndComeBack(WEEK_1, () => updateSettings({ supplementalTemplate: 'none' }))
    expect(heading()).toMatch(/FSL\s+2 × 5/)
    expect(buttonsIn(document, 'COMPLETE SESSION')).toHaveLength(1)
  })
})

describe('the rest timer after an undo', () => {
  it('goes back to the rest that LOG was tapped in the middle of', async () => {
    expect(await lift(WEEK_1, 'LOG', 'LOG', 'undo')).toContain('rest: since tap 1')
  })

  it('stops if there was none, or it was skipped', async () => {
    expect(await lift(WEEK_1, 'LOG', 'undo')).toContain('rest: none')
    expect(await lift(WEEK_1, 'LOG', 'SKIP REST', 'LOG', 'undo')).toContain('rest: none')
  })

  it('goes on if another set was logged since', async () => {
    expect(await lift(WITH_SQUAT, 'LOG', 'cross LOG 2', 'undo')).toContain('rest: since tap 2')
  })

  it('goes with an assistance set too, and with an exercise that is taken away', async () => {
    expect(await card('choose Dips', 'LOG Dips', 'LOG Dips', 'undo Dips')).toContain('rest: since tap 2')
    expect(await card('choose Dips', 'LOG Dips', 'take away Dips')).toContain('rest: none')
  })
})

describe('a tap while the one before it is being saved', () => {
  const ONE_SET = ['SKIP REMAINING WARMUPS', 'LOG']

  it.each([
    ['LOG twice is one set', ['LOG, then LOG twice before it is saved'], 'database: main 1 130 x 5, main 2 150 x 5, main 3 170 x 5'],
    ['undo twice is one set', ['LOG', 'undo, then undo before it is saved'], 'database: main 1 130 x 5'],
    ['undoing a set that was refused leaves the one before it', ['LOG, then undo before it is refused'], 'database: main 1 130 x 5'],
    ['LOG twice in a cross-lift is one set', ['cross LOG 2, then cross LOG 2 twice before it is saved'], 'database: cross 2 1 195 x 5, cross 2 2 195 x 5, main 1 130 x 5'],
    ['undo twice in a cross-lift is one set', ['cross LOG 2', 'cross LOG 2', 'cross undo 2, then cross undo 2 before it is saved'], 'database: cross 2 1 195 x 5, main 1 130 x 5'],
  ])('%s', async (_, actions, database) => {
    expect(await lift(WITH_SQUAT, ...ONE_SET, ...actions)).toContain(database)
  })
})

describe('a set that could not be saved', () => {
  it('has no RETRY once its place is gone, also after a look at another screen', async () => {
    expect(await lift(WEEK_1, ...ALL_SETS, '+ ADD SET', 'LOG, not saved', 'leave and come back', 'REMOVE supplemental'))
      .toContain('not saved: Supplemental set 6 · 130lb × 5, superseded')
  })

  it('leaves the page and the database the same when the screen was left before it failed', async () => {
    await openWorkout(WEEK_1)
    const row = (name: string) => document.querySelector(`[data-section="${name}"]`)
    tap(document, 'SKIP REMAINING WARMUPS')
    const letGo = holdNextSave(true)
    tap(row('main'), 'LOG')
    await settle()
    await leaveAndComeBack(WEEK_1)
    tap(row('main'), 'LOG')
    await settle()
    letGo()
    await settle()
    expect((await db.sets.toArray()).map(set => set.setNumber)).toEqual([2])
    expect(buttonsIn(row('main'), /done$/).map(set => set.textContent)).toEqual(['150lb× 5✓ done'])
  })

  // The banner said "superseded", and History that the set was missing for good.
  it('is not missing any more once it is logged again, or taken back', async () => {
    const isMissing = (page: string[]) => page.some(line => line.startsWith('not saved'))
    expect(isMissing(await lift(WEEK_1, ...MAIN_SETS, 'LOG, not saved'))).toBe(true)
    expect(isMissing(await lift(WEEK_1, ...MAIN_SETS, 'LOG, not saved', 'LOG'))).toBe(false)
    expect(isMissing(await lift(WEEK_1, ...MAIN_SETS, 'change main 3, not saved', 'change main 3'))).toBe(false)
    expect(isMissing(await lift(WEEK_1, ...MAIN_SETS, 'change main 3, not saved', 'undo'))).toBe(false)
    expect(isMissing(await lift(WITH_SQUAT, 'cross LOG 2, not saved', 'cross LOG 2'))).toBe(false)
  })

  // The rules of the walks know one failure at a time, so this one is only here.
  it('stays missing when one of another scheme fails in its place: those are two sets', async () => {
    const page = await lift(WEEK_1, ...MAIN_SETS, 'LOG, not saved', 'choose BBB and come back', 'LOG, not saved')
    expect(page.filter(line => line.startsWith('not saved'))).toEqual([
      'not saved: Supplemental set 1 · 130lb × 5, superseded', 'not saved: Supplemental set 1 · 100lb × 10, RETRY',
    ])
  })

  it('says so when it was an undo, and the set is still there', async () => {
    expect(await lift(WEEK_1, 'SKIP REMAINING WARMUPS', 'LOG', 'undo, not saved')).toContain('main 1: done 130 x 5 with undo')
    expect(toast()).toBe('Failed to undo set: disk full')
  })
})
