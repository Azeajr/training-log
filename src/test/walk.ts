import { afterEach } from 'vitest'

/**
 * A screen as a set of rules: what can be done in a state, where that leads, and what has to be
 * on the page then. `S` is the rules' own state. It must not be read from the app.
 */
export interface Rules<S> {
  start: () => S
  /** What the page offers. */
  actions: (state: S) => string[]
  step: (state: S, action: string) => S
  /** States that behave alike have the same key. Numbers belong in it only if they decide what is offered. */
  key: (state: S) => string
  /** What the page has to show, one fact a line. */
  expected: (state: S) => string[]
}

/** The real page: put it in the start state, do something to it, read it. */
export interface Page<S> {
  open: () => Promise<void>
  perform: (state: S, action: string) => Promise<void>
  seen: () => Promise<string[]>
}

/** What a walk is after. */
interface Aims<S> {
  /** What doing this here comes to, right after `last`. */
  name: (state: S, last: string, action: string) => string
  /** All there is to do, each with a way to it from the start. */
  ways: Map<string, string[]>
}

const MAX_REPORTED = 5
// A long history is worth having, a failure after thousands of taps is not.
const MAX_TRAIL = 300

/**
 * Do everything that can be done, in every state that can be reached. With `only`, the rest is
 * just done to get there.
 *
 * Tests written one by one did nothing at all after changing a logged set, and that is where two
 * wrong weights were.
 */
export function walk<S>(rules: Rules<S>, page: Page<S>, { only = () => true }: { only?: (action: string) => boolean } = {}): Promise<number> {
  const name = (at: string, action: string) => `${at} ${action}`
  const ways = new Map<string, string[]>()
  explore(rules, (from, action) => { if (only(action)) ways.set(name(from.key, action), [...from.way, action]) })
  return walkTo({ name: (state, _, action) => name(rules.key(state), action), ways }, rules, page)
}

/**
 * Do every kind of action right after every other it can follow, once. That takes far fewer taps
 * than doing it in every state, so everything can be in the rules at the same time. `count` is
 * how many pairs there are: with that many found, it does not look for more.
 */
export function walkPairs<S>(rules: Rules<S>, page: Page<S>, kindOf: (action: string) => string, count: number): Promise<number> {
  const name = (last: string, action: string) => `${kindOf(last)} > ${kindOf(action)}`
  const ways = new Map<string, string[]>()
  explore(rules, (from, first, to) => {
    for (const action of to.offers) if (!ways.has(name(first, action))) ways.set(name(first, action), [...from.way, first, action])
    return ways.size >= count
  })
  return walkTo({ name: (_, last, action) => name(last, action), ways }, rules, page)
}

interface Place<S> { key: string; state: S; way: string[]; offers: string[] }

/** Every state there is, with a shortest way to it, and where each action leads, until `visit` has seen enough. This only asks the rules, so it is quick. */
function explore<S>({ start, actions, step, key }: Rules<S>, visit: (from: Place<S>, action: string, to: Place<S>) => boolean | void): void {
  const known = new Map<string, Place<S>>()
  const arrive = (state: S, way: () => string[]) => {
    const at = key(state)
    if (!known.has(at)) known.set(at, { key: at, state, way: way(), offers: actions(state) })
    return known.get(at)!
  }
  arrive(start(), () => [])
  for (const from of known.values()) {
    for (const action of from.offers) {
      if (visit(from, action, arrive(step(from.state, action), () => [...from.way, action]))) return
    }
  }
}

/** Go from one aim to the nearest next one, and compare the page with the rules after every action. */
async function walkTo<S>({ name, ways }: Aims<S>, { start, actions, step, key, expected }: Rules<S>, page: Page<S>): Promise<number> {
  const left = new Map(ways)
  let state = start()
  let trail: string[] = []
  const last = () => trail.at(-1) ?? ''
  const restart = async () => {
    await page.open()
    state = start()
    trail = []
  }

  /** The way to an aim close by, or null. */
  const nearest = (): string[] | null => {
    const visited = new Set([key(state)])
    const queue = [{ state, last: last(), way: [] as string[] }]
    for (let i = 0; i < queue.length && i < 500; i++) {
      const here = queue[i]
      for (const action of actions(here.state)) {
        if (left.has(name(here.state, here.last, action))) return [...here.way, action]
        const next = step(here.state, action)
        if (visited.has(key(next))) continue
        visited.add(key(next))
        queue.push({ state: next, last: action, way: [...here.way, action] })
      }
    }
    return null
  }

  const wrong: string[] = []
  await restart()
  while (left.size > 0 && wrong.length < MAX_REPORTED) {
    let way = nearest()
    if (!way) {
      await restart()
      way = [...left.values()][0]
    }
    for (const action of way) {
      left.delete(name(state, last(), action))
      trail.push(action)
      const problem = await attempt(action)
      if (!problem) continue
      wrong.push(`${trail.slice(-12).join(' > ')}\n${problem}`)
      await restart()
      break
    }
    if (trail.length > MAX_TRAIL) await restart()
  }
  if (wrong.length > 0) throw new Error(`The page is not what the rules say after:\n\n${wrong.join('\n\n')}`)
  return ways.size

  async function attempt(action: string): Promise<string | null> {
    try {
      await page.perform(state, action)
      state = step(state, action)
      return differences(expected(state), await page.seen())
    } catch (err) {
      return `  ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`
    }
  }
}

/** One way through: do these things, and say what is on the page after the last. */
export async function follow<S>(rules: Rules<S>, page: Page<S>, ...actions: string[]): Promise<string[]> {
  await page.open()
  let state = rules.start()
  for (const action of actions) {
    await page.perform(state, action)
    state = rules.step(state, action)
  }
  return page.seen()
}

function differences(expected: string[], seen: string[]): string | null {
  const lines = [
    ...expected.filter(line => !seen.includes(line)).map(line => `  should be  ${line}`),
    ...seen.filter(line => !expected.includes(line)).map(line => `  but it is  ${line}`),
  ]
  return lines.length > 0 ? lines.join('\n') : null
}

const turn = () => new Promise<void>(resolve => setImmediate(resolve))
/** The database answers in microtasks under test, so a few turns finish everything a tap began. */
export const settle = async () => { for (let i = 0; i < 4; i++) await turn() }

/** Leaves nothing running into the next test. */
export const settleAfterEach = () => afterEach(settle)
