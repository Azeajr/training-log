import { createSignal, createEffect, For, Show } from 'solid-js'
import { createAsyncRead } from '../../lib/async-read'
import { db } from '../../db/index'
import { estimated1RM } from '../../lib/calc'
import { bestEstimatedPerformance, baselineWorkingSets } from '../../lib/performance'
import { settings } from '../../store/settings-store'
import Rule from '../layout/Rule'
import AsyncErrorBox from '../ui/AsyncErrorBox'

interface RecordRow {
  name: string
  e1rm: number | null   // rounded best Wathan e1RM; null when no working set yet
  weight: number | null // the set that produced it
  reps: number | null
  maxWeight: number | null     // heaviest weight actually lifted; measured, not estimated
  maxWeightReps: number | null // reps completed at maxWeight
}

interface TmRow {
  name: string
  current: number
  delta: number       // current − first (0 when a single point / none)
  sequence: number[]  // distinct-consecutive training maxes, oldest → newest
}

/**
 * The training max as a row of bars, oldest to newest, the current one lit. The
 * shortest still stands a fifth of the height: this shows the climb, and the
 * numbers under it give the size.
 */
function TmSteps(props: { sequence: number[] }) {
  const low = () => Math.min(...props.sequence)
  const span = () => Math.max(...props.sequence) - low() || 1
  return (
    <div aria-hidden="true" class="flex items-end gap-0.5 h-10 mb-2">
      <For each={props.sequence}>
        {(weight, i) => (
          <div
            class={`flex-1 max-w-8 forced-color-adjust-none ${i() === props.sequence.length - 1 ? 'bg-accent' : 'bg-accent/30'}`}
            style={{ height: `${20 + 80 * (weight - low()) / span()}%` }}
          />
        )}
      </For>
    </div>
  )
}

interface Props {
  /** Limit to one lift. Omit for the whole active roster. */
  liftId?: number
  /** Records only, no section rules — for embedding above History's chart. */
  compact?: boolean
}

