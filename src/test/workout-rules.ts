import type { Rules } from './walk'

/**
 * What a workout should do, said a second time and in another way than `screens/Workout.tsx`.
 *
 * Nothing here may come from the app, weights included: the two are only worth comparing while
 * they can disagree. If a rule of the screen changes, change it here by hand.
 */

export type Kind = 'warmup' | 'main' | 'joker' | 'supplemental'
/** Settings has more of them. These two go by a main set and by the training max, and differ in reps. */
export type Scheme = 'FSL' | 'BBB'
type Week = 1 | 2 | 3 | 4

/** One cross-lift block. */
interface Block { liftId: number; name: string; sets: number; weight: number; reps: number }

export interface Plan {
  week: Week
  /** The week the supplemental sets take their weight from. On a deload it can be another one. */
  supplementalWeek: Week
  /** Supplemental sets in the plan. */
  supplemental: number
  blocks?: Block[]
  /** How far to go. What is not named here is not done. */
  upTo: {
    jokers?: number
    /** Supplemental sets logged, the added ones included. */
    supplemental: number
    /** Warmups logged; skipping them is always possible. */
    warmups: number
    /** Which skipped warmups get taken back. */
    takenBack?: number[]
    cross?: number
    /** Actions between a failed save and the dismissal of its banner. */
    afterFailure?: number
  }
  also: ('another scheme' | 'change' | 'dial' | 'fail' | 'finish' | 'miss reps' | 'reopen' | 'skip rest')[]
  /** In these states a second thing is done as well, while the first is still being saved. */
  whileSaving?: (state: State) => boolean
  /** Only this as the second, not everything there is. */
  second?: string
}

interface Logged {
  weight: number
  reps: number
  /** Counts on from set to set, so a set that is logged again is told from the one that was undone. */
  row: number
  /** The tap it came with, and whether it fell short. The rest after it goes by these. */
  tap: number
  missed: boolean
}
interface OwnLogged extends Logged { kind: Kind; number: number; scheme?: Scheme }
/** What the banner is about. A change has the row it was made to, a new set the place it had. */
interface Failure { name: string; scheme?: Scheme; liftId?: number; place?: number; row?: number; weight: number; reps: number; since: number }

export interface State {
  /** The lift's own sets, in the order they were logged. */
  logged: OwnLogged[]
  skipped: number[]
  jokerWaits: boolean
  extraWaits: boolean
  /** The set that has LOG, like "main 2". */
  current: string | null
  cross: Record<number, Logged[]>
  /** Numbers dialled in and not logged yet, by set. */
  dialled: Record<string, { weight: number; reps: number }>
  failure: Failure | null
  /** The scheme chosen in Settings. */
  scheme: Scheme
  rows: number
  taps: number
  /** The first row that can have a rest: SKIP ends the ones before it. */
  restsFrom: number
}

interface Planned { kind: Kind; number: number; weight: number; reps: number; is: 'done' | 'skipped' | 'to do'; amrap: boolean; added: boolean; scheme?: Scheme }

const TRAINING_MAX = 200
const PERCENT: Record<Week, number[]> = { 1: [65, 75, 85], 2: [70, 80, 90], 3: [75, 85, 95], 4: [40, 50, 60] }
const REPS: Record<Week, number[]> = { 1: [5, 5, 5], 2: [3, 3, 3], 3: [5, 3, 1], 4: [5, 5, 5] }
const WARMUPS = [[40, 5], [50, 5], [60, 3]]
/** What the AMRAP or the last joker has to reach before the next joker is offered. */
const GOAL: Record<Week, number> = { 1: 5, 2: 3, 3: 1, 4: Infinity }

const toNearest5 = (weight: number) => 5 * Math.round(Number((weight / 5).toFixed(6)))
const percentOfMax = (percent: number) => toNearest5(TRAINING_MAX * percent / 100)
const nameOf = (set: { kind: Kind; number: number }) => `${set.kind} ${set.number}`
const ofKind = (state: State, kind: Kind) => state.logged.filter(set => set.kind === kind)
const find = (state: State, name: string) => state.logged.find(set => nameOf(set) === name)

