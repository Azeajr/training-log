import { vi } from 'vitest'
import { fireEvent } from '@solidjs/testing-library'
import HistoryEdit from '../screens/HistoryEdit'
import { db } from '../db/index'
import { gaps, recordSaveFailure, resetSaveFailures } from '../store/save-failure-store'
import { loadSettings } from '../store/settings-store'
import type { Set as TrainingSet, Settings } from '../types/domain'
import { answer, buttonsIn, showScreens, tap, tapNamed, waitUntil } from './page'
import { settle, type Page, type Rules } from './walk'

/**
 * What EDIT in History should do, and the real one. As in `workout-rules.ts`, the first half must
 * not come from the app.
 *
 * It comes down to one rule: SAVE makes the session what the page says, and nothing else does.
 */

type Block = 'MAIN' | 'FSL' | 'SQUAT' | 'JOKER'
/** `reps` is null on a set that was added and has none yet, `changed` since the last SAVE. */
interface LiftSet { block: Block; number: number; weight: number; reps: number | null; added?: boolean; changed?: boolean }
/** A set that failed to save during the workout. */
interface Lost { name: string; block: Block; number: number; weight: number; reps: number; is: 'open' | 'put back' | 'let go' }
interface CardSet { weight: number | null; reps: number | null; added?: boolean }
interface Card { exercise: string; /** The exercise it was opened as, null if it was added. */ was: string | null; sets: CardSet[]; note: string; changed?: boolean }
interface Session { sets: LiftSet[]; cards: Card[] }
interface State extends Session {
  lost: Lost[]
  saved: Session
  /** Exercises that were there and were taken away. */
  taken: string[]
  /** Since it was opened. It ends with a SAVE if there is a limit to it. */
  taps: number | 'over'
}

export interface EditPlan extends Partial<Session> {
  lost?: Omit<Lost, 'is'>[]
  /** Sets that get changed, by where they are: "MAIN 1". */
  change?: string[]
  /** Blocks that get sets, and how many sets they can have. */
  addTo?: Partial<Record<Block, number>>
  /** All there are, and how many sets a card can have. */
  exercises?: { names: string[]; upTo: number }
  /** How much is done before a SAVE, and then it starts over. There is no end to what exercises can go through. */
  most?: number
  also: ('BACK' | 'fail')[]
}

/** There are three main sets, and any number of the others. */
const IN_PLAN: Partial<Record<Block, number>> = { MAIN: 3 }
const BLOCKS: Block[] = ['MAIN', 'FSL', 'SQUAT', 'JOKER']
const TIMED = ['Plank']
const NEW_NOTE = 'slow ones'

const inBlock = (state: Session, block: Block) => state.sets.filter(set => set.block === block).sort((a, b) => a.number - b.number)
const at = (state: Session, place: string) => {
  const [block, position] = place.split(' ')
  return inBlock(state, block as Block)[Number(position) - 1] as LiftSet | undefined
}
const firstFree = (state: State, block: Block) => {
  const numbers = inBlock(state, block).map(set => set.number)
  for (let number = 1; ; number++) if (!numbers.includes(number)) return number
}
const isAmrap = ({ block, number }: Pick<LiftSet, 'block' | 'number'>) => block === 'MAIN' && number === 3
const isEmpty = (set: CardSet) => set.weight === null && set.reps === null

/** What the page would be if it were opened on this. */
const opened = (session: Session): Session => ({
  sets: session.sets.map(({ block, number, weight, reps }) => ({ block, number, weight, reps })),
  cards: session.cards.map(({ exercise, sets, note }) => ({ exercise, was: exercise, note, sets: sets.map(({ weight, reps }) => ({ weight, reps })) })),
})

/** What SAVE keeps: everything there is, but no set that was added and has nothing in it. */
const kept = (state: State): Session => opened({
  sets: state.sets.filter(set => set.reps !== null),
  cards: state.cards.flatMap(card => {
    const sets = card.sets.filter(set => !set.added || !isEmpty(set))
    // Added and left as it was, an exercise still says that it was done.
    const all = sets.length === 0 && card.was === null ? card.sets : sets
    return all.length > 0 || card.note ? [{ ...card, sets: all }] : []
  }),
})

