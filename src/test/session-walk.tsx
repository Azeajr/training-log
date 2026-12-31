import { vi } from 'vitest'
import { fireEvent } from '@solidjs/testing-library'
import { db } from '../db/index'
import Today from '../screens/Today'
import Workout from '../screens/Workout'
import { loadSettings } from '../store/settings-store'
import { showToast, toast } from '../store/toast-store'
import { clearSession, workout } from '../store/workout-store'
import type { Settings } from '../types/domain'
import { answer, buttonsIn, dialog, showScreens, tap, waitUntil } from './page'
import { settle, type Page, type Rules } from './walk'

/**
 * The life of a workout: started on Today, left, resumed, finished, skipped, thrown away or done
 * again, on a phone that can lose its own copy of it. As in `workout-rules.ts`, the rules must not
 * come from the app.
 *
 * An action can have the answer to a question in it: "START > YES > REDO".
 */

const LIFTS = ['Bench', 'Squat'] as const
type Lift = typeof LIFTS[number]
interface Attempt { id: number; lift: Lift; week: number; status: 'pending' | 'completed' | 'skipped'; sets: number }

interface State {
  attempts: Attempt[]
  /** The attempt the phone is in. That can be over by now, or gone. */
  local: Pick<Attempt, 'id' | 'lift' | 'week'> | null
  screen: 'today' | 'workout'
  chosen: Lift
}

export interface SessionPlan {
  /** How far it goes, before it starts over. */
  weeks: number
  attempts: number
  sets: number
  also: ('fail' | 'lose')[]
}

/** The first week in which a lift is still owed. One that was done and is being done again is owed. */
function weekOf({ attempts }: State): number {
  for (let week = 1; ; week++) if (LIFTS.some(lift => isOwed(attempts, lift, week))) return week
}
const of = (attempts: Attempt[], lift: Lift, week: number) => attempts.filter(a => a.lift === lift && a.week === week)
const isOwed = (attempts: Attempt[], lift: Lift, week: number) => {
  const mine = of(attempts, lift, week)
  return mine.length === 0 || mine.some(a => a.status === 'pending')
}
const nextLift = (state: State) => LIFTS.find(lift => isOwed(state.attempts, lift, weekOf(state)))!
/** The attempt the phone is in, if it is still under way. */
const underWay = ({ attempts, local }: State) => attempts.find(a => a.id === local?.id && a.status === 'pending')

