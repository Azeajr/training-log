import { vi } from 'vitest'
import { createRoot } from 'solid-js'
import { fireEvent } from '@solidjs/testing-library'
import { db } from '../db/index'
import { savePtRoutine } from '../lib/pt'
import PT from '../screens/PT'
import PtRun from '../screens/PtRun'
import { clearAllPtRuns, setupPtRunPersistence } from '../store/pt-store'
import { answer, buttonsIn, dialog, showScreens, tap, tapNamed, waitUntil } from './page'
import { settle, type Page, type Rules } from './walk'

/**
 * What PT should do, and the real one: the list of routines, a run of some of them, and a run that
 * is over and gets corrected. As in `workout-rules.ts`, the rules must not come from the app.
 */

interface PtSet { done: boolean; weight: number; reps: number }
/** A set that is open for a change: what it said, and what it says by now. */
interface Open { index: number; weight: number; reps: number; was: { weight: number; reps: number } }
/** The sets of one exercise. Every routine here has one: 20lb for 10 reps. */
interface SetList { sets: PtSet[]; open: Open | null }

const PRESCRIBED = { weight: 20, reps: 10 }
const EXERCISE: Record<string, string> = { Knee: 'Step up', Hip: 'Bridge' }
const fresh = (count: number): SetList => ({ sets: Array.from({ length: count }, () => ({ done: false, ...PRESCRIBED })), open: null })
const isTyped = ({ open }: SetList) => !!open && (open.weight !== open.was.weight || open.reps !== open.was.reps)
const countOf = (lists: SetList[]) => {
  const sets = lists.flatMap(list => list.sets)
  return `${sets.filter(set => set.done).length}/${sets.length}`
}

/** Everything a list offers. A run that is over has nothing left to log. */
function listActions(name: string, list: SetList, upTo: number, isOver = false): string[] {
  const { sets, open } = list
  const out = sets.flatMap((_, i) => open?.index === i ? [] : [`tick ${name} ${i + 1}`, `open ${name} ${i + 1}`, `take away ${name} ${i + 1}`])
  if (open) {
    if (!isTyped(list)) out.push(`type ${name}`)
    if (!isOver && !sets[open.index].done) out.push(`LOG SET ${name}`)
    out.push(`keep ${name}`, `CANCEL ${name}`)
  }
  if (sets.length < upTo) out.push(`+ ADD SET ${name}`)
  return out
}
const LIST_ACTION = /^(tick|open|take away|type|LOG SET|keep|CANCEL|\+ ADD SET) (\w+) ?(\d*)$/

/** Changes `list`, and says whether what it holds is another now. */
function listStep(list: SetList, what: string, index: number): boolean {
  const { sets, open } = list
  if (what === 'tick') sets[index].done = !sets[index].done
  else if (what === 'open') {
    // One that has something typed in it has to be settled first.
    if (!isTyped(list)) {
      const { weight, reps } = sets[index]
      list.open = { index, weight, reps, was: { weight, reps } }
    }
    return false
  } else if (what === 'take away') {
    sets.splice(index, 1)
    if (open && open.index > index) open.index--
  } else if (what === 'type') {
    open!.weight += 2.5
    open!.reps += 1
    return false
  } else if (what === 'LOG SET' || what === 'keep') {
    const isOther = isTyped(list) || what === 'LOG SET'
    // Another weight is for the sets after it too, up to the first that is done. Reps are its own.
    if (open!.weight !== open!.was.weight) {
      for (let i = open!.index + 1; i < sets.length && !sets[i].done; i++) sets[i].weight = open!.weight
    }
    Object.assign(sets[open!.index], { weight: open!.weight, reps: open!.reps })
    if (what === 'LOG SET') sets[open!.index].done = true
    list.open = null
    return isOther
  } else if (what === 'CANCEL') {
    list.open = null
    return false
  } else sets.push({ done: false, weight: sets.at(-1)?.weight ?? PRESCRIBED.weight, reps: PRESCRIBED.reps })
  return true
}

const inWords = ({ done, weight, reps }: PtSet) => `${done ? '[x]' : '[ ]'} ${weight} x ${reps}`
const listLines = (name: string, { sets, open }: SetList, isOver = false): string[] => {
  const next = sets.findIndex(set => !set.done)
  return sets.map((set, i) => open?.index === i
    ? `${name} ${i + 1}: open ${open.weight} x ${open.reps}${isOver || set.done ? '' : ', LOG SET'}`
    : `${name} ${i + 1}: ${inWords(set)}${i === next ? ' next' : ''}`)
}
const listKey = (list: SetList) => [list.sets.map(set => `${set.done ? 'x' : '-'}${set.weight === PRESCRIBED.weight ? '' : 'w'}`).join(' '), list.open?.index, isTyped(list)]