export function historyEditRules(plan: EditPlan): Rules<State> {
  const { change = [], addTo = {}, exercises } = plan
  const start = (): State => {
    const saved = opened({ sets: plan.sets ?? [], cards: plan.cards ?? [] })
    return { ...structuredClone(saved), saved, lost: (plan.lost ?? []).map(lost => ({ ...lost, is: 'open' })), taken: [], taps: 0 }
  }

  function actions(state: State): string[] {
    if (state.taps === 'over') return ['start over']
    const out = ['SAVE']
    if (plan.also.includes('BACK')) out.push('BACK')
    if (plan.also.includes('fail')) out.push('SAVE, not saved')
    if (state.taps === plan.most) return out
    for (const place of change) if (at(state, place) && !at(state, place)!.changed) out.push(`change ${place}`)
    for (const [block, most] of Object.entries(addTo) as [Block, number][]) {
      if (inBlock(state, block).length < most) out.push(`+ ADD SET ${block}`)
    }
    for (const { name, is } of state.lost) if (is === 'open') out.push(`put back ${name}`, `let go ${name}`)
    if (!exercises) return out
    for (const card of state.cards) {
      const { exercise } = card
      out.push(`take away ${exercise}`)
      if (!card.changed && card.sets.length > 0) out.push(`change ${exercise}`)
      if (card.sets.length < exercises.upTo) out.push(`+ ADD SET ${exercise}`)
      out.push(card.note ? `clear note ${exercise}` : `note ${exercise}`)
      for (const other of exercises.names) if (!isThere(state, other)) out.push(`swap ${exercise} for ${other}`)
    }
    for (const other of exercises.names) if (!isThere(state, other)) out.push(`add ${other}`)
    return out
  }
  const isThere = (state: State, exercise: string) => state.cards.some(card => card.exercise === exercise)

  function step(before: State, action: string): State {
    if (action === 'SAVE, not saved') return before
    if (action === 'start over') return start()
    const state = structuredClone(before)
    if (action === 'BACK') return { ...state, ...opened(state.saved), lost: state.lost.map(lost => ({ ...lost, is: 'open' })), taken: [], taps: 0 }
    if (action === 'SAVE') {
      const saved = kept(state)
      const isSettled = (lost: Lost) => lost.is === 'let go'
        || state.sets.some(set => set.block === lost.block && set.number === lost.number && set.reps !== null && (set.added || set.changed))
      const lost = state.lost.filter(lost => !isSettled(lost)).map(lost => ({ ...lost, is: 'open' as const }))
      return { ...structuredClone(saved), saved, lost, taken: [], taps: plan.most ? 'over' : 0 }
    }
    if (plan.most) state.taps = Number(state.taps) + 1

    const [, what, name, , other] = /^(change|\+ ADD SET|put back|let go|take away|clear note|note|add|swap) (.+?)( for (\w+))?$/.exec(action)!
    const card = state.cards.find(c => c.exercise === name)
    if (what === 'put back' || what === 'let go') {
      const lost = state.lost.find(l => l.name === name)!
      lost.is = what === 'put back' ? 'put back' : 'let go'
      if (what === 'let go') return state
      const { block, number, weight, reps } = lost
      const there = state.sets.find(set => set.block === block && set.number === number)
      if (there) Object.assign(there, { weight, reps, changed: true })
      else state.sets.push({ block, number, weight, reps, added: true })
    } else if (what === '+ ADD SET' && card) card.sets.push({ weight: null, reps: null, added: true })
    else if (what === '+ ADD SET') {
      const block = name as Block
      state.sets.push({ block, number: firstFree(state, block), weight: inBlock(state, block).at(-1)?.weight ?? 0, reps: null, added: true })
    } else if (what === 'change') {
      // The last one of a card, with nothing in the ones before it if the card is new.
      const set = card ? card.sets.at(-1)! : at(state, name)!
      set.weight = (set.weight ?? 0) + 5
      if (!TIMED.includes(name)) set.reps = (set.reps ?? 0) + 1
      ;(card ?? at(state, name)!).changed = true
    } else if (what === 'take away') {
      state.cards = state.cards.filter(c => c !== card)
      if (card!.was) state.taken.push(card!.was)
    } else if (what === 'note') card!.note = NEW_NOTE
    else if (what === 'clear note') card!.note = ''
    else if (what === 'add') state.cards.push({ exercise: name, was: null, note: '', sets: [1, 2, 3].map(() => ({ weight: null, reps: null, added: true })) })
    else if (what === 'swap') {
      // Numbers of another kind mean nothing for it, and neither does what was said about the old one.
      if (TIMED.includes(name) !== TIMED.includes(other)) card!.sets = card!.sets.map(set => ({ ...set, weight: null, reps: null }))
      Object.assign(card!, { exercise: other, note: '', changed: false })
    }
    return state
  }

  const key = (state: State) => state.taps === 'over' ? 'over' : JSON.stringify([
    state.sets.map(set => [set.block, set.number, set.added, set.reps === null, set.changed]).sort(),
    state.lost.map(({ name, is }) => [name, is]),
    state.cards.map(card => [card.exercise, card.was, card.changed, card.note, card.sets.map(set => [set.added, isEmpty(set)])]).sort(),
    [...state.taken].sort(), state.taps,
  ])

  function expected(state: State): string[] {
    const open = state.lost.filter(lost => lost.is !== 'let go')
    const isChange = (lost: Lost) => state.sets.some(set => !set.added && set.block === lost.block && set.number === lost.number)
    return [
      ...BLOCKS.flatMap(block => inBlock(state, block).map((set, i) =>
        `${block} ${i + 1}: ${set.weight} x ${set.reps ?? 0}${isAmrap(set) ? ' AMRAP' : ''}${set.reps === null ? ', needs reps' : ''}`)),
      // This session has no warmups, and one can always have been left out.
      `can be added: ${['WARMUP', ...BLOCKS.filter(block => firstFree(state, block) <= (IN_PLAN[block] ?? Infinity))].join(', ')}`,
      ...(open.length > 0 ? [`${open.length} failed`] : []),
      ...open.map(lost => `failed: ${lost.name}, ${isChange(lost) ? 'APPL' : 'ADD'}${lost.is === 'open' ? isChange(lost) ? 'Y' : '' : isChange(lost) ? 'IED' : 'ED'}`),
      ...state.cards.map(card => `${card.exercise}: ${inWords(card, 0)}`),
      ...describe(state.saved),
      `History says: ${state.lost.map(lost => lost.name).join(', ') || 'nothing failed'}`,
    ]
  }

  return { start, actions, step, key, expected }
}