export function sessionRules({ weeks, attempts: most, sets, also }: SessionPlan): Rules<State> {
  function actions(state: State): string[] {
    const week = weekOf(state)
    if (week > weeks || state.attempts.length > most) return ['start over']
    const withFailures = (...actions: string[]) => also.includes('fail') ? actions.flatMap(action => [action, `${action}, not saved`]) : actions
    if (state.screen === 'workout') {
      const count = underWay(state)!.sets
      return [
        'leave', ...count < sets ? ['LOG'] : [], ...count > 0 ? ['undo'] : [],
        ...count > 0 ? withFailures(`FINISH > FINISH WITH ${count} LOGGED`)
          : [...withFailures('FINISH > SKIP LIFT'), ...withFailures('FINISH > DISCARD ATTEMPT')],
        'FINISH > CONTINUE WORKOUT',
        ...withFailures('SKIP LIFT > SKIP'), 'SKIP LIFT > CANCEL', ...withFailures('EXIT WITHOUT SAVING > EXIT'), 'EXIT WITHOUT SAVING > CANCEL',
      ]
    }

    const mine = of(state.attempts, state.chosen, week)
    const isHere = state.local?.lift === state.chosen && state.local.week === week
    // Another session makes way only when that is said, and a lift that is done is not done again by accident.
    const abandon = state.local && !isHere ? 'START > YES' : 'START'
    const starts = mine.length > 0 && mine.every(a => a.status !== 'pending') ? [`${abandon} > REDO`, `${abandon} > CANCEL`] : [abandon]
    return [
      ...LIFTS.filter(lift => lift !== state.chosen).map(lift => `choose ${lift}`),
      ...starts, ...state.local && !isHere ? ['START > CANCEL'] : [],
      ...also.includes('fail') && !state.local && starts[0] === 'START' && mine.length === 0 ? ['START, not saved'] : [],
      ...state.local ? ['RESUME'] : [],
      ...also.includes('lose') && underWay(state) ? ['the phone loses its copy', 'it ends elsewhere'] : [],
    ]
  }

  function step(before: State, action: string): State {
    if (action === 'start over') return start()
    if (action.endsWith('not saved') || / > (CONTINUE WORKOUT)$/.test(action) || /^(SKIP|EXIT).* > CANCEL$/.test(action)) return before
    const state = structuredClone(before)
    const now = underWay(state)
    const goHome = () => {
      state.screen = 'today'
      state.chosen = nextLift(state)
    }
    const drop = () => { state.attempts = state.attempts.filter(a => a !== now) }
    const end = (how: 'completed' | 'skipped' | 'thrown away') => {
      if (how === 'thrown away') drop()
      else now!.status = how
      state.local = null
      goHome()
    }

    if (action.startsWith('choose')) state.chosen = action.split(' ')[1] as Lift
    else if (action === 'LOG') now!.sets++
    else if (action === 'undo') now!.sets--
    else if (action === 'leave') goHome()
    else if (action.startsWith('FINISH > FINISH')) end('completed')
    else if (/SKIP( LIFT)?$/.test(action)) end('skipped')
    else if (/(DISCARD ATTEMPT|EXIT)$/.test(action)) end('thrown away')
    else if (action === 'the phone loses its copy') {
      state.local = null
      goHome()
    } else if (action === 'it ends elsewhere') {
      now!.status = 'completed'
      goHome()
    } else if (action === 'RESUME') {
      if (now) state.screen = 'workout'
      else {
        // It is over, so there is nothing to go back to. Today says what is next.
        state.local = null
        goHome()
      }
    } else {
      const week = weekOf(state)
      const isHere = state.local?.lift === state.chosen && state.local.week === week
      if (!isHere && state.local) {
        if (action === 'START > CANCEL') return before
        drop()
      }
      if (!(isHere && now)) state.local = null
      if (action.endsWith('CANCEL')) return state
      const mine = of(state.attempts, state.chosen, week).find(a => a.status === 'pending')
      const attempt = mine ?? { id: Math.max(0, ...before.attempts.map(a => a.id)) + 1, lift: state.chosen, week, status: 'pending', sets: 0 }
      if (!mine) state.attempts.push(attempt)
      state.local = { id: attempt.id, lift: state.chosen, week }
      state.screen = 'workout'
    }
    return state
  }

  const key = (state: State) => JSON.stringify([
    state.screen, state.chosen, state.attempts.map(({ lift, week, status, sets }) => [lift, week, status, sets]),
    state.local && [state.local.lift, state.local.week, !!underWay(state)],
  ])

  function expected(state: State): string[] {
    const week = weekOf(state)
    const labelOf = (lift: Lift) => {
      const mine = of(state.attempts, lift, week)
      const shown = mine.find(a => a.status === 'pending') ?? mine[0]
      return shown?.status === 'completed' ? 'done' : shown?.status === 'skipped' ? 'skip' : 'to do'
    }
    return [
      `saved: ${saved(state.attempts)}`,
      ...state.screen === 'workout' ? [`doing ${state.local!.lift}, ${underWay(state)!.sets} logged`] : [
        `today: week ${week}, ${LIFTS.map(lift => `${lift} ${labelOf(lift)}`).join(', ')}`, `chosen: ${state.chosen}`,
        ...state.local ? ['RESUME'] : [],
      ],
    ]
  }

  const start = (): State => ({ attempts: [], local: null, screen: 'today', chosen: 'Bench' })
  return { start, actions, step, key, expected }
}

/** Which lift it is about does not matter. */
export const kindOf = (action: string) => action.replace(/ (Bench|Squat)$/, '')

const saved = (attempts: Pick<Attempt, 'lift' | 'week' | 'status' | 'sets'>[]) =>
  attempts.map(({ lift, week, status, sets }) => `${lift} week ${week} ${status} with ${sets}`).sort().join(', ') || 'nothing'

// ── The real one ──────────────────────────────────────────────────────────────

const isUp = () => location.pathname === '/today'
  ? buttonsIn(document, 'START WORKOUT').some(button => !button.hasAttribute('disabled') && button.getAttribute('aria-disabled') !== 'true')
  : document.querySelector('[data-section="main"]') !== null