// ── Routines and runs ─────────────────────────────────────────────────────────

interface Finished { name: string; sets: PtSet[] }
interface State {
  screen: 'PT' | 'run'
  running: Record<string, SetList>
  /** Chosen on the PT screen, to be started together. */
  chosen: string[]
  away: Record<string, 'archived' | 'deleted'>
  finished: Finished[]
}

export interface PtPlan {
  /** How many sets each prescribes. */
  routines: Record<string, number>
  /** Sets in a list, and runs that get finished. */
  upTo: { sets: number; finished: number }
  also: ('archive' | 'fail' | 'set list' | 'together')[]
}

export function ptRules({ routines, upTo, also }: PtPlan): Rules<State> {
  const names = Object.keys(routines)
  const listed = (state: State) => names.filter(name => !state.away[name])
  const lists = (state: State) => Object.values(state.running)
  const nothingDone = (state: State) => lists(state).every(list => list.sets.every(set => !set.done))

  function actions(state: State): string[] {
    const running = names.filter(name => state.running[name])
    if (state.screen === 'PT') {
      const out = listed(state).flatMap(name => [
        `${state.running[name] ? 'RESUME' : 'START'} ${name}`,
        ...(also.includes('together') && !state.running[name] ? [`choose ${name}`] : []),
        ...(also.includes('archive') ? [`archive ${name}`, `delete ${name}`] : []),
      ])
      for (const name of names) if (state.away[name] === 'archived') out.push(`RESTORE ${name}`, `delete ${name}`)
      if (running.length > 0) out.push('RESUME PT SESSION')
      if (state.chosen.length > 0) out.push('start what is chosen')
      return out
    }

    const isPending = lists(state).some(isTyped)
    const out = running.flatMap(name => also.includes('set list') ? listActions(name, state.running[name], upTo.sets) : [`tick ${name} 1`])
    out.push(...isPending ? ['BACK, LEAVE', 'BACK, STAY'] : ['BACK'])
    out.push(...nothingDone(state) ? ['DISCARD'] : ['DISCARD, DISCARD', 'DISCARD, CANCEL'])
    if (state.finished.length < upTo.finished) {
      out.push(...isPending || !nothingDone(state) ? ['FINISH'] : ['FINISH, SAVE', 'FINISH, CANCEL'])
      if (also.includes('fail') && !isPending && !nothingDone(state)) out.push('FINISH, not saved')
    }
    return out
  }

  function step(before: State, action: string): State {
    if (/, (STAY|CANCEL|not saved)$/.test(action)) return before
    const state = structuredClone(before)
    const go = (screen: State['screen']) => {
      state.screen = screen
      // A choice, and what is typed but not kept, go with the screen.
      state.chosen = []
      for (const list of lists(state)) list.open = null
    }
    const run = (name: string) => { state.running[name] ??= fresh(routines[name]) }

    const [, what, name, number] = LIST_ACTION.exec(action) ?? []
    if (what) {
      listStep(state.running[name], what, Number(number) - 1)
      return state
    }
    if (action === 'RESUME PT SESSION') go('run')
    else if (action === 'start what is chosen') {
      state.chosen.forEach(run)
      go('run')
    } else if (action.startsWith('BACK')) go('PT')
    else if (action.startsWith('DISCARD')) {
      state.running = {}
      go('PT')
    } else if (action.startsWith('FINISH')) {
      // Not with something typed and not kept, and not with an exercise that has no sets at all.
      if (lists(state).some(isTyped) || lists(state).some(list => list.sets.length === 0)) return before
      state.finished.push(...Object.entries(state.running).map(([name, { sets }]) => ({ name, sets })))
      state.running = {}
      go('PT')
    } else {
      const [verb, name] = action.split(' ')
      if (verb === 'START' || verb === 'RESUME') {
        run(name)
        go('run')
      } else if (verb === 'choose') {
        state.chosen = state.chosen.includes(name) ? state.chosen.filter(other => other !== name) : [...state.chosen, name]
      } else if (verb === 'RESTORE') delete state.away[name]
      else {
        // An archived one keeps its runs, the one that is under way too. A deleted one takes them along.
        state.away[name] = verb === 'archive' ? 'archived' : 'deleted'
        state.chosen = state.chosen.filter(other => other !== name)
        if (verb === 'delete') {
          delete state.running[name]
          state.finished = state.finished.filter(run => run.name !== name)
        }
      }
    }
    return state
  }

  const key = (state: State) => JSON.stringify([
    state.screen, names.map(name => state.running[name] && listKey(state.running[name])), state.chosen, state.away, state.finished.map(run => run.name),
  ])

  function expected(state: State): string[] {
    const running = names.filter(name => state.running[name])
    const many = running.length === 1 ? '1 routine' : `${running.length} routines`
    const here = state.screen === 'run' ? [
      `run of ${running.length === 1 ? running[0] : 'PT SESSION'}, ${countOf(lists(state))}`,
      ...running.flatMap(name => listLines(name, state.running[name])),
    ] : [
      ...listed(state).map(name => `${name}: ${state.running[name] ? 'RESUME' : 'START'}${state.running[name] || state.chosen.includes(name) ? ', chosen' : ''}`),
      ...names.filter(name => state.away[name] === 'archived').map(name => `${name}: archived`),
      ...(running.length > 0 ? [`RESUME PT SESSION . ${many}`] : []),
      ...(listed(state).length > 0 ? [`${running.length > 0 ? 'ADD TO SESSION' : 'START SESSION'} (${state.chosen.length})`] : []),
      `PT HISTORY: ${state.finished.map(run => `${run.name} ${countOf([{ sets: run.sets, open: null }])}`).sort().join(', ') || 'nothing'}`,
    ]
    return [...here, `under way: ${running.map(name => `${name} ${state.running[name].sets.map(set => set.done ? 'x' : '-').join('')}`).join(', ') || 'nothing'}`, saved(state.finished)]
  }

  return { start: () => ({ screen: 'PT', running: {}, chosen: [], away: {}, finished: [] }), actions, step, key, expected }
}