const inWords = ({ exercise, sets, note }: Pick<Card, 'exercise' | 'sets' | 'note'>, none: number | null) =>
  `${sets.map(set => `${set.weight ?? none} x ${TIMED.includes(exercise) ? 'time' : set.reps ?? none}`).join(', ')}${note ? ` "${note}"` : ''}`

/** The database, in words. An exercise counts its sets from 1 on. */
const describe = ({ sets, cards }: Session): string[] => [
  `saved: ${sets.map(set => `${set.block} ${set.number} ${set.weight} x ${set.reps}${isAmrap(set) ? ' AMRAP' : ''}`).sort().join(', ')}`,
  ...cards.map(card => `saved ${card.exercise}: ${inWords(card, null)}`),
]

// ── The real one ──────────────────────────────────────────────────────────────

const SQUAT = 2
const EXERCISES = ['Dips', 'Row', 'Plank']
const TYPE: Record<Block, TrainingSet['type']> = { MAIN: 'main', FSL: 'fsl', SQUAT: 'cross', JOKER: 'joker' }
const idOf = (exercise: string) => EXERCISES.indexOf(exercise) + 1
const EDIT = '/history/1/edit'

const blockOf = (block: string) =>
  [...document.querySelectorAll('h3')].find(h => h.textContent!.trim() === (block === 'SQUAT' ? 'CROSS · SQUAT' : block))?.parentElement
const rowsOf = (block: string) =>
  [...blockOf(block)?.children ?? []].filter((el): el is HTMLElement => el.tagName === 'DIV')
const cardOf = (exercise: string) =>
  [...document.querySelectorAll('h3')].find(h => h.textContent!.trim() === exercise)?.closest<HTMLElement>('.border.p-3')
const valuesIn = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLInputElement>(`input[aria-label="${name}"]`)].map(input => Number(input.value))
/** Two presses of + on the weight, one on the reps. */
const dialUp = (row: () => HTMLElement, fields = ['weight', 'weight', 'reps']) => fields.forEach(field => tapNamed(row(), `Increase ${field}`))
const setsIn = (card: HTMLElement) => [...card.querySelectorAll<HTMLElement>('.py-1.pl-2')]

