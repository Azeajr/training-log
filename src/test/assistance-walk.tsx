import { fireEvent } from '@solidjs/testing-library'
import { db } from '../db/index'
import { workout } from '../store/workout-store'
import { settle, type Page, type Rules } from './walk'
import { buttonsIn, leaveAndComeBack, nextTap, openWorkout, restOnPage, skipRest, tap } from './workout-page'
import type { Plan } from './workout-rules'

/**
 * What an assistance card should do, and the real one on the workout screen. As in
 * `workout-rules.ts`, the first half must not come from the app.
 */

interface Numbers { weight: number; reps: number }
/** The tap it came with. The rest after it goes by that. */
interface Logged extends Numbers { tap: number }
interface Card extends Numbers {
  exercise: string
  sets: Logged[]
  /** A set was added beyond the plan and is still to do. */
  adding: boolean
  /** The logged set that is open for a change, and what it says by now. */
  open: (Numbers & { index: number }) | null
}
interface State { slot: Card | null; beside: Card[]; taps: number; /** SKIP ends the rests up to this tap. */ skippedAt: number }

export interface AssistancePlan {
  /** Exercises that can go in the slot, by what they are prescribed. */
  exercises: Record<string, number>
  sets: number
  /** Sets logged in one card, the added ones included. */
  upTo: number
  also: ('change' | 'dial' | 'reopen' | 'skip rest')[]
}

const REPS = 10
const fresh = (plan: AssistancePlan, exercise: string, sets: Logged[] = [], adding = false): Card =>
  ({ exercise, weight: sets.at(-1)?.weight ?? plan.exercises[exercise], reps: REPS, sets, adding, open: null })
const cardsOf = (state: State) => [...(state.slot ? [state.slot] : []), ...state.beside]
/** Rests from the sets that are there, the running one first. */
const rests = (state: State) => cardsOf(state).flatMap(card => card.sets.map((set, i) => ({ of: `${card.exercise} ${i + 1}`, tap: set.tap })))
  .filter(rest => rest.tap > state.skippedAt).sort((a, b) => b.tap - a.tap)
const isDone = (plan: AssistancePlan, card: Card) => card.sets.length >= plan.sets && !card.adding
const waitsForAdded = (plan: AssistancePlan, card: Card) => card.adding && card.sets.length >= plan.sets