const saved = (runs: Finished[]) => `saved: ${runs.map(run => `${run.name} ${run.sets.map(inWords).join(', ')}`).sort().join('; ') || 'nothing'}`

// ── A run that is over ────────────────────────────────────────────────────────

/** Two runs of Knee, a minute apart. The second is there to be opened and edited in between, so little is done to it. */
interface PastRun { sets: PtSet[]; edit: { list: SetList; isOther: boolean } | null }
interface PastState { runs: (PastRun | null)[]; unfolded: number | null }

export interface PastPlan { sets: number; upTo: number; also: ('delete' | 'fail')[] }

export function pastRunRules({ sets, upTo, also }: PastPlan): Rules<PastState> {
  const isUnsaved = ({ edit }: PastRun) => !!edit && (edit.isOther || isTyped(edit.list))
  const nameOf = (run: number) => `run ${run + 1}`

  function actions(state: PastState): string[] {
    const out = state.runs.flatMap((run, i) => run ? [`fold ${nameOf(i)}`, ...(also.includes('delete') ? [`delete ${nameOf(i)}`] : [])] : [])
    const edit = state.unfolded === null ? null : state.runs[state.unfolded]!.edit
    if (state.unfolded === null) return out
    if (!edit) return [...out, 'EDIT RUN']
    if (state.unfolded > 0) return [...out, 'DISCARD CHANGES']
    out.push(...listActions('Knee', edit.list, upTo, true), 'DISCARD CHANGES', 'SAVE CHANGES')
    if (also.includes('fail') && !isTyped(edit.list) && edit.list.sets.length > 0) out.push('SAVE CHANGES, not saved')
    return out
  }

  function step(before: PastState, action: string): PastState {
    if (action.endsWith(', not saved')) return before
    const state = structuredClone(before)
    const here = state.unfolded === null ? null : state.runs[state.unfolded]
    const [, what, , number] = LIST_ACTION.exec(action) ?? []
    if (what) here!.edit!.isOther = listStep(here!.edit!.list, what, Number(number) - 1) || here!.edit!.isOther
    else if (action.startsWith('fold')) {
      // An edit waits for its run to be unfolded again.
      const run = Number(action.at(-1)) - 1
      state.unfolded = state.unfolded === run ? null : run
    } else if (action.startsWith('delete')) {
      const run = Number(action.at(-1)) - 1
      state.runs[run] = null
      if (state.unfolded === run) state.unfolded = null
    } else if (action === 'EDIT RUN') here!.edit = { list: { sets: structuredClone(here!.sets), open: null }, isOther: false }
    else if (action === 'DISCARD CHANGES') here!.edit = null
    else if (action === 'SAVE CHANGES') {
      // Not with something typed and not applied, and a run with nothing left in it is deleted, not saved.
      if (isTyped(here!.edit!.list) || here!.edit!.list.sets.length === 0) return before
      here!.sets = here!.edit!.list.sets
      here!.edit = null
    }
    return state
  }

  const key = (state: PastState) => JSON.stringify([
    state.unfolded, state.runs.map(run => run && [run.edit && [listKey(run.edit.list), run.edit.isOther], run.sets.map(set => set.weight === PRESCRIBED.weight).join()]),
  ])

  const expected = (state: PastState): string[] => [
    ...state.runs.flatMap((run, i) => {
      if (!run) return []
      const lines = [`${nameOf(i)}: ${countOf([{ sets: run.sets, open: null }])}${isUnsaved(run) ? ', UNSAVED CHANGES' : ''}`]
      if (state.unfolded !== i) return lines
      return [...lines, ...run.edit ? listLines('Knee', run.edit.list, true) : run.sets.map((set, n) => `Knee ${n + 1}: ${inWords(set)}`)]
    }),
    ...(state.runs.every(run => !run) ? ['PT HISTORY: nothing'] : []),
    saved(state.runs.flatMap(run => run ? [{ name: 'Knee', sets: run.sets }] : [])),
  ]

  const run = (): PastRun => ({ sets: Array.from({ length: sets }, (_, i) => ({ done: i === 0, ...PRESCRIBED })), edit: null })
  return { start: () => ({ runs: [run(), run()], unfolded: null }), actions, step, key, expected }
}

