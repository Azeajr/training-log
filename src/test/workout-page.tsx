import { createRoot, flush } from 'solid-js'
import { vi } from 'vitest'
import { fireEvent, render } from '@solidjs/testing-library'
import { createRouter } from '@solidjs/router'
import ConfirmationDialog from '../components/modals/ConfirmationDialog'
import { db } from '../db/index'
import { ConfirmationContext, createConfirmation } from '../hooks/use-confirmation'
import { isSupplementalType } from '../lib/calc'
import Workout from '../screens/Workout'
import { failures, resetSaveFailures } from '../store/save-failure-store'
import { loadSettings, updateSettings } from '../store/settings-store'
import { clearSession, setupWorkoutPersistence, startSession, workout } from '../store/workout-store'
import type { Session, Settings } from '../types/domain'
import { settle, type Page } from './walk'
import { asPair, shownWhileSaving, type Kind, type Plan, type State } from './workout-rules'

/**
 * The real workout screen on a real database, worked by tapping what is on it.
 *
 * `workout-rules.ts` says what each tap should lead to. This only finds the button and reads the
 * page back, so a tap on something that is not there is an error, not a skipped step.
 */

const KINDS: Kind[] = ['warmup', 'main', 'joker', 'supplemental']

const section = (name: string) => document.querySelector<HTMLElement>(`[data-section="${name}"]`)
const rowsIn = (name: string) =>
  [...section(name)?.querySelector('[data-slot="collapsible-panel"]')?.children ?? []].filter((el): el is HTMLElement => el.tagName === 'DIV')
export const buttonsIn = (root: ParentNode | null | undefined, name: string | RegExp) =>
  [...root?.querySelectorAll<HTMLElement>('button') ?? []].filter(button => {
    const text = button.textContent!.trim()
    return typeof name === 'string' ? text === name : name.test(text)
  })

export function tap(root: ParentNode | null | undefined, name: string | RegExp): void {
  const [button] = buttonsIn(root, name)
  if (!button) throw new Error(`there is no ${name} to tap`)
  fireEvent.click(button)
}
const unfold = (name: string) => {
  const heading = section(name)?.querySelector<HTMLElement>('button[aria-expanded="false"]')
  if (heading) fireEvent.click(heading)
}
/** Two presses of + on the weight, one on the reps: 5lb and one rep more. */
const dialUp = (row: () => HTMLElement) => {
  for (const name of ['Increase weight', 'Increase weight', 'Increase reps']) {
    fireEvent.click(row().querySelector(`button[aria-label="${name}"]`)!)
  }
}
const isCurrent = (row: HTMLElement) => row.querySelector('[data-testid="active-weight"]') !== null
const currentRow = (sections: string[]) => {
  const row = sections.flatMap(rowsIn).find(isCurrent)
  if (!row) throw new Error('no set has LOG')
  return row
}
const undoIn = (name: string) => {
  unfold(name)
  tap(section(name), 'undo')
  tap(section(name), 'yes')
}
const changeIn = (name: string, index: number) => {
  unfold(name)
  const row = () => rowsIn(name)[index]
  fireEvent.click(row().querySelector('button')!)
  dialUp(row)
  tap(row(), 'SAVE')
}

/** Holds the next save until it is let go, and then lets it through or refuses it. */
export function holdNextSave(refused: boolean): () => void {
  let letGo = () => {}
  const held = new Promise<void>(resolve => { letGo = resolve })
  let next = true
  for (const write of ['add', 'update', 'delete'] as const) {
    const real = db.sets[write].bind(db.sets) as (...args: unknown[]) => Promise<unknown>
    vi.spyOn(db.sets, write).mockImplementation((async (...args: unknown[]) => {
      if (next) {
        next = false
        await held
        if (refused) throw new Error('disk full')
      }
      return real(...args)
    }) as never)
  }
  return letGo
}

