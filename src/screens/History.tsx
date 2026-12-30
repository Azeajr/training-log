import {
  Calendar, CalendarDay, CalendarGrid, CalendarHeading, CalendarNext, CalendarPrevious,
  CalendarWeekday, CalendarWeekdays, CalendarWeeks,
} from '@ui-sdk/solid/calendar'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/solid/collapsible'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/solid/tabs'
import { createSignal, createMemo, createEffect, createUniqueId, onSettled, For, Show, untrack } from 'solid-js'
import { useNavigate, useSearchParams } from '@solidjs/router'
import { db } from '../db/index'
import type { Session, Lift, Set as TrainingSet, AccessorySet } from '../types/domain'
import { estimated1RM } from '../lib/calc'
import { prSessionIds, type PerformanceRecord } from '../lib/pr'
import { isWorkingPerformance } from '../lib/performance'
import { formatDateShort, formatDateLong } from '../lib/format'
import { settings } from '../store/settings-store'
import SectionLabel from '../components/layout/SectionLabel'
import WeekBadge from '../components/layout/WeekBadge'
import NotesBlock from '../components/forms/NotesBlock'
import ExerciseSetsBlock from '../components/forms/ExerciseSetsBlock'
import LiftSetsByType from '../components/forms/LiftSetsByType'
import RecordsPanel from '../components/stats/RecordsPanel'
import AsyncErrorBox from '../components/ui/AsyncErrorBox'
import ExerciseHistoryModal from '../components/modals/ExerciseHistoryModal'
import { gapsForSession } from '../store/save-failure-store'
import { createAsyncRead } from '../lib/async-read'
import Button from '../components/ui/Button'
import ChoiceChips from '../components/ui/ChoiceChips'
import Fold from '../components/ui/Fold'
import FoldGlyph from '../components/ui/FoldGlyph'
import ToggleChip from '../components/ui/ToggleChip'

const MONTH_BUTTON = 'min-h-11 min-w-11 text-muted hover:text-text text-sm font-mono'

type ViewMode = 'lift' | 'date' | 'calendar' | 'records'

const dateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const longDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full' })

/** The local midnight an ISO calendar date names. */
const dateOf = (iso: string) => {
  const [year, month, day = 1] = iso.split('-').map(Number)
  return new Date(year, month - 1, day)
}

const HISTORY_LIFT_KEY = 'history-lift'
// The lift filter was remembered and the view mode wasn't, so a user who lives
// in the calendar landed on by-lift every visit. Both, or neither.
const HISTORY_MODE_KEY = 'history-mode'

const VIEW_MODES: ViewMode[] = ['lift', 'date', 'calendar', 'records']

const MODE_LABEL: Record<ViewMode, string> = {
  lift: 'By lift',
  date: 'By date',
  calendar: 'Calendar',
  records: 'Records',
}

const readStoredMode = (): ViewMode => {
  try {
    const stored = localStorage.getItem(HISTORY_MODE_KEY)
    return VIEW_MODES.includes(stored as ViewMode) ? (stored as ViewMode) : 'lift'
  } catch {
    return 'lift'
  }
}

interface SessionRow {
  session: Session
  liftName: string
  amrapWeight?: number
  amrapReps?: number
}

interface Detail {
  sets: TrainingSet[]
  accessorySets: AccessorySet[]
  exerciseNames: Map<number, string>
  notes: string | null
  notesByExercise: Map<number, string>
}

interface ChartPoint { date: Date; weight: number }
interface PlotPoint { x: number; y: number; date: Date; weight: number }
interface ActivePoint { x: number; y: number; label: string; color: string }

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