// ── The real one ──────────────────────────────────────────────────────────────

const cardOf = (name: string) => {
  const title = [...document.querySelectorAll('h3, fieldset div')].find(el => el.childElementCount === 0 && el.textContent === EXERCISE[name])
  if (!title) throw new Error(`there is no ${EXERCISE[name]} on the page`)
  return title.parentElement!
}
const rowsOf = (name: string) =>
  [...buttonsIn(cardOf(name), '+ ADD SET')[0].parentElement!.children].filter((el): el is HTMLElement => el.tagName === 'DIV')
const openRow = (name: string) => rowsOf(name).find(row => buttonsIn(row, 'CANCEL').length > 0)
const textsIn = (root: ParentNode) => [...root.querySelectorAll('span')].map(span => span.textContent!.trim())
const readSet = (root: HTMLElement) => {
  const texts = textsIn(root)
  const read = (pattern: RegExp) => texts.map(text => pattern.exec(text)?.[1]).find(Boolean)
  return `${root.textContent!.includes('[x]') ? '[x]' : '[ ]'} ${read(/^([\d.]+)lb$/)} x ${read(/^× (\d+) reps/)}`
}

/** What is done in a list of sets, wherever that is. */
async function performInList(what: string, name: string, index: number): Promise<void> {
  const row = rowsOf(name)[index]
  if (what === 'tick') fireEvent.click(row.querySelector('[role="checkbox"]')!)
  else if (what === 'open') tap(row, /reps/)
  else if (what === 'take away') {
    tapNamed(row, `Remove ${EXERCISE[name]} set ${index + 1}`)
    tap(rowsOf(name)[index], 'yes')
  } else if (what === 'type') {
    const number = rowsOf(name).indexOf(openRow(name)!) + 1
    for (const field of ['weight', 'reps']) tapNamed(openRow(name), `Increase set ${number} ${field}`)
  } else if (what === 'keep') tap(openRow(name), /^(SAVE|APPLY) SET CHANGES$/)
  else if (what === '+ ADD SET') tap(cardOf(name), what)
  else tap(openRow(name), what)
  await settle()
}

const seenInList = (name: string): string[] => rowsOf(name).map((row, i) => {
  if (row !== openRow(name)) return `${name} ${i + 1}: ${readSet(row)}${textsIn(row).includes('next') ? ' next' : ''}`
  const valueOf = (field: string) => row.querySelector<HTMLInputElement>(`input[aria-label="set ${i + 1} ${field}"]`)!.value
  return `${name} ${i + 1}: open ${valueOf('weight')} x ${valueOf('reps')}${buttonsIn(row, 'LOG SET').length > 0 ? ', LOG SET' : ''}`
})