export function assistanceRules(plan: AssistancePlan): Rules<State> {
  const also = (what: AssistancePlan['also'][number]) => plan.also.includes(what)

  function actions(state: State): string[] {
    const out: string[] = []
    for (const exercise of Object.keys(plan.exercises)) {
      if (state.slot?.exercise === exercise) continue
      if (!state.slot) out.push(`choose ${exercise}`)
      else if (state.slot.sets.length > 0) out.push(`swap for ${exercise} and keep`, `swap for ${exercise} and discard`)
      else out.push(`swap for ${exercise}`)
    }
    for (const card of cardsOf(state)) {
      const { exercise, sets, open } = card
      const last = sets.length - 1
      if (!isDone(plan, card) && sets.length < plan.upTo) {
        out.push(`LOG ${exercise}`)
        if (also('dial') && card.reps === REPS) out.push(`dial ${exercise}`)
      }
      if (sets.length > 0 && open?.index !== last) out.push(`undo ${exercise}`)
      if (open) out.push(`SAVE ${exercise}`, `cancel ${exercise}`)
      else if (also('change') && sets.length > 0) out.push(`open ${exercise} 1`, ...(last > 0 ? [`open ${exercise} ${last + 1}`] : []))
      if (isDone(plan, card) && sets.length < plan.upTo) out.push(`+ ADD SET ${exercise}`)
      if (waitsForAdded(plan, card)) out.push(`REMOVE ${exercise}`)
      out.push(`take away ${exercise}`)
    }
    if (also('reopen')) out.push('leave and come back')
    if (also('skip rest') && rests(state).length > 0) out.push('SKIP REST')
    return out
  }

  function step(before: State, action: string): State {
    const state = structuredClone(before)
    state.taps++
    if (action === 'SKIP REST') return { ...state, skippedAt: state.taps }
    const [, what, exercise, more] = /^(choose|swap for|LOG|dial|undo|SAVE|cancel|open|\+ ADD SET|REMOVE|take away|leave) (\w+) ?(.*)$/.exec(action)!
    const card = cardsOf(state).find(c => c.exercise === exercise)!
    if (what === 'choose' || what === 'swap for') {
      // One that is there already moves, with its sets. One that has sets makes way, and is not lost.
      const out = state.slot
      const held = state.beside.find(c => c.exercise === exercise)
      state.slot = fresh(plan, exercise, held?.sets, held?.adding)
      state.beside = state.beside.filter(c => c.exercise !== exercise)
      if (out && more === 'and keep') state.beside.push(fresh(plan, out.exercise, out.sets, out.adding))
    } else if (what === 'LOG') {
      // One of the planned sets leaves an added one waiting behind it.
      if (card.sets.length >= plan.sets) card.adding = false
      card.sets.push({ weight: card.weight, reps: card.reps, tap: state.taps })
      card.reps = REPS
    } else if (what === 'dial') {
      card.weight += 5
      card.reps += 1
    } else if (what === 'undo') card.sets.pop()
    else if (what === 'open') {
      const { weight, reps } = card.sets[Number(more) - 1]
      card.open = { index: Number(more) - 1, weight: weight + 5, reps: reps + 1 }
    } else if (what === 'SAVE') {
      const { index, weight, reps } = card.open!
      Object.assign(card.sets[index], { weight, reps })
      card.open = null
    } else if (what === 'cancel') card.open = null
    else if (what === '+ ADD SET') card.adding = true
    else if (what === 'REMOVE') Object.assign(card, { ...fresh(plan, exercise, card.sets), open: card.open })
    else if (what === 'take away') {
      if (state.slot === card) state.slot = null
      else state.beside = state.beside.filter(c => c !== card)
    } else if (what === 'leave') {
      // What was typed is gone, what was done is not.
      const again = (c: Card) => fresh(plan, c.exercise, c.sets, c.adding)
      if (state.slot) state.slot = again(state.slot)
      state.beside = state.beside.map(again)
    }
    return state
  }

  const key = (state: State) => JSON.stringify([!!state.slot, ...cardsOf(state).map(card => [
    card.exercise, card.sets.length, card.adding, card.reps !== REPS, card.open?.index,
    // It keeps the weight of a set that was undone, and that shows in what is logged next.
    card.weight === (card.sets.at(-1)?.weight ?? plan.exercises[card.exercise]),
  ]), rests(state).slice(0, 2).map(rest => rest.of)])

  function expected(state: State): string[] {
    const count = (card: Card) => `${card.sets.length}/${Math.max(plan.sets, card.sets.length) + (card.adding ? 1 : 0)}`
    return [
      ...(state.slot ? [] : ['the slot is empty']),
      ...cardsOf(state).flatMap(card => [
        `${card === state.slot ? 'in the slot' : 'beside it'}: ${card.exercise} @ ${card.weight}lb`,
        ...card.sets.map((set, i) => `${card.exercise} ${i + 1}: ${card.open?.index === i
          ? `open ${card.open.weight} x ${card.open.reps}` : `done ${set.weight} x ${set.reps}${i === card.sets.length - 1 ? ' with undo' : ''}`}`),
        ...(isDone(plan, card) ? [`${card.exercise}: + ADD SET`]
          : [`${card.exercise} ${card.sets.length + 1}: current ${card.weight} x ${card.reps}${waitsForAdded(plan, card) ? ' with REMOVE' : ''}`]),
        `bar: ${card === state.slot ? 'PUSH' : card.exercise.toUpperCase()} ${count(card)}`,
      ]),
      `rest: ${rests(state).length > 0 ? `since tap ${rests(state)[0].tap}` : 'none'}`,
      `held: ${cardsOf(state).map(card => `${card.exercise} ${card.sets.map(set => `${set.weight} x ${set.reps}`).join(', ')}`).sort().join('; ')}`,
    ]
  }

  return { start: () => ({ slot: null, beside: [], taps: 0, skippedAt: 0 }), actions, step, key, expected }
}

/** A deload day has the shortest plan, and nothing of the lift is done here. */
const DAY: Plan = { week: 4, supplementalWeek: 4, supplemental: 5, upTo: { supplemental: 0, warmups: 0 }, also: [] }

const CARDS = '[data-section="assist-push"], [data-section^="assist-extra-"]'
/** "Dips", "3x10 @" and "60lb" make up the heading. */
const HEADING = /^([A-Z][a-z]+)\d+x\d+ @([\d.]+)lb$/
const headingOf = (el: HTMLElement) => HEADING.exec([...el.querySelectorAll('h3')].at(-1)?.textContent?.trim() ?? '')
const cardOf = (exercise: string) => {
  const found = [...document.querySelectorAll<HTMLElement>(CARDS)].find(el => headingOf(el)?.[1] === exercise)
  if (!found) throw new Error(`there is no card for ${exercise}`)
  return found
}
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].at(-1)
const nextIn = (card: HTMLElement) => buttonsIn(card, 'LOG')[0]?.parentElement?.parentElement
const formIn = (card: HTMLElement) => buttonsIn(card, 'SAVE')[0]?.parentElement
const dialUp = (root: () => HTMLElement | null | undefined) => {
  for (const name of ['Increase weight', 'Increase weight', 'Increase reps']) fireEvent.click(root()!.querySelector(`[aria-label="${name}"]`)!)
}