/** Every set of the lift in page order, and what it weighs as things stand. */
function layOut(plan: Plan, state: State): Planned[] {
  const out: Planned[] = []
  const add = (kind: Kind, number: number, weight: number, reps: number, { amrap = false, added = false } = {}) => {
    const set = find(state, `${kind} ${number}`)
    const skipped = kind === 'warmup' && state.skipped.includes(number)
    const scheme = kind === 'supplemental' ? set?.scheme ?? state.scheme : undefined
    out.push({ kind, number, weight: set?.weight ?? weight, reps: set?.reps ?? reps, is: set ? 'done' : skipped ? 'skipped' : 'to do', amrap, added, scheme })
  }

  const firstMain = percentOfMax(PERCENT[plan.week][0])
  WARMUPS.filter(([percent]) => percentOfMax(percent) < firstMain)
    .forEach(([percent, reps], i) => add('warmup', i + 1, percentOfMax(percent), reps))
  PERCENT[plan.week].forEach((percent, i) => add('main', i + 1, percentOfMax(percent), REPS[plan.week][i], { amrap: plan.week !== 4 && i === 2 }))

  const jokers = ofKind(state, 'joker')
  for (const joker of jokers) add('joker', joker.number, joker.weight, joker.reps)
  if (state.jokerWaits) add('joker', jokers.length + 1, nextJokerWeight(plan, state), GOAL[plan.week], { added: true })

  // A set that is done stays what it was, whatever is chosen in Settings since. The others are of
  // the scheme that is chosen now, and weigh what the last one of that did. Before the first, FSL
  // follows main set 1, but only the main set of the week it is planned at.
  const done = ofKind(state, 'supplemental')
  const own = done.filter(set => set.scheme === state.scheme)
  const follows = plan.supplementalWeek === plan.week ? find(state, 'main 1')?.weight : undefined
  const asked = state.scheme === 'BBB' ? { weight: percentOfMax(50), reps: 10 }
    : { weight: follows ?? percentOfMax(PERCENT[plan.supplementalWeek][0]), reps: 5 }
  const weight = own.at(-1)?.weight ?? asked.weight
  const beyond = done.filter(set => set.number > plan.supplemental)
  for (let number = 1; number <= plan.supplemental; number++) add('supplemental', number, weight, asked.reps)
  for (const set of beyond) add('supplemental', set.number, weight, asked.reps)
  // One more is one more of the same.
  const last = beyond.filter(set => set.scheme === state.scheme).at(-1)
  if (state.extraWaits) add('supplemental', plan.supplemental + beyond.length + 1, weight, last?.reps ?? asked.reps, { added: true })
  return out
}

/** The sets that have a rest: the ones logged since the last SKIP that are still there. The first is the one that runs. */
const rests = (state: State): Logged[] =>
  [...state.logged, ...Object.values(state.cross).flat()].filter(set => set.row >= state.restsFrom).sort((a, b) => b.row - a.row)

/** 5% over the set it builds on, or 10% if the AMRAP went past twice its goal. */
function nextJokerWeight(plan: Plan, state: State): number {
  const amrap = find(state, 'main 3')!
  const base = ofKind(state, 'joker').at(-1) ?? amrap
  return toNearest5(base.weight * (amrap.reps > 2 * GOAL[plan.week] ? 1.1 : 1.05))
}

const firstToDo = (plan: Plan, state: State): string | null => {
  const set = layOut(plan, state).find(set => set.is === 'to do')
  return set ? nameOf(set) : null
}

function offersJoker(plan: Plan, state: State): boolean {
  // Before the supplemental sets, and on a set that went well.
  if (state.jokerWaits || ofKind(state, 'supplemental').length > 0) return false
  const base = ofKind(state, 'joker').at(-1) ?? find(state, 'main 3')
  return !!base && base.reps >= GOAL[plan.week]
}
const offersExtra = (plan: Plan, state: State) =>
  layOut(plan, state).filter(set => set.kind === 'supplemental').every(set => set.is === 'done')
const offersSkip = (state: State) => !!state.current?.startsWith('warmup')

function nextOfBlock(block: Block, state: State): { number: number; weight: number; reps: number } | null {
  const done = state.cross[block.liftId]
  if (done.length >= block.sets) return null
  return { number: done.length + 1, weight: done.at(-1)?.weight ?? block.weight, reps: block.reps }
}