async function savedRuns(): Promise<string> {
  const [routines, sessions, checks] = await Promise.all([db.ptRoutines.toArray(), db.ptSessions.toArray(), db.ptSetChecks.toArray()])
  return saved(sessions.map(session => ({
    name: routines.find(routine => routine.id === session.routineId)?.name ?? 'a deleted routine',
    sets: checks.filter(check => check.sessionId === session.id).sort((a, b) => a.setNumber - b.setNumber)
      .map(({ done, weight, reps }) => ({ done, weight: weight!, reps: reps! })),
  })))
}

const isUp = () => location.pathname === '/pt'
  ? !document.body.textContent!.includes('Loading…') && document.body.textContent!.includes('PT HISTORY')
  : buttonsIn(document, '+ ADD SET').length > 0
const openPt = () => showScreens('/pt', { '/pt': PT, '/pt/run': PtRun, '/pt/:routineId/run': PtRun }, isUp)

/** An empty database with these routines in it, and nothing under way. */
async function startOver(routines: Record<string, number>): Promise<void> {
  vi.restoreAllMocks()
  clearAllPtRuns()
  await Promise.all([db.ptRoutines, db.ptExercises, db.ptSessions, db.ptSetChecks, db.ptNotes].map(table => table.clear()))
  for (const [name, sets] of Object.entries(routines)) {
    await savePtRoutine(db, { name, exercises: [{
      name: EXERCISE[name], sets, measure: 'reps', targetReps: PRESCRIBED.reps, resistanceKind: 'weight', resistanceWeight: PRESCRIBED.weight,
    }] })
  }
}

/** Keeps the stored copy up to date, as the app does. Once a file. */
export const persistPtRuns = () => createRoot(() => { setupPtRunPersistence() })

export const ptPage = (plan: PtPlan): Page<State> => ({
  open: async () => {
    await startOver(plan.routines)
    await openPt()
  },
  perform: async (state, action) => {
    const [, what, name, number] = LIST_ACTION.exec(action) ?? []
    if (what) return performInList(what, name, Number(number) - 1)
    const [verb, second] = action.split(/,? /)
    const rowOf = (name: string) => {
      const title = [...document.querySelectorAll('div, span')].find(el => el.childElementCount === 0 && el.textContent === name)
      return title!.closest<HTMLElement>('.border.px-3')
    }
    if (action === 'RESUME PT SESSION') tap(document, /^RESUME PT SESSION/)
    else if (action === 'start what is chosen') tap(document, /^(START SESSION|ADD TO SESSION)/)
    else if (verb === 'BACK') tap(document, 'BACK TO ROUTINES')
    else if (verb === 'DISCARD' || verb === 'FINISH') {
      if (action.endsWith('not saved')) vi.spyOn(db.ptSetChecks, 'bulkAdd').mockRejectedValueOnce(new Error('disk full'))
      tap(document, verb === 'FINISH' ? /^FINISH/ : verb)
    } else if (verb === 'choose') tapNamed(document, `Include ${second}`)
    else if (verb === 'archive' || (verb === 'delete' && !state.away[second])) {
      tapNamed(document, `Remove ${second}`)
      await answer(verb === 'archive' ? 'ARCHIVE' : /^DELETE/)
    } else if (verb === 'delete') {
      tapNamed(document, `Delete ${second}`)
      await answer('DELETE')
    } else tap(rowOf(second), verb)

    // A question where none is expected, or none where one is, is a mistake of its own.
    await settle()
    const [, reply] = /, (LEAVE|STAY|DISCARD|CANCEL|SAVE)$/.exec(action) ?? []
    if (!reply && dialog()) throw new Error(`it asks "${dialog()!.textContent}"`)
    if (reply) await answer(reply)
    await waitUntil(isUp)
    vi.restoreAllMocks()
  },
  seen: async () => {
    const out: string[] = []
    const text = document.body.textContent!
    if (location.pathname === '/pt') {
      for (const name of Object.keys(plan.routines)) {
        const include = document.querySelector(`[aria-label="Include ${name}"]`)
        if (include) out.push(`${name}: ${buttonsIn(include.closest('.border.px-3'), /^(START|RESUME)$/)[0].textContent}${include.getAttribute('aria-checked') === 'true' ? ', chosen' : ''}`)
        if (document.querySelector(`[aria-label="Delete ${name}"]`)) out.push(`${name}: archived`)
      }
      out.push(...buttonsIn(document, /^(RESUME PT|START SESSION|ADD TO SESSION)/).map(button => button.textContent!.trim()))
      const runs = [...document.querySelectorAll('[data-slot="collapsible-trigger"]')].map(row => `${/(Knee|Hip)/.exec(row.textContent!)![1]} ${/\d+\/\d+$/.exec(row.textContent!)}`)
      out.push(`PT HISTORY: ${runs.sort().join(', ') || 'nothing'}`)
    } else {
      const names = Object.keys(plan.routines).filter(name => [...document.querySelectorAll('h3')].some(h => h.textContent === EXERCISE[name]))
      out.push(`run of ${/(PT SESSION|Knee|Hip)[ .]+\d+\/\d+/i.exec(text)?.[1]}, ${/(\d+\/\d+) DONE/.exec(text)?.[1]}`, ...names.flatMap(seenInList))
    }
    const { state, paused } = JSON.parse(localStorage.getItem('pt-run')!) as { state: StoredRun; paused: Record<string, StoredRun> }
    const routines = await db.ptRoutines.toArray()
    const stored = [state, ...Object.values(paused)].filter(run => run.routineId !== null).map(run =>
      `${routines.find(routine => routine.id === run.routineId)?.name} ${Object.values(run.sets).flat().map(set => set.done ? 'x' : '-').join('')}`)
    out.push(`under way: ${stored.sort((a, b) => Object.keys(plan.routines).indexOf(a.split(' ')[0]) - Object.keys(plan.routines).indexOf(b.split(' ')[0])).join(', ') || 'nothing'}`, await savedRuns())
    return out
  },
})
interface StoredRun { routineId: number | null; sets: Record<string, { done: boolean }[]> }