async function perform(action: string): Promise<void> {
  if (action === 'SKIP REST') { fireEvent.click(skipRest()!); return }
  const [, what, exercise, more] = /^(choose|swap for|LOG|dial|undo|SAVE|cancel|open|\+ ADD SET|REMOVE|take away|leave) (\w+) ?(.*)$/.exec(action)!
  if (what === 'leave') return leaveAndComeBack(DAY)
  if (what === 'choose' || what === 'swap for') {
    tap(document.querySelector('[data-section="assist-push"]'), what === 'choose' ? '+ CHOOSE PUSH' : 'swap')
    await settle()
    tap(dialog(), new RegExp(`^${exercise}`, 'i'))
    await settle()
    if (more) tap(dialog(), more === 'and keep' ? 'KEEP' : 'DISCARD')
    return
  }
  const card = () => cardOf(exercise)
  const folded = card().querySelector('button[aria-label^="Expand"]')
  if (folded) fireEvent.click(folded)
  if (what === 'dial') dialUp(() => nextIn(card()))
  else if (what === 'undo') {
    tap(card(), 'undo')
    tap(card(), 'yes')
  } else if (what === 'open') {
    tap(card(), new RegExp(`^Set ${more}:`))
    dialUp(() => formIn(card()))
  } else if (what === 'take away') {
    fireEvent.click(card().querySelector(`[aria-label="Remove ${exercise}"]`)!)
    tap(card(), 'yes')
  } else tap(card(), what)
}

function seen(): string[] {
  const out: string[] = []
  if (buttonsIn(document, '+ CHOOSE PUSH').length > 0) out.push('the slot is empty')
  for (const card of document.querySelectorAll<HTMLElement>(CARDS)) {
    const [, exercise, weight] = headingOf(card) ?? []
    if (!exercise) continue
    out.push(`${card.dataset.section === 'assist-push' ? 'in the slot' : 'beside it'}: ${exercise} @ ${weight}lb`)
    for (const row of buttonsIn(card, /^Set \d+:/)) {
      const [, number, lb, reps] = /^Set (\d+):\s*([\d.]+)lb× (\d+)/.exec(row.textContent!)!
      out.push(`${exercise} ${number}: done ${lb} x ${reps}${buttonsIn(row.parentElement, 'undo').length > 0 ? ' with undo' : ''}`)
    }
    const form = formIn(card)
    if (form) {
      const [lb, reps] = [...form.querySelectorAll<HTMLInputElement>('[data-testid="stepper-input"]')].map(input => input.value)
      out.push(`${exercise} ${/Set (\d+):/.exec(form.textContent!)![1]}: open ${lb} x ${reps}`)
    }
    const next = nextIn(card)
    if (next) {
      const texts = [...next.querySelectorAll('span')].map(span => span.textContent!.trim())
      const read = (pattern: RegExp) => texts.map(text => pattern.exec(text)?.[1]).find(Boolean)
      out.push(`${exercise} ${read(/^Set (\d+)$/)}: current ${read(/^([\d.]+)lb$/)} x ${read(/^× (\d+)$/)}${buttonsIn(next, 'REMOVE').length > 0 ? ' with REMOVE' : ''}`)
    }
    if (buttonsIn(card, '+ ADD SET').length > 0) out.push(`${exercise}: + ADD SET`)
  }
  for (const count of document.querySelectorAll('[data-layout-anchor="session-bar"] li button')) {
    if (/^(PUSH|DIPS|FLYES) \d/.test(count.textContent!.trim())) out.push(`bar: ${count.textContent!.trim()}`)
  }
  out.push(restOnPage())
  out.push(`held: ${workout.activeAccessories.map(a => `${a.exerciseName} ${a.loggedSets.map(set => `${set.weight} x ${set.reps}`).join(', ')}`).sort().join('; ')}`)
  return out
}

export const assistancePage = (plan: AssistancePlan): Page<State> => ({
  open: () => openWorkout(DAY, async () => {
    for (const [name, prescribed] of Object.entries(plan.exercises)) {
      const exerciseId = await db.exercises.add({ name, type: 'reps', category: 'push' } as never)
      await db.accessoryTrainingMaxes.add({ exerciseId, weight: prescribed / 0.75, incrementLb: 5, setAt: new Date() })
    }
  }),
  perform: async (_, action) => {
    nextTap()
    await perform(action)
    await settle()
  },
  seen: () => Promise.resolve(seen()),
})