/** Only while the set that was not saved is the one to do, at the place it had. A change can wait as long as its set is there. */
function offersRetry(plan: Plan, state: State): boolean {
  const { name, scheme, liftId, place, row } = state.failure!
  if (row !== undefined) return rowOf(state, row) !== undefined
  if (liftId !== undefined) return state.cross[liftId].length === place
  return state.current === name && placeOf(plan, state) === place && (!scheme || scheme === state.scheme)
}
const placeOf = (plan: Plan, state: State) => layOut(plan, state).findIndex(set => nameOf(set) === state.current)
const rowOf = (state: State, row: number) => [...state.logged, ...Object.values(state.cross).flat()].find(set => set.row === row)

const copy = (state: State): State => structuredClone(state)

/** What is written to the database. The rest only changes the page. */
const SAVES = /^(LOG|undo|change .+|cross (LOG|undo|change) \d+|RETRY)$/
/** An undo shows when it is saved, the rest at once. */
const SHOWS_WHEN_SAVED = /undo/
/** What does not wait for the save before it. */
const NEEDS_NO_TURN = /^(dial|cross dial|SKIP|UNDO SKIP|\+|leave|choose)/

/** Two things at once, like "LOG, then undo before it is saved". */
export function asPair(action: string): { first: string; second: string; times: number; refused: boolean } | null {
  const [, first, second, twice, result] = /^(.+), then (.+?)( twice)? before it is (saved|refused)$/.exec(action) ?? []
  return first ? { first, second, times: twice ? 2 : 1, refused: result === 'refused' } : null
}

/** "change main 1" and "change joker 2" are of a kind, "change main 1, not saved" is not. */
export const kindOf = (action: string) => action.replace(/ (warmup|main|joker|supplemental)? ?\d+/, '').replace(/^choose \w+/, 'choose a scheme')