export const pastRunPage = (plan: PastPlan): Page<PastState> => {
  const rowOf = (run: number) => [...document.querySelectorAll<HTMLElement>('.border-b.py-2')].find(row => row.textContent!.includes(`5:0${run}`))
  return {
    open: async () => {
      await startOver({ Knee: plan.sets })
      const [exercise] = await db.ptExercises.toArray()
      for (const run of [1, 2]) {
        const sessionId = await db.ptSessions.add({ routineId: exercise.routineId, date: new Date(`2026-12-28T17:0${run}:00`), notes: null })
        for (let i = 0; i < plan.sets; i++) {
          await db.ptSetChecks.add({ sessionId, ptExerciseId: exercise.id!, setNumber: i + 1, done: i === 0, ...PRESCRIBED, recorded: true, measure: 'reps', resistanceKind: 'weight' })
        }
      }
      await openPt()
    },
    perform: async (_, action) => {
      const [, what, name, number] = LIST_ACTION.exec(action) ?? []
      if (what) return performInList(what, name, Number(number) - 1)
      const run = Number(action.at(-1))
      if (action.startsWith('fold')) fireEvent.click(rowOf(run)!.querySelector('[data-slot="collapsible-trigger"]')!)
      else if (action.startsWith('delete')) {
        fireEvent.click(rowOf(run)!.querySelector('[aria-label^="Delete Knee run"]')!)
        await answer('DELETE')
      } else {
        if (action.endsWith('not saved')) vi.spyOn(db.ptSetChecks, 'bulkAdd').mockRejectedValueOnce(new Error('disk full'))
        tap(document, action.replace(', not saved', ''))
      }
      await waitUntil(isUp)
      vi.restoreAllMocks()
    },
    seen: async () => {
      const out: string[] = []
      for (const run of [1, 2]) {
        const row = rowOf(run)
        if (!row) continue
        const trigger = row.querySelector('[data-slot="collapsible-trigger"]')!
        out.push(`run ${run}: ${/\d+\/\d+$/.exec(trigger.textContent!)}${trigger.textContent!.includes('UNSAVED CHANGES') ? ', UNSAVED CHANGES' : ''}`)
        if (buttonsIn(row, 'SAVE CHANGES').length > 0) out.push(...seenInList('Knee'))
        else if (buttonsIn(row, 'EDIT RUN').length > 0) {
          out.push(...[...row.querySelectorAll('.flex.gap-2.text-xs')].map((line, i) => {
            const [tick, what] = [...line.children].map(el => el.textContent!)
            const [, weight, reps] = /^([\d.]+) lb \. (\d+) reps$/.exec(what) ?? []
            return `Knee ${i + 1}: ${tick.slice(0, 3)} ${weight} x ${reps}`
          }))
        }
      }
      if (document.body.textContent!.includes('No PT runs recorded yet.')) out.push('PT HISTORY: nothing')
      out.push(await savedRuns())
      return out
    },
  }
}