const open = () => showScreens(EDIT, {
  '/history/:sessionId/edit': HistoryEdit, '/history': () => <p>History</p>,
}, () => buttonsIn(document, 'SAVE').length > 0)

async function perform(action: string): Promise<void> {
  if (action.startsWith('SAVE') || action === 'BACK') {
    const fails = action.endsWith('not saved')
    // The last thing to be written, so everything before it has to be taken back.
    if (fails) vi.spyOn(db.sessions, 'update').mockRejectedValueOnce(new Error('disk full'))
    tap(document, action === 'BACK' ? '← BACK' : 'SAVE CHANGES')
    await waitUntil(() => location.pathname === '/history')
    vi.restoreAllMocks()
    if (fails !== (location.pathname !== '/history')) throw new Error(fails ? 'it left, and what was on the page is gone' : `${action} did not leave`)
    if (!fails) await open()
    return
  }
  const [, what, name, , other] = /^(change|\+ ADD SET|put back|let go|take away|clear note|note|add|swap) (.+?)( for (\w+))?$/.exec(action)!
  const card = cardOf(name)
  if (what === 'put back') fireEvent.click(document.querySelector(`[aria-label^="ADD ${name}"], [aria-label^="APPLY ${name}"]`)!)
  else if (what === 'let go') fireEvent.click(document.querySelector(`[aria-label^="Dismiss unsaved ${name}"]`)!)
  else if (what === '+ ADD SET' && card) tap(card, '+ ADD SET')
  else if (what === '+ ADD SET') tap(blockOf(name) ?? document, blockOf(name) ? '+ ADD SET' : `+ ADD ${name} SET`)
  else if (what === 'change' && card) dialUp(() => setsIn(cardOf(name)!).at(-1)!, TIMED.includes(name) ? ['weight', 'weight'] : undefined)
  else if (what === 'change') {
    const [block, position] = name.split(' ')
    dialUp(() => rowsOf(block)[Number(position) - 1])
  } else if (what === 'take away') tapNamed(card, `Remove ${name}`)
  else if (what === 'note' || what === 'clear note') fireEvent.input(card!.querySelector('textarea')!, { target: { value: what === 'note' ? NEW_NOTE : '' } })
  else {
    if (what === 'add') tap(document, '+ ADD ACCESSORY')
    else tapNamed(card, `Swap ${name}`)
    await answer(new RegExp(`^${other ?? name}`, 'i'))
  }
  await settle()
}

async function seen(): Promise<string[]> {
  const out: string[] = []
  for (const block of BLOCKS) {
    rowsOf(block).forEach((row, i) => {
      const text = row.textContent!
      out.push(`${block} ${i + 1}: ${valuesIn(row, 'weight')} x ${valuesIn(row, 'reps')}${text.includes('AMRAP') ? ' AMRAP' : ''}${text.includes('needs reps') ? ', needs reps' : ''}`)
    })
  }
  const offers = [...document.querySelectorAll('button')].filter(button => button.textContent!.startsWith('+ ADD') && !button.closest('.border.p-3'))
  const names = offers.map(button => /^\+ ADD (?:SET to )?(.+?)(?: SET)?$/.exec(button.getAttribute('aria-label') ?? button.textContent!)?.[1])
  out.push(`can be added: ${names.filter(name => name !== 'ACCESSORY').join(', ')}`)

  const box = [...document.querySelectorAll('.border-danger')].find(el => el.textContent!.includes('failed to save'))
  if (box) out.push(`${/^\d+/.exec(box.textContent!)![0]} failed`)
  for (const button of box?.querySelectorAll('button[aria-label]') ?? []) {
    const [, does, name] = /^(ADD|ADDED|APPLY|APPLIED) (.+?) · /.exec(button.getAttribute('aria-label')!) ?? []
    if (does) out.push(`failed: ${name}, ${does}`)
  }
  for (const exercise of EXERCISES) {
    const card = cardOf(exercise)
    if (!card) continue
    const reps = valuesIn(card, 'reps')
    const sets = valuesIn(card, 'weight').map((weight, i) => ({ weight, reps: reps[i] ?? 0 }))
    out.push(`${exercise}: ${inWords({ exercise, sets, note: card.querySelector('textarea')!.value }, 0)}`)
  }

  const sets = await db.sets.toArray()
  const blockIn = (set: TrainingSet) => BLOCKS.find(block => TYPE[block] === set.type)!
  const accessorySets = await db.accessorySets.toArray()
  const notes = await db.accessoryNotes.toArray()
  out.push(...describe({
    sets: sets.map(set => ({ block: blockIn(set), number: set.setNumber, weight: set.weight, reps: set.reps })),
    cards: EXERCISES.map((exercise): Card => ({
      exercise, was: null, note: notes.filter(note => note.exerciseId === idOf(exercise)).map(note => note.notes).join('" and "'),
      sets: accessorySets.filter(set => set.exerciseId === idOf(exercise)).sort((a, b) => a.setNumber - b.setNumber),
    })).filter(card => card.sets.length > 0 || card.note),
  }))
  out.push(`History says: ${gaps().map(gap => gap.describe.split(' · ')[0]).join(', ') || 'nothing failed'}`)

  // Never expected.
  for (const set of sets) if (set.isAmrap !== isAmrap({ block: blockIn(set), number: set.setNumber }) || (set.liftId ?? null) !== (set.type === 'cross' ? SQUAT : null)) out.push(`${set.type} ${set.setNumber} was saved as something else`)
  for (const exercise of EXERCISES) {
    const numbers = accessorySets.filter(set => set.exerciseId === idOf(exercise)).map(set => set.setNumber).sort()
    if (numbers.some((number, i) => number !== i + 1)) out.push(`${exercise} is numbered ${numbers.join(', ')}`)
  }
  return out
}