/** Make the tap or taps of one action. What they start is still under way after this. */
export function tapFor(state: State, action: string): void {
  const [, liftId] = /^cross \w+ (\d+)$/.exec(action) ?? []
  const block = `cross-${liftId}`

  if (action === 'LOG') tap(currentRow(KINDS), 'LOG')
  else if (action === 'LOG one rep short') {
    fireEvent.click(currentRow(KINDS).querySelector('button[aria-label="Decrease reps"]')!)
    tap(currentRow(KINDS), 'LOG')
  } else if (action === 'dial') dialUp(() => currentRow(KINDS))
  else if (action === 'undo') undoIn(state.logged.at(-1)!.kind)
  else if (action.startsWith('change ')) {
    const [kind, number] = action.slice('change '.length).split(' ')
    changeIn(kind, Number(number) - 1)
  } else if (action.startsWith('UNDO SKIP ')) {
    unfold('warmup')
    fireEvent.click(document.querySelector(`[aria-label="Undo skipping warmup set ${action.slice('UNDO SKIP '.length)}"]`)!)
  } else if (action === '+ JOKER SET') tap(document, /^\+ JOKER SET/)
  else if (action === 'REMOVE joker') tap(section('joker'), 'REMOVE')
  else if (action === 'REMOVE supplemental') tap(section('supplemental'), 'REMOVE')
  else if (action.startsWith('cross LOG')) tap(currentRow([block]), 'LOG')
  else if (action.startsWith('cross dial')) dialUp(() => currentRow([block]))
  else if (action.startsWith('cross undo')) undoIn(block)
  else if (action.startsWith('cross change')) changeIn(block, state.cross[Number(liftId)].length - 1)
  else if (action === 'SKIP REST') fireEvent.click(skipRest()!)
  // The rest is named after its button: SKIP REMAINING WARMUPS, + ADD SET, RETRY, dismiss.
  else tap(document, action)
}

export const skipRest = () => document.querySelector('[aria-label="SKIP REST"]')
export const restOnPage = () =>
  `rest: ${skipRest() ? `since tap ${workout.restStartedAt! - START}${workout.restType === 'fail' ? ', after a miss' : ''}` : 'none'}`

function read(row: HTMLElement): string {
  const texts = [...row.querySelectorAll('span')].map(span => span.textContent!.trim())
  const weight = texts.map(text => /^([\d.]+)lb$/.exec(text)?.[1]).find(Boolean)
  const reps = texts.map(text => /^× (\d+\+?)$/.exec(text)?.[1]).find(Boolean)
  const is = isCurrent(row) ? 'current' : texts.includes('done') ? 'done' : texts.includes('skipped') ? 'skipped' : 'to do'
  const has = ['undo', 'REMOVE'].filter(name => buttonsIn(row, name).length > 0)
  return `${is} ${weight} x ${reps}${has.length > 0 ? ` with ${has.join()}` : ''}`
}

async function describePage(plan: Plan): Promise<string[]> {
  const out = KINDS.flatMap(kind => rowsIn(kind).map((row, i) => `${kind} ${i + 1}: ${read(row)}`))
  for (const block of plan.blocks ?? []) out.push(...rowsIn(`cross-${block.liftId}`).map((row, i) => `${block.name} ${i + 1}: ${read(row)}`))

  const [joker] = buttonsIn(document, /^\+ JOKER SET/)
  if (joker) out.push(`offers a joker at ${/[\d.]+lb/.exec(joker.textContent!)?.[0]}`)
  // With no assistance exercise chosen, or its card would have one too.
  if (buttonsIn(document, '+ ADD SET').length > 0) out.push('offers another supplemental set')
  if (buttonsIn(document, 'SKIP REMAINING WARMUPS').length > 0) out.push('offers to skip the warmups')
  out.push(restOnPage())

  const counts = [...document.querySelectorAll('[data-layout-anchor="session-bar"] li button')].map(el => el.textContent!.trim())
  out.push(`bar: ${buttonsIn(document, 'COMPLETE SESSION').length > 0 ? 'all work logged' : counts.filter(text => !text.endsWith('—')).join(', ')}`)

  for (const { describe } of failures()) {
    const banner = [...document.querySelectorAll('[role="alert"] > div')].find(el => el.textContent!.includes(describe))
    out.push(`not saved: ${describe}, ${buttonsIn(banner, 'RETRY').length > 0 ? 'RETRY' : 'superseded'}`)
  }

  const rows = await db.sets.toArray()
  out.push(`database: ${rows.map(row => row.type === 'cross'
    ? `cross ${row.liftId} ${row.setNumber} ${row.weight} x ${row.reps}`
    : `${isSupplementalType(row.type) ? row.type.toUpperCase() : row.type} ${row.setNumber} ${row.weight} x ${row.reps}`).sort().join(', ')}`)

  // Never expected. A folded section can hide a set, and a reload brings back what was stored.
  if (KINDS.flatMap(rowsIn).find(isCurrent)?.closest('[hidden]')) out.push('the current set is folded away')
  const stored = (JSON.parse(localStorage.getItem('workout-store') ?? '{}') as { state?: Record<string, unknown> }).state
  for (const [name, value] of Object.entries(JSON.parse(JSON.stringify(workout)) as object)) {
    if (JSON.stringify(stored?.[name]) !== JSON.stringify(value)) out.push(`a reload would not bring back ${name}`)
  }
  return out
}