// The two read-only summaries the rest of the app never surfaces in one place:
// the best estimated 1RM per lift (PRs otherwise only flash as a toast
// mid-workout) and the training-max trajectory. Pure views over existing data;
// no writes, no schema. Lives here rather than in a screen so History can show
// the same numbers for the lift already on screen instead of sending the user
// to a second destination that answers the same question.
export default function RecordsPanel(props: Props) {
  const [records, setRecords] = createSignal<RecordRow[]>([])
  const [tms, setTms] = createSignal<TmRow[]>([])

  // Request identity AND a failure state, both from one place.
  //
  // `History.tsx` passes a live signal for `liftId`, so switching the selected
  // lift is the ordinary path — and this effect used to publish whatever
  // settled LAST rather than whatever was asked for last, so a slow earlier
  // load overwrote the lift the user had already moved to (F63).
  //
  // The half F63 left behind: `void load(...)` had no catch and `loading` only
  // cleared after every await resolved, so ANY rejected read — roster,
  // sessions, sets, cross sets, training maxes — escaped as an unhandled
  // rejection and pinned the screen on "Loading…" forever. No error text, no
  // retry, no remount short of navigating away (F23). Worse than stuck: with
  // `records` still empty, what showed through was "NO SETS YET", which
  // describes an empty log rather than an unreadable one.
  const read = createAsyncRead({ loading: true })

  createEffect(() => props.liftId, only => {
    void read.run(isCurrent => load(only, isCurrent))
  })

  const load = async (only: number | undefined, isCurrent: () => boolean) => {
    const lifts = (await db.lifts.orderBy('order').toArray())
      .filter(l => !l.archived)
      .filter(l => only == null || l.id === only)

    const recRows: RecordRow[] = []
    const tmRows: TmRow[] = []
    for (const l of lifts) {
      const record: RecordRow = { name: l.name, e1rm: null, weight: null, reps: null, maxWeight: null, maxWeightReps: null }

      // Heaviest weight actually lifted — measured, never estimated. Warmups and
      // failed (0-rep) sets don't count. Cross sets belong to the movement lift
      // they train, not the session's lift, so they're attributed by their own
      // liftId. Ownership is decided once, in baselineWorkingSets: a record here
      // has to be one History will also show, which is what this panel used to
      // get wrong — it filtered nothing but liftId, so skipped and abandoned
      // work set permanent records. Ties on weight keep the set with more reps.
      const working = await baselineWorkingSets(db, l.id!)

      // Best e1RM across all successful working sets — a hard main, joker,
      // supplemental or attributed cross set is a valid strength performance.
      // This is the SAME population the PR toast scores against; both read
      // baselineWorkingSets. The comment here used to call this "intentionally
      // broader than the AMRAP-only PR toast", which stopped being true when
      // the toast was widened — and the two readers disagreeing about what
      // counts as a record was the substance of F38.
      const bestE1rm = bestEstimatedPerformance(working, settings.highRepDiscount)
      if (bestE1rm) {
        record.e1rm = Math.round(estimated1RM(bestE1rm.weight, bestE1rm.reps, settings.highRepDiscount))
        record.weight = bestE1rm.weight
        record.reps = bestE1rm.reps
      }
      if (working.length > 0) {
        const top = working.reduce((a, b) =>
          b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a)
        record.maxWeight = top.weight
        record.maxWeightReps = top.reps
      }
      recRows.push(record)

      // TM trajectory — every logged training max oldest → newest, with runs of
      // the same weight collapsed so the arrow chain shows only real changes.
      const history = await db.trainingMaxes.where('liftId').equals(l.id!).sortBy('setAt')
      const weights = history.map(t => t.weight)
      const sequence = weights.filter((w, i) => i === 0 || w !== weights[i - 1])
      const current = sequence.length > 0 ? sequence[sequence.length - 1] : 0
      const first = sequence.length > 0 ? sequence[0] : 0
      tmRows.push({ name: l.name, current, delta: current - first, sequence })
    }

    // A newer request has superseded this one: drop the result on the floor
    // rather than publishing another lift's records under the current name.
    if (!isCurrent()) return
    setRecords(recRows)
    setTms(tmRows)
  }

  const lb = () => <span class="text-xs font-normal text-muted ml-1 tracking-widest [text-shadow:none]">LB</span>

  const recordRows = () => (
    <table class={`w-full ${props.compact ? '' : 'mb-10'}`}>
      <caption class="sr-only">Heaviest set and best estimated 1RM</caption>
      <thead class="sr-only">
        <tr><th scope="col">Record</th><th scope="col">Weight</th><th scope="col">Set</th></tr>
      </thead>
      <For each={records()}>
        {r => (
          <tbody>
            <tr class="align-baseline">
              <th scope="row" class={`text-left font-normal text-text uppercase tracking-wider wrap-anywhere ${props.compact ? 'pt-1' : 'pt-4'}`}>{r.name}</th>
              <Show
                when={r.maxWeight !== null}
                fallback={<td colspan={2} class="text-right text-faint text-xs tracking-widest">NO SETS YET</td>}
              >
                <td class={`pl-1.5 text-right whitespace-nowrap text-accent font-semibold tracking-tight ${props.compact ? 'text-3xl lit' : 'text-[clamp(1.25rem,1rem+5.5vw,2.25rem)] leading-10'}`}>{r.maxWeight}{lb()}</td>
                <td class="text-muted text-sm pl-3 whitespace-nowrap text-right">×{r.maxWeightReps}</td>
              </Show>
            </tr>
            <Show when={r.e1rm !== null}>
              <tr class="align-baseline">
                <th scope="row" class="pl-2 text-left font-normal text-faint text-xs tracking-widest">
                  <span class="sr-only">{r.name} </span>EST. 1RM
                </th>
                <td class="text-right whitespace-nowrap text-text text-sm">{r.e1rm}{lb()}</td>
                <td class="text-muted text-sm pl-3 whitespace-nowrap text-right">{r.weight}×{r.reps}</td>
              </tr>
            </Show>
          </tbody>
        )}
      </For>
    </table>
  )

  return (
    <Show
      when={!read.error()}
      fallback={
        <AsyncErrorBox
          title="Could not read your records"
          error={read.error()!}
          onRetry={() => void read.retry()}
        />
      }
    >
    <Show when={!read.loading()} fallback={<div class="text-muted text-sm tracking-widest uppercase">Loading…</div>}>
      <Show when={!props.compact} fallback={recordRows()}>
        <Rule label="RECORDS" class="text-muted mb-4" />
        {recordRows()}

        <Rule label="TRAINING MAX . PROGRESSION" class="text-muted mb-4" />
        <ul class="space-y-4">
          <For each={tms()}>
            {t => (
              <li>
                <div class="flex items-baseline gap-3 mb-1">
                  <h3 class="flex-1 min-w-0 break-words text-text uppercase tracking-wider">{t.name}</h3>
                  <span class="text-text text-lg">
                    {t.current}<span class="text-xs text-muted ml-1 tracking-widest">LB</span>
                  </span>
                  <Show when={t.delta !== 0}>
                    <span
                      class={`text-xs tracking-widest w-12 text-right ${t.delta > 0 ? 'text-accent' : 'text-info'}`}
                    >
                      {t.delta > 0 ? '+' : ''}{t.delta}
                    </span>
                  </Show>
                </div>
                <Show
                  when={t.sequence.length > 1}
                  fallback={
                    <div class="text-faint text-xs tracking-widest pl-2">
                      {t.sequence.length === 1 ? 'NO CHANGES YET' : 'NO TRAINING MAX'}
                    </div>
                  }
                >
                  <TmSteps sequence={t.sequence} />
                  <ol class="text-muted text-xs tracking-wider pl-2 flex flex-wrap gap-x-2 gap-y-1">
                    <For each={t.sequence}>
                      {(w, i) => (
                        <li><Show when={i() > 0}><span aria-hidden="true" class="text-faint">→ </span></Show>{w}</li>
                      )}
                    </For>
                  </ol>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Show>
    </Show>
  )
}