/** Bench in week 1, with the squat as its cross-lift. */
export function historyEditPage(plan: EditPlan): Page<State> {
  const start = async () => {
    vi.restoreAllMocks()
    resetSaveFailures()
    await Promise.all([
      db.lifts, db.trainingMaxes, db.cycles, db.sessions, db.sets, db.liftSupplementals, db.settings,
      db.exercises, db.accessorySets, db.accessoryNotes,
    ].map(table => table.clear()))
    await db.lifts.add({ id: 1, name: 'Bench', order: 1, progressionIncrement: 5, baseWeight: 95, liftType: 'upper' })
    await db.lifts.add({ id: SQUAT, name: 'Squat', order: 2, progressionIncrement: 10, baseWeight: 135, liftType: 'lower' })
    await db.trainingMaxes.add({ liftId: SQUAT, weight: 300, setAt: new Date() })
    await db.liftSupplementals.add({ liftId: 1, movementLiftId: SQUAT, weightMode: 'fsl', percent: null, sets: 5, reps: 10, order: 1 })
    await db.settings.add({ id: 1, restTimer1: 90, restTimer2: 180, restTimerFail: 300, supplementalTemplate: 'fsl' } as Settings)
    await loadSettings()
    await db.cycles.add({ id: 1, number: 1, startDate: new Date(), endDate: null })
    await db.sessions.add({ id: 1, cycleId: 1, liftId: 1, week: 1, date: new Date('2026-12-28'), notes: null, status: 'completed' })
    for (const [i, name] of EXERCISES.entries()) await db.exercises.add({ id: i + 1, name, type: TIMED.includes(name) ? 'timed' : 'reps', category: 'push' })
    const asSaved = ({ block, number, weight, reps }: Pick<LiftSet, 'block' | 'number' | 'weight' | 'reps'>) => ({
      type: TYPE[block], setNumber: number, weight, reps: reps!, isAmrap: isAmrap({ block, number }), bandLoad: null, liftId: block === 'SQUAT' ? SQUAT : null,
    })
    for (const set of plan.sets ?? []) await db.sets.add({ sessionId: 1, ...asSaved(set) })
    for (const { exercise, sets, note } of plan.cards ?? []) {
      for (const [i, { weight, reps }] of sets.entries()) await db.accessorySets.add({ sessionId: 1, exerciseId: idOf(exercise), setNumber: i + 1, weight, reps, duration: null, distance: null })
      if (note) await db.accessoryNotes.add({ sessionId: 1, exerciseId: idOf(exercise), notes: note })
    }
    for (const lost of plan.lost ?? []) recordSaveFailure({ sessionId: 1, set: asSaved(lost), describe: `${lost.name} · ${lost.weight}lb × ${lost.reps}`, message: 'disk full' })
    await open()
  }
  return { open: start, perform: (_, action) => action === 'start over' ? start() : perform(action), seen }
}