const openToday = () => showScreens('/today', { '/today': Today, '/workout': Workout }, isUp)

async function startOver(): Promise<void> {
  vi.restoreAllMocks()
  clearSession()
  await Promise.all([
    db.lifts, db.trainingMaxes, db.cycles, db.sessions, db.sets, db.settings, db.exercises, db.accessorySets,
    db.accessoryNotes, db.liftSupplementals, db.assistanceDefaults,
  ].map(table => table.clear()))
  for (const [i, name] of LIFTS.entries()) {
    await db.lifts.add({ id: i + 1, name, order: i + 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId: i + 1, weight: 200, setAt: new Date() })
  }
  await db.cycles.add({ id: 1, number: 1, startDate: new Date(), endDate: null })
  await db.settings.add({ id: 1, restTimer1: 90, restTimer2: 180, restTimerFail: 300, supplementalTemplate: 'fsl' } as Settings)
  await loadSettings()
  await openToday()
}

async function perform(action: string): Promise<void> {
  if (action === 'start over') return startOver()
  if (action === 'leave') return openToday()
  if (action === 'the phone loses its copy') {
    clearSession()
    return openToday()
  }
  if (action === 'it ends elsewhere') {
    await db.sessions.update(workout.activeSession!.id!, { status: 'completed' })
    return openToday()
  }
  const [taps, fails] = action.split(', ')
  const [first, ...replies] = taps.split(' > ')
  if (fails) {
    showToast('')
    for (const write of ['add', 'update', 'delete'] as const) vi.spyOn(db.sessions, write).mockRejectedValue(new Error('disk full'))
  }
  if (first.startsWith('choose')) fireEvent.click([...document.querySelectorAll('[role="radio"]')].find(radio => radio.textContent!.includes(first.split(' ')[1]))!)
  else if (first === 'START') tap(document, 'START WORKOUT')
  else if (first === 'RESUME') tap(document, /RESUME$/)
  else if (first === 'undo') {
    tap(document, 'undo')
    tap(document, 'yes')
  } else {
    if (/^(SKIP|EXIT)/.test(first) && buttonsIn(document, first).length === 0) {
      tap(document, /session options/)
      await settle()
    }
    tap(document, first)
  }
  for (const reply of replies) await answer(reply)
  await settle()
  if (dialog()) throw new Error(`it asks "${dialog()!.textContent}"`)
  await waitUntil(isUp)
  vi.restoreAllMocks()
  // The page is as it was, so without a word nobody would know.
  if (fails && !/could not|failed/i.test(toast() ?? '')) throw new Error('it was not saved, and nothing says so')
}

async function seen(): Promise<string[]> {
  const [sessions, sets] = await Promise.all([db.sessions.toArray(), db.sets.toArray()])
  const out = [`saved: ${saved(sessions.map(({ id, liftId, week, status }) => ({
    lift: LIFTS[liftId - 1], week, status, sets: sets.filter(set => set.sessionId === id).length,
  })))}`]
  if (location.pathname === '/today') {
    const radios = [...document.querySelectorAll('[role="radio"]')]
    const radioOf = (lift: Lift) => radios.find(radio => radio.textContent!.includes(lift))!
    out.push(
      `today: week ${/WEEK (\d)/.exec(document.body.textContent!)?.[1]}, ${LIFTS.map(lift => `${lift} ${/(done|skip|to do)$/.exec(radioOf(lift).textContent!)?.[1]}`).join(', ')}`,
      `chosen: ${LIFTS.find(lift => radioOf(lift).getAttribute('aria-checked') === 'true')}`,
    )
    if (buttonsIn(document, /SESSION IN PROGRESS — RESUME/).length > 0) out.push('RESUME')
  } else {
    const done = [...document.querySelectorAll('[data-section] span')].filter(span => span.textContent === 'done')
    out.push(`doing ${LIFTS.find(lift => document.querySelector(`[aria-label="View history for ${lift}"]`))}, ${done.length} logged`)
  }
  // Never expected.
  const lost = sets.filter(set => !sessions.some(session => session.id === set.sessionId))
  if (lost.length > 0) out.push(`${lost.length} sets of no session`)
  return out
}

export const sessionPage = (): Page<State> => ({ open: startOver, perform: (_, action) => perform(action), seen })