/** `make` is a step inside another one: it is not a tap of its own. */
export function workoutRules(plan: Plan): Rules<State> & { make: Rules<State>['step'] } {
  const { upTo } = plan
  const blocks = plan.blocks ?? []
  const also = (what: Plan['also'][number]) => plan.also.includes(what)
  const blockOf = (action: string) => blocks.find(block => block.liftId === Number(/^cross \w+ (\d+)/.exec(action)?.[1]))

  const start = (): State => {
    const state: State = {
      logged: [], skipped: [], jokerWaits: false, extraWaits: false, current: null,
      cross: Object.fromEntries(blocks.map(block => [block.liftId, []])), dialled: {}, failure: null,
      scheme: 'FSL', rows: 0, taps: 0, restsFrom: 0,
    }
    return { ...state, current: firstToDo(plan, state) }
  }

  function actions(state: State): string[] {
    const single = singles(state)
    if (!plan.whileSaving?.(state)) return single
    return [...single, ...single.filter(first => SAVES.test(first)).flatMap(first =>
      singles(shownWhileSaving(plan, state, first)).filter(second => canFollow(state, second)).flatMap(second =>
        // A tap that has to wait changes nothing on the page yet, so it is easily made again.
        (SAVES.test(second) && !second.includes('change') ? ['', ' twice'] : ['']).flatMap(twice =>
          ['saved', 'refused'].map(result => `${first}, then ${second}${twice} before it is ${result}`))))]
  }

  const canFollow = (state: State, second: string) =>
    !second.endsWith('not saved') && (!plan.second || second === plan.second)
    // The set that is being saved has no rest yet.
    && (second !== 'SKIP REST' || rests(state).length > 0)

  function singles(state: State): string[] {
    const banner = !state.failure ? [] : offersRetry(plan, state) ? ['RETRY', 'dismiss'] : ['dismiss']
    const out = !state.failure || state.failure.since < (upTo.afterFailure ?? 1) ? [...banner, ...onThePage(state)] : banner
    // One thing goes wrong at a time: while a banner is up, only the set it is about can fail again.
    // With another scheme chosen since, the one in its place is another set.
    const isItsSet = state.failure?.name === state.current && (!state.failure?.scheme || state.failure.scheme === state.scheme)
    const canFail = (action: string) => SAVES.test(action) && (!state.failure || action === 'RETRY' || (action === 'LOG' && isItsSet))
    return also('fail') ? [...out, ...out.filter(canFail).map(action => `${action}, not saved`)] : out
  }

  function onThePage(state: State): string[] {
    const out: string[] = []
    const current = layOut(plan, state).find(set => nameOf(set) === state.current)
    const limit = { warmup: upTo.warmups, main: 3, joker: upTo.jokers ?? 1, supplemental: upTo.supplemental }
    if (current && ofKind(state, current.kind).length < limit[current.kind]) {
      out.push('LOG')
      if (also('miss reps') && (current.amrap || current.kind === 'joker')) out.push('LOG one rep short')
      if (also('dial') && Object.keys(state.dialled).length === 0) out.push('dial')
    }
    if (state.logged.length > 0) out.push('undo')
    if (also('change')) {
      const names = (['warmup', 'main', 'joker', 'supplemental'] as const).flatMap(kind => {
        const numbers = ofKind(state, kind).map(set => set.number)
        return numbers.length > 0 ? [`${kind} ${Math.max(...numbers)}`] : []
      })
      if (find(state, 'main 1') && !names.includes('main 1')) names.push('main 1')
      out.push(...names.map(name => `change ${name}`))
    }
    if (offersSkip(state)) out.push('SKIP REMAINING WARMUPS')
    for (const number of state.skipped) if (upTo.takenBack?.includes(number)) out.push(`UNDO SKIP ${number}`)
    if (offersJoker(plan, state) && ofKind(state, 'joker').length < (upTo.jokers ?? 1)) out.push('+ JOKER SET')
    if (offersExtra(plan, state) && !state.extraWaits && ofKind(state, 'supplemental').length < upTo.supplemental) out.push('+ ADD SET')
    if (state.jokerWaits) out.push('REMOVE joker')
    if (state.extraWaits) out.push('REMOVE supplemental')
    for (const block of blocks) {
      const next = nextOfBlock(block, state)
      if (next && next.number <= (upTo.cross ?? 0)) out.push(`cross LOG ${block.liftId}`)
      if (next && also('dial') && Object.keys(state.dialled).length === 0) out.push(`cross dial ${block.liftId}`)
      if (state.cross[block.liftId].length > 0) {
        out.push(`cross undo ${block.liftId}`)
        if (also('change')) out.push(`cross change ${block.liftId}`)
      }
    }
    if (also('reopen')) out.push('leave and come back')
    if (also('another scheme')) out.push(`choose ${state.scheme === 'FSL' ? 'BBB' : 'FSL'} and come back`)
    if (also('skip rest') && rests(state).length > 0) out.push('SKIP REST')
    // With nothing left to do there is no question, and that is the end of the workout.
    if (also('finish') && !owed(plan, state).every(isPaid)) out.push('FINISH and go on')
    return out
  }

  const step = (state: State, action: string) => make({ ...state, taps: state.taps + 1 }, action)

  function make(before: State, action: string): State {
    const pair = asPair(action)
    if (pair) return both(before, pair)
    if (action.endsWith(', not saved')) {
      const what = action.slice(0, -', not saved'.length)
      return takeBack(before, shownWhileSaving(plan, before, what), what)
    }

    const state = copy(before)
    if (state.failure) state.failure.since++
    const goOn = () => { state.current = firstToDo(plan, state) }
    const block = blockOf(action)

    if (action === 'LOG' || action === 'LOG one rep short') {
      const { weight, reps } = numbersOn(plan, state, state.current!)
      delete state.dialled[state.current!]
      log(weight, action === 'LOG' ? reps : reps - 1)
    } else if (action === 'dial') {
      const { weight, reps } = layOut(plan, state).find(set => nameOf(set) === state.current)!
      state.dialled[state.current!] = { weight: weight + 5, reps: reps + 1 }
    } else if (action === 'undo') {
      const last = state.logged.pop()!
      settle(nameOf(last), last.scheme)
      // A joker goes with the set it builds on.
      if (last.kind === 'main' || last.kind === 'joker') state.jokerWaits = false
      goOn()
    } else if (action.startsWith('change ')) {
      const set = find(state, action.slice('change '.length))!
      settle(nameOf(set), set.scheme)
      change(set)
    } else if (action === 'SKIP REMAINING WARMUPS') {
      const left = layOut(plan, state).filter(set => set.kind === 'warmup' && set.is === 'to do')
      state.skipped = [...state.skipped, ...left.map(set => set.number)].sort()
      goOn()
    } else if (action.startsWith('UNDO SKIP ')) {
      const number = Number(action.slice('UNDO SKIP '.length))
      state.skipped = state.skipped.filter(n => n !== number)
      state.current = `warmup ${number}`
    } else if (action === '+ JOKER SET') {
      state.jokerWaits = true
      // It goes in before the supplemental sets, so it is next if the lift had come to those.
      if (!/^(warmup|main)/.test(state.current ?? '')) state.current = `joker ${ofKind(state, 'joker').length + 1}`
    } else if (action === '+ ADD SET') {
      state.extraWaits = true
      state.current ??= firstToDo(plan, state)
    } else if (action === 'REMOVE joker') {
      state.jokerWaits = false
      goOn()
    } else if (action === 'REMOVE supplemental') {
      state.extraWaits = false
      goOn()
    } else if (action === 'RETRY') {
      // With the numbers in the banner. What was dialled since stays on the row.
      const { liftId, row, weight, reps } = state.failure!
      if (row !== undefined) Object.assign(rowOf(state, row)!, { weight, reps })
      else if (liftId !== undefined) logCross(blocks.find(b => b.liftId === liftId)!, { weight, reps })
      else log(weight, reps)
      state.failure = null
    } else if (action === 'dismiss') {
      state.failure = null
    } else if (action === 'leave and come back') {
      // What was dialled is in the row, and that is gone.
      state.dialled = {}
    } else if (action.startsWith('choose ')) {
      state.scheme = action.includes('BBB') ? 'BBB' : 'FSL'
      state.dialled = {}
    } else if (action === 'SKIP REST') {
      state.restsFrom = state.rows
    } else if (action === 'FINISH and go on') {
      // It asks first, and going on changes nothing.
    } else if (block) {
      const done = state.cross[block.liftId]
      const name = nameInBlock(block, state)
      if (action.startsWith('cross LOG')) {
        logCross(block, numbersOn(plan, state, name))
        delete state.dialled[name]
      } else if (action.startsWith('cross dial')) {
        const { weight, reps } = numbersOn(plan, state, name)
        state.dialled[name] = { weight: weight + 5, reps: reps + 1 }
      } else {
        settle(`${block.liftId}:${done.length}`)
        if (action.startsWith('cross undo')) done.pop()
        else change(done.at(-1)!)
      }
    } else throw new Error(`The rules know no "${action}"`)

    // What was dialled for a set goes when the set does.
    const names = new Set(layOut(plan, state).map(nameOf))
    for (const name of Object.keys(state.dialled)) if (!name.includes(':') && !names.has(name)) delete state.dialled[name]
    return state

    function log(weight: number, reps: number) {
      const { kind, number, added, scheme, reps: asked } = layOut(plan, state).find(set => nameOf(set) === state.current)!
      if (added && kind === 'joker') state.jokerWaits = false
      else if (added) state.extraWaits = false
      settle(state.current!, scheme)
      state.logged.push({ kind, number, scheme, weight, reps, row: state.rows++, tap: state.taps, missed: reps < asked })
      goOn()
    }
    function logCross(to: Block, { weight, reps }: { weight: number; reps: number }) {
      settle(nameInBlock(to, state))
      state.cross[to.liftId].push({ weight, reps, row: state.rows++, tap: state.taps, missed: reps < to.reps })
    }
    function change(set: Logged) {
      set.weight += 5
      set.reps += 1
    }
    /** Saved after all, changed or taken back: what failed for the set before is not missing any more. */
    function settle(name: string, scheme?: Scheme) {
      const { failure } = state
      if (failure?.name === name && (!failure.scheme || failure.scheme === scheme)) state.failure = null
    }
  }

  /** The database said no: everything is as it was before, and a banner has the numbers. A refused undo has none, the set is still there. */
  function takeBack(before: State, now: State, action: string): State {
    const state = copy(now)
    if (action.includes('undo')) return state
    const tried = whatItTried(before, now, action)
    if (tried.row !== undefined) {
      const { weight, reps } = rowOf(before, tried.row)!
      Object.assign(rowOf(state, tried.row)!, { weight, reps })
    } else if (tried.liftId !== undefined) {
      state.cross[tried.liftId] = state.cross[tried.liftId].filter(set => set.row !== before.rows)
    } else {
      const { kind, added } = layOut(plan, before).find(set => nameOf(set) === tried.name)!
      state.logged = state.logged.filter(set => set.row !== before.rows)
      if (kind === 'main' || kind === 'joker') state.jokerWaits = kind === 'joker' && added
      else if (added) state.extraWaits = true
      state.current = tried.name
    }
    state.failure = { ...tried, since: 0 }
    return state
  }

  function whatItTried(before: State, now: State, action: string): Omit<Failure, 'since'> {
    if (action === 'RETRY') return before.failure!
    if (action === 'LOG') {
      const { scheme } = layOut(plan, before).find(set => nameOf(set) === before.current)!
      return { name: before.current!, scheme, place: placeOf(plan, before), ...numbersOn(plan, before, before.current!) }
    }
    const block = blockOf(action)
    if (action.startsWith('cross LOG')) {
      const name = nameInBlock(block!, before)
      return { name, liftId: block!.liftId, place: before.cross[block!.liftId].length, ...numbersOn(plan, before, name) }
    }
    const name = block ? `${block.liftId}:${before.cross[block.liftId].length}` : action.slice('change '.length)
    const { row } = block ? before.cross[block.liftId].at(-1)! : find(before, name)!
    const { weight, reps } = rowOf(now, row)!
    return { name, liftId: block?.liftId, row, weight, reps }
  }

  /** A tap means what was on the page when it was made, whatever has become of the one before it. */
  function both(before: State, { first, second, times, refused }: NonNullable<ReturnType<typeof asPair>>): State {
    const shown = shownWhileSaving(plan, before, first)
    let state: State
    if (second === 'SKIP REST') {
      // A rest starts when its set is saved, so this can only end the one before it.
      state = make(make(before, second), refused ? `${first}, not saved` : first)
    } else if (NEEDS_NO_TURN.test(second)) {
      const then = make(shown, second)
      state = refused ? takeBack(before, then, first) : shown === before ? make(then, first) : then
    } else {
      state = refused ? takeBack(before, shown, first) : make(before, first)
      for (let i = 0; i < times; i++) state = inItsTurn(second, shown, state)
    }
    if (state.failure) state.failure.since = 0
    return state
  }

  /** A tap that had to wait: the same set with the numbers that were on it, or nothing if that is gone. */
  function inItsTurn(tapped: string, shown: State, now: State): State {
    const state = copy(now)
    const block = blockOf(tapped)
    if (tapped === 'LOG') {
      const name = shown.current!
      if (!layOut(plan, state).some(set => nameOf(set) === name && set.is !== 'done')) return now
      state.current = name
      state.dialled[name] = numbersOn(plan, shown, name)
    } else if (tapped.startsWith('REMOVE')) {
      // Gone already, with the set it was built on. The lift still goes on.
      if (!(tapped === 'REMOVE joker' ? state.jokerWaits : state.extraWaits)) return { ...now, current: firstToDo(plan, now) }
    } else if (tapped.startsWith('cross LOG')) {
      const name = nameInBlock(block!, shown)
      if (nameInBlock(block!, state) !== name) return now
      state.dialled[name] = numbersOn(plan, shown, name)
    } else {
      const aim = tapped.startsWith('change ') ? find(shown, tapped.slice('change '.length))!
        : block ? shown.cross[block.liftId].at(-1)! : shown.logged.at(-1)!
      const target = rowOf(state, aim.row)
      if (!target) return now
      Object.assign(target, { weight: aim.weight, reps: aim.reps })
    }
    return make(state, tapped)
  }

  const key = (state: State): string => JSON.stringify([
    layOut(plan, state).map(set => set.is[0]).join(''), state.jokerWaits, state.extraWaits, state.current,
    state.scheme, layOut(plan, state).map(set => set.scheme?.[0]).join(''),
    // The rest that runs, and the one an undo would go back to.
    also('skip rest') && rests(state).slice(0, 2).map(set => [state.logged.findIndex(s => s === set), ...Object.values(state.cross).map(done => done.indexOf(set))]),
    // What an undo takes, and whether a joker is on offer.
    state.logged.at(-1) && nameOf(state.logged.at(-1)!), offersJoker(plan, state),
    Object.values(state.cross).map(done => done.length), Object.keys(state.dialled),
    state.failure && [state.failure.name, state.failure.row !== undefined, offersRetry(plan, state), state.failure.place, state.failure.since],
  ])

  return { start, actions, step, make, key, expected: state => describe(plan, state) }
}