let unmount = () => {}
const show = async (plan: Plan) => {
  const Router = createRouter({ routes: [{ path: '*', component: Workout }] })
  unmount = render(() => (
    <ConfirmationContext value={createConfirmation()}><Router /><ConfirmationDialog /></ConfirmationContext>
  )).unmount
  const parts = ['main', ...(plan.blocks ?? []).map(block => `cross-${block.liftId}`)]
  for (let i = 0; i < 50 && !parts.every(section); i++) await settle()
  await settle()
}
const leave = async () => {
  unmount()
  unmount = () => {}
  await settle()
}

export const leaveAndComeBack = async (plan: Plan, meanwhile?: () => Promise<void>) => {
  await leave()
  await meanwhile?.()
  await show(plan)
}

/** The clock only goes on from tap to tap, so the start of a rest says which tap it was. */
const START = new Date('2026-01-06T18:00:00').getTime()
let taps = 0
const setTaps = (count: number) => { vi.setSystemTime(START + (taps = count)) }
export const nextTap = () => setTaps(taps + 1)

/** A bench day at a training max of 200, with whatever `seed` puts in the database first. */
export async function openWorkout(plan: Plan, seed?: () => Promise<void>): Promise<void> {
  await leave()
  vi.restoreAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  setTaps(0)
  clearSession()
  resetSaveFailures()
  await Promise.all([
    db.lifts, db.trainingMaxes, db.cycles, db.sessions, db.sets, db.liftSupplementals, db.settings,
    db.exercises, db.accessorySets, db.accessoryNotes, db.accessoryTrainingMaxes, db.assistanceDefaults,
  ].map(table => table.clear()))
  const session: Session = { id: 1, cycleId: 1, liftId: 1, week: plan.week, date: new Date('2026-01-06'), notes: null, status: 'pending' }
  await db.lifts.add({ id: 1, name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
  await db.lifts.add({ id: 2, name: 'Squat', order: 2, progressionIncrement: 10, baseWeight: 135, liftType: 'lower' })
  await db.cycles.add({ id: 1, number: 1, startDate: new Date(), endDate: null })
  await db.trainingMaxes.add({ liftId: 1, weight: 200, setAt: new Date() })
  await db.trainingMaxes.add({ liftId: 2, weight: 300, setAt: new Date() })
  for (const [i, block] of (plan.blocks ?? []).entries()) {
    await db.liftSupplementals.add({ liftId: 1, movementLiftId: block.liftId, weightMode: 'fsl', percent: null, sets: block.sets, reps: block.reps, order: i + 1 })
  }
  await db.sessions.add(session)
  const settings: Partial<Settings> = {
    id: 1, restTimer1: 90, restTimer2: 180, restTimerFail: 300, supplementalTemplate: 'fsl',
    deloadSupplemental: plan.supplementalWeek === 4 ? 'deload' : 'normal',
  }
  await db.settings.add(settings as Settings)
  await seed?.()
  await loadSettings()
  startSession(session)
  flush()
  await show(plan)
}

/** Keeps the stored copy up to date, as the app does. Once a file. */
export const persistWorkout = () => createRoot(() => { setupWorkoutPersistence() })

export const workoutPage = (plan: Plan): Page<State> => ({
  open: () => openWorkout(plan),
  perform: async (state, action) => {
    nextTap()
    const make = async (what: string, on = state) => {
      if (what === 'leave and come back') await leaveAndComeBack(plan)
      else if (what.startsWith('choose ')) {
        await leaveAndComeBack(plan, () => updateSettings({ supplementalTemplate: what.includes('BBB') ? 'bbb' : 'fsl' }))
      } else if (what === 'FINISH and go on') {
        tap(document, 'FINISH')
        await settle()
        tap(document.querySelector('[role="alertdialog"]'), 'CONTINUE WORKOUT')
      } else tapFor(on, what)
      await settle()
    }
    const pair = asPair(action)
    if (pair) {
      const letGo = holdNextSave(pair.refused)
      try {
        await make(pair.first)
        for (let i = 0; i < pair.times; i++) await make(pair.second, shownWhileSaving(plan, state, pair.first))
      } finally { letGo() }
    } else if (action.endsWith(', not saved')) {
      holdNextSave(true)()
      await make(action.slice(0, -', not saved'.length))
    } else await make(action)
    await settle()
    vi.restoreAllMocks()
  },
  seen: () => describePage(plan),
})