// Catmull-Rom → cubic-bezier conversion so the line reads as a trend rather
// than a jagged connect-the-dots; degenerates to a straight segment for 2 pts.
// Control points are clamped into each segment's own bounding box: a cubic
// bezier is guaranteed to stay within the convex hull of its 4 control
// points, so this keeps a sharp direction change (steep rise into a flat
// plateau, say) from bulging the curve backward past its own endpoints.
function smoothPath(points: PlotPoint[]): string {
  if (points.length === 0) return ''
  if (points.length < 3) return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  let d = `M ${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] ?? p2
    const [xLo, xHi] = p1.x < p2.x ? [p1.x, p2.x] : [p2.x, p1.x]
    const [yLo, yHi] = p1.y < p2.y ? [p1.y, p2.y] : [p2.y, p1.y]
    const c1x = clamp(p1.x + (p2.x - p0.x) / 6, xLo, xHi)
    const c1y = clamp(p1.y + (p2.y - p0.y) / 6, yLo, yHi)
    const c2x = clamp(p2.x - (p3.x - p1.x) / 6, xLo, xHi)
    const c2y = clamp(p2.y - (p3.y - p1.y) / 6, yLo, yHi)
    d += ` C ${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`
  }
  return d
}

function TmChart(props: { primary: ChartPoint[]; secondary?: ChartPoint[] }) {
  // Close to a phone's width, so the labels draw near their nominal size.
  const W = 360, H = 190
  const PAD_LEFT = 30, PAD_RIGHT = 8, PAD_TOP = 22, PAD_BOTTOM = 24
  const fillId = createUniqueId()
  const plotW = W - PAD_LEFT - PAD_RIGHT
  const plotH = H - PAD_TOP - PAD_BOTTOM
  const X_TICK_COUNT = 4

  const [active, setActive] = createSignal<ActivePoint | null>(null)

  const all = createMemo(() => [...props.primary, ...(props.secondary ?? [])])
  const minDate = createMemo(() => Math.min(...all().map(d => d.date.getTime())))
  const maxDate = createMemo(() => Math.max(...all().map(d => d.date.getTime())))
  const minW = createMemo(() => Math.min(...all().map(d => d.weight)))
  const maxW = createMemo(() => Math.max(...all().map(d => d.weight)))

  const toXY = (d: ChartPoint): PlotPoint => {
    const dateSpan = maxDate() - minDate() || 1
    const range = maxW() - minW() || 1
    const x = PAD_LEFT + ((d.date.getTime() - minDate()) / dateSpan) * plotW
    const y = PAD_TOP + plotH - ((d.weight - minW()) / range) * plotH
    return { x, y, date: d.date, weight: d.weight }
  }

  const primaryPts = createMemo(() => props.primary.map(toXY))
  const secondaryPts = createMemo(() => (props.secondary ?? []).map(toXY))

  const extendedPrimaryPts = createMemo(() => {
    const pts = primaryPts()
    if (pts.length < 1) return pts
    const last = pts[pts.length - 1]
    if (last.date.getTime() < maxDate()) {
      return [...pts, toXY({ date: new Date(maxDate()), weight: last.weight })]
    }
    return pts
  })

  // Smooth only the real points; the synthetic flat-extension tail is a plain
  // line so it can't drag the curve's tangent into an overshoot dip.
  const primaryPath = createMemo(() => {
    const pts = primaryPts()
    if (pts.length < 2) return ''
    const ext = extendedPrimaryPts()
    const tail = ext.length > pts.length ? ` L ${ext[ext.length - 1].x.toFixed(1)},${ext[ext.length - 1].y.toFixed(1)}` : ''
    return smoothPath(pts) + tail
  })
  /** The ground under the training max, down to the axis. */
  const areaPath = createMemo(() => {
    const pts = extendedPrimaryPts()
    if (!primaryPath() || pts.length < 2) return ''
    const base = PAD_TOP + plotH
    return `${primaryPath()} L ${pts[pts.length - 1].x.toFixed(1)},${base} L ${pts[0].x.toFixed(1)},${base} Z`
  })
  const secondaryPath = createMemo(() => secondaryPts().length >= 2 ? smoothPath(secondaryPts()) : '')

  const yTicks = createMemo(() => {
    const lo = minW(), hi = maxW()
    return lo === hi ? [lo] : [lo, (lo + hi) / 2, hi]
  })

  const yTickY = (w: number) => PAD_TOP + plotH - ((w - minW()) / (maxW() - minW() || 1)) * plotH

  const dateLabel = (t: number) => formatDateShort(new Date(t))

  // Recharts-style auto axis: several evenly spaced ticks across the domain,
  // not just the two endpoints. Spans shorter than the tick count in days can
  // format adjacent ticks to the same label — keep the first of each run.
  const xTicks = createMemo(() => {
    const lo = minDate(), hi = maxDate()
    if (all().length === 0) return []
    if (lo === hi) return [lo]
    const ticks = Array.from({ length: X_TICK_COUNT }, (_, i) => lo + (hi - lo) * (i / (X_TICK_COUNT - 1)))
    return ticks.filter((t, i) => i === 0 || dateLabel(t) !== dateLabel(ticks[i - 1]))
  })

  const xTickX = (t: number) => PAD_LEFT + ((t - minDate()) / (maxDate() - minDate() || 1)) * plotW

  const togglePoint = (p: PlotPoint, color: string) => {
    const label = `${dateLabel(p.date.getTime())} · ${p.weight}lb`
    setActive(a => (a && a.x === p.x && a.y === p.y ? null : { x: p.x, y: p.y, label, color }))
  }

  const range = (name: string, points: ChartPoint[]) => points.length < 2 ? null
    : `${name} from ${points[0].weight} to ${points[points.length - 1].weight} lb`
  const summary = () => [range('Training max', props.primary), range('estimated 1RM', props.secondary ?? [])]
    .filter(Boolean).join(', ') + `, ${dateLabel(minDate())} to ${dateLabel(maxDate())}`

  const [showData, setShowData] = createSignal(false)
  const readings = createMemo(() => [
    ...props.primary.map(p => ({ ...p, of: 'TM' })),
    ...(props.secondary ?? []).map(p => ({ ...p, of: 'est. 1RM' })),
  ].toSorted((a, b) => b.date.getTime() - a.date.getTime()))

  return (
    <>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary()} class="w-full h-auto max-h-72 select-none">
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--color-accent)" stop-opacity="0.3" />
          <stop offset="1" stop-color="var(--color-accent)" stop-opacity="0" />
        </linearGradient>
      </defs>
      <line x1={PAD_LEFT} y1={PAD_TOP} x2={PAD_LEFT} y2={PAD_TOP + plotH} stroke="var(--color-border-dim)" stroke-width="0.5" />
      <line x1={PAD_LEFT} y1={PAD_TOP + plotH} x2={W - PAD_RIGHT} y2={PAD_TOP + plotH} stroke="var(--color-border-dim)" stroke-width="0.5" />

      <For each={yTicks()}>
        {w => (
          <>
            <line x1={PAD_LEFT} y1={yTickY(w)} x2={W - PAD_RIGHT} y2={yTickY(w)} stroke="var(--color-border-dim)" stroke-width="0.75" stroke-dasharray="2 4" />
            <text x={PAD_LEFT - 6} y={yTickY(w) + 3.5} text-anchor="end" font-size="10.5" fill="var(--color-muted)">{Math.round(w)}</text>
          </>
        )}
      </For>

      <For each={xTicks()}>
        {(t, i) => {
          const anchor = () => i() === 0 ? 'start' : i() === xTicks().length - 1 ? 'end' : 'middle'
          return (
            <>
              <line x1={xTickX(t)} y1={PAD_TOP + plotH} x2={xTickX(t)} y2={PAD_TOP + plotH + 3} stroke="var(--color-border-dim)" stroke-width="0.5" />
              <text x={xTickX(t)} y={H - 6} text-anchor={anchor()} font-size="10.5" fill="var(--color-muted)">{dateLabel(t)}</text>
            </>
          )
        }}
      </For>

      <Show when={primaryPath()}>
        <path d={areaPath()} fill={`url(#${fillId})`} class="motion-appear" />
        <path d={primaryPath()} fill="none" stroke="var(--color-accent)" stroke-width="2" pathLength="1" class="motion-draw" />
      </Show>
      <Show when={secondaryPath()}>
        <path d={secondaryPath()} fill="none" stroke="var(--color-warn)" stroke-width="1.5" stroke-dasharray="4 3" class="motion-appear" />
      </Show>
      {/* Where each line stands now. One reading draws no line, so it gets no mark. */}
      <For each={[
        { point: primaryPath() ? extendedPrimaryPts().at(-1) : undefined, color: 'var(--color-accent)' },
        { point: secondaryPath() ? secondaryPts().at(-1) : undefined, color: 'var(--color-warn)' },
      ]} keyed={false}>
        {end => (
          <Show when={end().point}>
            {p => <rect x={p().x - 3} y={p().y - 3} width="6" height="6" fill={end().color} class="motion-appear" />}
          </Show>
        )}
      </For>

      <For each={primaryPts()}>
        {p => <circle cx={p.x} cy={p.y} r="6" fill="transparent" class="cursor-pointer" onClick={() => togglePoint(p, 'var(--color-accent)')} />}
      </For>
      <For each={secondaryPts()}>
        {p => <circle cx={p.x} cy={p.y} r="6" fill="transparent" class="cursor-pointer" onClick={() => togglePoint(p, 'var(--color-warn)')} />}
      </For>

      <Show when={active()}>
        {a => {
          const w = a().label.length * 6.1 + 10
          const tx = Math.min(Math.max(a().x, PAD_LEFT + w / 2), W - PAD_RIGHT - w / 2)
          const ty = a().y < PAD_TOP + 8 ? a().y + 20 : a().y - 11
          return (
            <g pointer-events="none">
              <line x1={a().x} y1={PAD_TOP} x2={a().x} y2={PAD_TOP + plotH} stroke="var(--color-border)" stroke-width="0.5" stroke-dasharray="2 2" />
              <circle cx={a().x} cy={a().y} r="3" fill={a().color} />
              <rect x={tx - w / 2} y={ty - 12} width={w} height="17" fill="var(--color-surface)" stroke="var(--color-border)" stroke-width="0.5" />
              <text x={tx} y={ty} text-anchor="middle" font-size="10" fill={a().color}>{a().label}</text>
            </g>
          )
        }}
      </Show>
    </svg>
    <Fold
      open={showData()}
      onOpenChange={setShowData}
      unmount
      triggerClass="flex items-center gap-2 min-h-8 pointer-coarse:min-h-11 text-faint text-xs tracking-widest hover:text-accent"
      trigger="chart data"
    >
      <table class="w-full text-xs text-text-dim">
        <thead class="text-muted text-left uppercase tracking-widest">
          <tr><th scope="col" class="font-normal py-1">Date</th><th scope="col" class="font-normal">Kind</th><th scope="col" class="font-normal text-right">lb</th></tr>
        </thead>
        <tbody>
          <For each={readings()} keyed={false}>
            {r => (
              <tr class="border-t border-border-dim">
                <th scope="row" class="font-normal text-left py-1">{dateLabel(r().date.getTime())}</th>
                <td>{r().of}</td>
                <td class="text-right">{r().weight}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </Fold>
    </>
  )
}

function HistorySessionRow(props: {
  row: SessionRow
  onExpand: (id: number) => void
  expanded: boolean
  detail: Detail | null
  isPr: boolean
  onExerciseClick: (exerciseId: number, name: string) => void
  /** Movement names, so cross sets can say which lift they trained (F10). */
  liftNames: Map<number, string>
}) {
  const navigate = useNavigate()
  const sid = () => props.row.session.id!
  const dateStr = () => formatDateShort(props.row.session.date)
  const e1rm = () => props.row.amrapWeight && props.row.amrapReps
    ? estimated1RM(props.row.amrapWeight, props.row.amrapReps, settings.highRepDiscount).toFixed(1)
    : null

  // Sets this session logged that the database refused. Without this the only
  // trace of a failed save was a 2.5s toast at the time; the row would look
  // complete forever after.
  const gaps = () => gapsForSession(sid())

  return (
    <Collapsible open={props.expanded} onOpenChange={() => props.onExpand(sid())} class="mb-1">
      <CollapsibleTrigger class={`w-full text-left border border-border px-3 py-2 min-h-11 text-sm grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 transition-colors hover:border-muted ${props.expanded ? 'bg-surface' : ''}`}>
        {/* Date carries the header weight (text-text semibold) and the week
            badge the accent, mirroring LiftHistoryModal's date header. The
            ▸/▾ fold glyph is the house fold/unfold idiom (see atlas below). */}
        <span class="min-w-0">
        <span class="block text-text font-semibold">
          <FoldGlyph expanded={props.expanded} class="text-muted font-normal mr-1" />
          {dateStr()}
        </span>{' '}
        <span class="block pl-4 text-xs tracking-wide text-text-dim wrap-break-word">
          {props.row.liftName}
          <WeekBadge week={props.row.session.week} short />
          <Show when={gaps().length > 0}>
            <span class="text-danger ml-2"><span aria-hidden="true">!</span><span class="sr-only">, some sets failed to save</span></span>
          </Show>
        </span>
        </span>{' '}
        <span class="text-right">
          {/* A PR was previously a 5s toast and nothing else — the log kept no
              trace of the best moments in it. */}
          <Show when={props.isPr}>
            <span class="inline-block border border-warn text-warn text-xs font-semibold px-1 mr-2 tracking-widest"><span aria-hidden="true">PR</span><span class="sr-only">personal record when logged,</span></span>
          </Show>
          <Show when={props.row.amrapWeight && props.row.amrapReps}>
            <span class="text-text">{props.row.amrapWeight}×{props.row.amrapReps}</span>{' '}
            <span class="block text-xs text-muted">~ {e1rm()}lb</span>
          </Show>
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
      <Show when={props.expanded ? props.detail : null}>
        {detail => (
          <div class="border border-t-0 border-border px-3 py-2 text-xs text-text-dim space-y-1">
            <Show when={gaps().length > 0}>
              <div class="border border-danger px-2 py-1.5 mb-2">
                <div class="text-danger uppercase tracking-widest text-[0.625rem] mb-1">
                  {gaps().length} set{gaps().length === 1 ? '' : 's'} failed to save
                </div>
                <For each={gaps()}>
                  {g => <div class="text-text-dim">{g.describe}</div>}
                </For>
                <div class="text-faint mt-1">Add them by hand with EDIT below.</div>
              </div>
            </Show>
            <div class="flex justify-end mb-1">
              {/* Glyph atlas — one glyph per meaning, don't improvise new ones:
                  →  navigate-to-action (EDIT →, TM-updated toast)
                  ←  back to parent screen (HistoryEdit)
                  ‹ › page through siblings (calendar months, below)
                  ▸ ▾ fold/unfold in place (CollapsibleSection) */}
              <Button
                onClick={() => navigate(`/history/${sid()}/edit`)}
                class="text-xs text-muted hover:text-accent font-mono tracking-widest"
              >
                EDIT →
              </Button>
            </div>
            <LiftSetsByType sets={detail().sets} e1rm={e1rm()} liftNames={props.liftNames} />
            <Show when={detail().accessorySets.length > 0 || detail().notesByExercise.size > 0}>
              <For each={[...new Set([
                ...detail().accessorySets.map(s => s.exerciseId),
                ...detail().notesByExercise.keys(),
              ])]}>
                {exId => (
                  <ExerciseSetsBlock
                    name={detail().exerciseNames.get(exId) ?? `Exercise ${exId}`}
                    sets={detail().accessorySets.filter(s => s.exerciseId === exId)}
                    note={detail().notesByExercise.get(exId)}
                    nameTone="text-text"
                    nameClass="mb-1 font-semibold"
                    onNameClick={() =>
                      props.onExerciseClick(exId, detail().exerciseNames.get(exId) ?? `Exercise ${exId}`)
                    }
                  />
                )}
              </For>
            </Show>
            <Show when={detail().notes}>
              <NotesBlock text={detail().notes!} />
            </Show>
          </div>
        )}
      </Show>
      </CollapsiblePanel>
    </Collapsible>
  )
}

export default function History() {
  const [searchParams] = useSearchParams()
  const [mode, setModeSignal] = createSignal<ViewMode>(readStoredMode())
  const setMode = (m: ViewMode) => {
    setModeSignal(m)
    try { localStorage.setItem(HISTORY_MODE_KEY, m) } catch { /* private mode */ }
  }
  const [lifts, setLifts] = createSignal<Lift[]>([])
  const [prSessions, setPrSessions] = createSignal<Set<number>>(new Set())
  const [historyExercise, setHistoryExercise] = createSignal<{ id: number; name: string } | null>(null)
  const [showArchived, setShowArchived] = createSignal(false)
  // Default the lift filter to active lifts only; archived ones still carry
  // history and can be revealed on demand.
  const visibleLifts = createMemo(() =>
    showArchived() ? lifts() : lifts().filter(l => !l.archived)
  )
  const rawLiftId = untrack(() => searchParams.liftId)
  const [selectedLiftId, setSelectedLiftId] = createSignal<number | null>(
    rawLiftId ? parseInt(Array.isArray(rawLiftId) ? rawLiftId[0] : rawLiftId, 10) : null
  )
  const [sessions, setSessions] = createSignal<SessionRow[]>([])
  const [tmHistory, setTmHistory] = createSignal<ChartPoint[]>([])
  const [expanded, setExpanded] = createSignal<number | null>(null)
  const [detail, setDetail] = createSignal<Detail | null>(null)

  const [calendarMonth, setCalendarMonth] = createSignal(dateKey(new Date()).slice(0, 7))
  const [monthSessions, setMonthSessions] = createSignal<Session[]>([])
  const [selectedDay, setSelectedDay] = createSignal<string | null>(null)
  const [selectedDayRows, setSelectedDayRows] = createSignal<SessionRow[]>([])

  const e1rmHistory = createMemo<ChartPoint[]>(() =>
    sessions()
      .toReversed()
      .filter(r => r.amrapWeight != null && r.amrapReps != null)
      .map(r => ({
        date: new Date(r.session.date),
        weight: Math.round(estimated1RM(r.amrapWeight!, r.amrapReps!, settings.highRepDiscount) * 10) / 10,
      }))
  )

  // Each of these used to be `void load(...)`: unkeyed, uncaught. A late result
  // published over a newer selection, and a rejection escaped into nothing —
  // leaving the screen reporting "No completed sessions yet." over a database
  // full of them, because an empty list is also what an empty log looks like
  // (F20, F21). Separate reads because the two effects both fire when the mode
  // changes, so one shared token would have them supersede each other.
  const read = createAsyncRead()
  const monthRead = createAsyncRead()

  createEffect(() => ({ m: mode(), selId: selectedLiftId() }), ({ m, selId }) => {
    void read.run(isCurrent => load(m, selId, isCurrent))
  })

  // Which sessions were a PR when they happened. Computed once over the whole
  // log rather than per view, so the calendar — which only ever loads one day —
  // gets the same answer as the by-lift list.
  // Best-effort, like the mid-workout PR toast: a missing badge is a missing
  // badge, but an unhandled rejection here used to be indistinguishable from
  // the screen's real failures.
  onSettled(() => { void loadPrs().catch(() => {}) })

  const loadPrs = async () => {
    const sessions = (await db.sessions.toArray()).filter(s => s.status === 'completed')
    const ids = sessions.map(s => s.id!).filter(Boolean)
    if (ids.length === 0) return
    const working = await db.sets
      .where('sessionId').anyOf(ids)
      .filter(isWorkingPerformance)
      .toArray()
    const byId = new Map(sessions.map(s => [s.id!, s]))
    const records: PerformanceRecord[] = []
    for (const set of working) {
      const s = byId.get(set.sessionId)
      if (!s) continue
      // A cross block trains another movement, so it scores against that lift's
      // history — the badge still lands on the session it was logged in.
      const liftId = set.type === 'cross' ? set.liftId : s.liftId
      if (liftId == null) continue
      records.push({
        sessionId: set.sessionId,
        liftId,
        date: new Date(s.date),
        weight: set.weight,
        reps: set.reps,
      })
    }
    setPrSessions(prSessionIds(records, settings.highRepDiscount))
  }

  createEffect(() => mode() === 'calendar' ? calendarMonth() : null, month => {
    if (month) void monthRead.run(isCurrent => loadMonth(month, isCurrent))
  })

  createEffect(() => ({ day: selectedDay(), inMonth: monthSessions(), all: lifts() }), ({ day, inMonth, all }) => {
    if (!day) { setSelectedDayRows([]); return }
    const ds = inMonth.filter(s => dateKey(new Date(s.date)) === day)
    // Keyed on the day it was built for: a slow build for day A used to land
    // under day B and present A's sessions as B's (F20).
    void buildRows(ds, all)
      .then(rows => {
        if (selectedDay() === day) setSelectedDayRows(rows)
      })
      .catch(() => setSelectedDayRows([]))
  })

  const loadMonth = async (month: string, isCurrent: () => boolean) => {
    const all = await db.sessions
      .filter(s => s.status === 'completed' && dateKey(new Date(s.date)).startsWith(month))
      .toArray()
    // A late month read used to erase the selected month's badges by writing
    // the previous month's sessions over them (F20).
    if (!isCurrent()) return
    setMonthSessions(all)
    setSelectedDay(null)
  }

  const sessionsPerDay = createMemo(() => {
    const perDay = new Map<string, number>()
    for (const s of monthSessions()) {
      const day = dateKey(new Date(s.date))
      perDay.set(day, (perDay.get(day) ?? 0) + 1)
    }
    return perDay
  })

  const dayLabel = (iso: string) => {
    const n = sessionsPerDay().get(iso) ?? 0
    return `${longDate.format(dateOf(iso))}${n > 0 ? `, ${n} session${n === 1 ? '' : 's'}` : ''}`
  }

  const dayCellClass = (n: number) => {
    if (n === 0) return 'border border-border-dim text-muted'
    if (n === 1) return 'border border-accent/40 text-accent bg-accent/10'
    if (n === 2) return 'border border-accent/70 text-accent bg-accent/25'
    return 'border border-accent text-on-accent bg-accent'
  }

  const load = async (m: ViewMode, selId: number | null, isCurrent: () => boolean) => {
    const allLifts = await db.lifts.orderBy('order').toArray()
    if (!isCurrent()) return
    setLifts(allLifts)
    if (!selId && allLifts.length > 0) {
      // Wrapped like readStoredMode above. A denied storage read used to throw
      // straight out of here, and the remembered lift is a convenience — losing
      // it should cost the convenience, not the screen (F21).
      let stored: string | null = null
      try { stored = localStorage.getItem(HISTORY_LIFT_KEY) } catch { /* private mode */ }
      const firstActive = allLifts.find(l => !l.archived) ?? allLifts[0]
      setSelectedLiftId(stored ? parseInt(stored, 10) : firstActive.id!)
      return
    }

    if (m === 'lift' && selId) {
      const tms = await db.trainingMaxes.where('liftId').equals(selId).sortBy('setAt')
      const liftSessions = await db.sessions
        .where('liftId').equals(selId)
        .filter(s => s.status === 'completed')
        .toArray()
      liftSessions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      const rows = await buildRows(liftSessions, allLifts)
      // A late lift read used to replace the current lift's list wholesale (F20).
      if (!isCurrent()) return
      setTmHistory(tms.map(t => ({ date: new Date(t.setAt), weight: t.weight })))
      setSessions(rows)
    } else if (m === 'date') {
      const allSessions = await db.sessions
        .filter(s => s.status === 'completed')
        .toArray()
      allSessions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      const rows = await buildRows(allSessions, allLifts)
      if (!isCurrent()) return
      setSessions(rows)
    }
  }

  const buildRows = async (ss: Session[], allLifts: Lift[]): Promise<SessionRow[]> => {
    if (ss.length === 0) return []
    const sessionIds = ss.map(s => s.id!)
    const amrapSets = await db.sets.where('sessionId').anyOf(sessionIds).filter(s => s.isAmrap).toArray()
    const amrapBySession = new Map(amrapSets.map(s => [s.sessionId, s]))
    return ss.map(s => {
      const lift = allLifts.find(l => l.id === s.liftId)
      const amrap = amrapBySession.get(s.id!)
      return {
        session: s,
        liftName: lift?.name ?? '?',
        amrapWeight: amrap?.weight,
        amrapReps: amrap?.reps ?? undefined,
      }
    })
  }

  const readError = () => read.error() ?? monthRead.error()

  // Movement names for cross sets, which carry a liftId and nothing else. The
  // roster is already loaded for the filter chips, so this costs no read.
  const liftNames = createMemo(() => new Map(lifts().map(l => [l.id!, l.name])))

  const handleExpand = async (sessionId: number) => {
    if (expanded() === sessionId) { setExpanded(null); setDetail(null); return }
    setExpanded(sessionId)
    // Cleared first. `detail` is one signal shared by every row, so opening B
    // while A was open attached A's sets to B's panel immediately — and then a
    // late A response could replace B's once it arrived (F19).
    setDetail(null)
    const [sets, accSets, accNotes, session] = await Promise.all([
      db.sets.where('sessionId').equals(sessionId).toArray(),
      db.accessorySets.where('sessionId').equals(sessionId).toArray(),
      db.accessoryNotes.where('sessionId').equals(sessionId).toArray(),
      db.sessions.get(sessionId),
    ])
    const notesByExercise = new Map(accNotes.map(n => [n.exerciseId, n.notes]))
    let exerciseNames = new Map<number, string>()
    const exIds = [...new Set([...accSets.map(s => s.exerciseId), ...notesByExercise.keys()])]
    if (exIds.length > 0) {
      const exercises = await db.exercises.where('id').anyOf(exIds).toArray()
      exerciseNames = new Map(exercises.map(e => [e.id!, e.name]))
    }
    if (expanded() !== sessionId) return
    setDetail({ sets, accessorySets: accSets, exerciseNames, notes: session?.notes ?? null, notesByExercise })
  }

  const sessionRows = (rows: () => SessionRow[]) => (
    <ul>
      <For each={rows()} keyed={row => row.session.id}>
        {row => (
          <li class="[content-visibility:auto] [contain-intrinsic-size:auto_3.625rem]">
            <HistorySessionRow
              row={row()}
              onExpand={id => void handleExpand(id)}
              expanded={expanded() === row().session.id}
              detail={expanded() === row().session.id ? detail() : null}
              isPr={prSessions().has(row().session.id!)}
              onExerciseClick={(id, name) => setHistoryExercise({ id, name })}
              liftNames={liftNames()}
            />
          </li>
        )}
      </For>
    </ul>
  )

  const sessionList = () => (
    <Show
      when={sessions().length > 0}
      fallback={<Show when={!readError()}><p class="text-muted text-sm">No completed sessions yet.</p></Show>}
    >
      <h2 class="sr-only">Sessions</h2>
      {sessionRows(sessions)}
    </Show>
  )

  // A screen that cannot read its data has to say so. Without this the empty
  // session list rendered "No completed sessions yet." — which describes an
  // empty log, not an unreadable one (F21). The tabs stay above it: changing
  // view re-runs the read, which is a second way out besides RETRY.
  const problem = () => (
    <Show when={readError()}>
      <AsyncErrorBox
        title="Could not read your history"
        error={readError()!}
        onRetry={() => { void read.retry(); void monthRead.retry() }}
        class="mb-4"
      />
    </Show>
  )

  return (
    <div class="p-4 md:p-8 font-mono max-w-3xl mx-auto">
      {/* Manual: each view reads the database, so arrowing past one on the way
          to another must not open it. */}
      <Tabs value={mode()} onValueChange={m => { if (m) setMode(m) }} activation="manual">
        <TabsList aria-label="View" class="flex mb-4 border border-border">
          <For each={VIEW_MODES}>
            {m => (
              <TabsTab
                value={m}
                class="flex-1 min-h-11 py-2 text-xs uppercase tracking-widest text-muted hover:text-text border-b-2 border-transparent data-selected:border-accent data-selected:bg-surface-high data-selected:text-accent focus-visible:-outline-offset-2"
              >
                {MODE_LABEL[m]}
              </TabsTab>
            )}
          </For>
        </TabsList>

        {problem()}

        <TabsPanel value="records">
          <RecordsPanel />
        </TabsPanel>

        <TabsPanel value="lift">
          <ChoiceChips
            label="Lift"
            hideLabel
            value={selectedLiftId() === null ? null : String(selectedLiftId())}
            onChange={id => {
              setSelectedLiftId(Number(id))
              // A denied write costs the remembered choice, not the choice.
              try { localStorage.setItem(HISTORY_LIFT_KEY, id) } catch { /* private mode */ }
            }}
            options={visibleLifts().map(l => ({ value: String(l.id!), label: l.name }))}
            class="flex flex-wrap gap-1.5 mb-4"
            chipClass="grow uppercase whitespace-nowrap"
          />
          <Show when={lifts().some(l => l.archived)}>
            <ToggleChip active={showArchived()} onChange={setShowArchived} class="mb-4 uppercase">
              archived lifts
            </ToggleChip>
          </Show>
          {/* Records for the lift already on screen, above its own chart — the
              summary before the detail, instead of on another tab. */}
          <Show when={selectedLiftId() != null}>
            <div class="mb-4">
              <RecordsPanel liftId={selectedLiftId()!} compact />
            </div>
          </Show>
          <Show when={tmHistory().length > 1 || e1rmHistory().length > 1}>
            <div class="mb-4">
              <h2 class="sr-only">Progress</h2>
              <div class="flex gap-4 text-xs font-mono mb-1">
                <Show when={tmHistory().length > 1}><span class="text-accent">— TM</span></Show>
                <Show when={e1rmHistory().length > 1}><span class="text-warn">- - est. 1RM</span></Show>
              </div>
              <TmChart primary={tmHistory()} secondary={e1rmHistory()} />
            </div>
          </Show>
          {sessionList()}
        </TabsPanel>

        <TabsPanel value="date">{sessionList()}</TabsPanel>

        <TabsPanel value="calendar">
          <Calendar
            value={selectedDay()}
            onValueChange={day => setSelectedDay(day as string | null)}
            month={calendarMonth()}
            onMonthChange={month => setCalendarMonth(month)}
            weekStartsOn={0}
            weekdayFormat="narrow"
            locale="en-US"
            showOutsideDays={false}
            class="mb-4"
          >
            <div class="flex items-center justify-between mb-3">
              <CalendarPrevious aria-label="Previous month" class={MONTH_BUTTON}>‹</CalendarPrevious>
              <CalendarHeading class="text-text uppercase tracking-widest text-sm" />
              <CalendarNext aria-label="Next month" class={MONTH_BUTTON}>›</CalendarNext>
            </div>
            <CalendarGrid class="table-fixed border-separate -mx-1 w-[calc(100%+0.5rem)] border-spacing-1">
              <CalendarWeekdays>
                {index => <CalendarWeekday index={index} class="text-center text-muted text-xs font-normal py-1" />}
              </CalendarWeekdays>
              <CalendarWeeks>
                {cell => (
                  <CalendarDay
                    value={cell.date}
                    aria-label={dayLabel(cell.date)}
                    class={`p-0 text-xs data-selected:ring-2 data-selected:ring-accent data-today:font-bold data-today:outline-2 data-today:-outline-offset-2 data-today:outline-warn focus-visible:outline-2 focus-visible:outline-text ${dayCellClass(sessionsPerDay().get(cell.date) ?? 0)}`}
                  >
                    <span class="aspect-square flex flex-col items-center justify-center">
                      {Number(cell.date.slice(8))}
                      <Show when={sessionsPerDay().get(cell.date)}>
                        {n => <span class="text-[0.625rem]">{n()}</span>}
                      </Show>
                    </span>
                  </CalendarDay>
                )}
              </CalendarWeeks>
            </CalendarGrid>
          </Calendar>
          <Show when={selectedDay()}>
            {day => (
              <Show when={selectedDayRows().length > 0} fallback={<p role="status" class="text-muted text-sm">No sessions on this day.</p>}>
                <div class="mb-2">
                  <SectionLabel class="mb-2">{formatDateLong(dateOf(day()))}</SectionLabel>
                  {sessionRows(selectedDayRows)}
                </div>
              </Show>
            )}
          </Show>
        </TabsPanel>
      </Tabs>

      <Show when={historyExercise()}>
        {ex => (
          <ExerciseHistoryModal
            exerciseName={ex().name}
            exerciseId={ex().id}
            onClose={() => setHistoryExercise(null)}
          />
        )}
      </Show>
    </div>
  )
}