/** The page between a tap and its save. */
export const shownWhileSaving = (plan: Plan, state: State, action: string): State =>
  SHOWS_WHEN_SAVED.test(action) ? state : workoutRules({ ...plan, whileSaving: undefined }).make(state, action)

const nameInBlock = (block: Block, state: State) => `${block.liftId}:${state.cross[block.liftId].length + 1}`

/** What is on a set that is still to do: what was dialled in, or else what is prescribed. */
function numbersOn(plan: Plan, state: State, name: string): { weight: number; reps: number } {
  const [liftId] = name.split(':')
  const block = plan.blocks?.find(b => b.liftId === Number(liftId))
  const { weight, reps } = state.dialled[name] ?? (block ? nextOfBlock(block, state)! : layOut(plan, state).find(set => nameOf(set) === name)!)
  return { weight, reps }
}

/** What is still owed, as the bar at the bottom counts it. */
function owed(plan: Plan, state: State): { label: string; done: number; of: number }[] {
  const own = ([['warmup', 'WARMUP'], ['main', 'MAIN'], ['joker', 'JOKER'], ['supplemental', null]] as const).map(([kind, name]) => {
    const sets = layOut(plan, state).filter(set => set.kind === kind && set.is !== 'skipped')
    // The scheme that is chosen, or what was done if there is no set of that.
    const label = name ?? (sets.some(set => set.scheme === state.scheme) ? state.scheme : sets.at(-1)?.scheme ?? state.scheme)
    return { label, done: sets.filter(set => set.is === 'done').length, of: sets.length }
  })
  const cross = (plan.blocks ?? []).map(block => ({ label: block.name.toUpperCase(), done: state.cross[block.liftId].length, of: block.sets }))
  return [...own, ...cross].filter(count => count.of > 0)
}
const isPaid = ({ done, of }: { done: number; of: number }) => done === of

const LABEL: Record<string, string> = { warmup: 'Warmup', main: 'Main', joker: 'Joker', supplemental: 'Supplemental' }

/** The page and the database, in words. `workout-page.tsx` says the same of the real ones. */
function describe(plan: Plan, state: State): string[] {
  const out: string[] = []
  const last = state.logged.at(-1)
  for (const set of layOut(plan, state)) {
    const name = nameOf(set)
    const current = name === state.current
    const { weight, reps } = current ? numbersOn(plan, state, name) : set
    const has = [last && nameOf(last) === name && 'undo', set.added && 'REMOVE'].filter(Boolean)
    out.push(`${name}: ${current ? 'current' : set.is} ${weight} x ${reps}${set.amrap && set.is !== 'done' ? '+' : ''}${has.length > 0 ? ` with ${has.join()}` : ''}`)
  }
  for (const block of plan.blocks ?? []) {
    const done = state.cross[block.liftId]
    const next = nextOfBlock(block, state)
    done.forEach((set, i) => out.push(`${block.name} ${i + 1}: done ${set.weight} x ${set.reps}${i === done.length - 1 ? ' with undo' : ''}`))
    for (let number = done.length + 1; next && number <= block.sets; number++) {
      const current = number === next.number
      const { weight, reps } = current ? numbersOn(plan, state, `${block.liftId}:${number}`) : next
      out.push(`${block.name} ${number}: ${current ? 'current' : 'to do'} ${weight} x ${reps}`)
    }
  }
  if (offersJoker(plan, state)) out.push(`offers a joker at ${nextJokerWeight(plan, state)}lb`)
  if (offersExtra(plan, state) && !state.extraWaits) out.push('offers another supplemental set')
  if (offersSkip(state)) out.push('offers to skip the warmups')
  const [rest] = rests(state)
  out.push(`rest: ${rest ? `since tap ${rest.tap}${rest.missed ? ', after a miss' : ''}` : 'none'}`)

  const counts = owed(plan, state)
  out.push(`bar: ${counts.every(isPaid) ? 'all work logged' : counts.map(({ label, done, of }) => `${label} ${done}/${of}`).join(', ')}`)

  if (state.failure) {
    const { name, liftId, row, weight, reps } = state.failure
    const [what, number] = name.split(/[ :]/)
    const label = plan.blocks?.find(block => block.liftId === liftId)?.name ?? LABEL[what]
    out.push(`not saved: ${row !== undefined ? 'Edit to ' : ''}${label} set ${number} · ${weight}lb × ${reps}, ${offersRetry(plan, state) ? 'RETRY' : 'superseded'}`)
  }
  const saved = [
    ...state.logged.map(set => `${set.scheme ?? set.kind} ${set.number} ${set.weight} x ${set.reps}`),
    ...Object.entries(state.cross).flatMap(([liftId, done]) => done.map((set, i) => `cross ${liftId} ${i + 1} ${set.weight} x ${set.reps}`)),
  ]
  out.push(`database: ${saved.sort().join(', ')}`)
  return out
}
