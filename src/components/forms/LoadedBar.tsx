import { For } from 'solid-js'
import type { PlateLoadMode } from '../../lib/calc'

interface Props {
  /** One side's plates, heaviest first; all of them for a single stack. */
  plates: number[]
  mode: PlateLoadMode
  /** A shorter bar, to stand beside the weight instead of under it. */
  compact?: boolean
}

const H = 64
const MID = H / 2
const GAP = 2
const COLLAR = 5
// Overall width, and the sleeve: where one side's plates may sit, from the
// collar out. A single stack hangs on one pin with nothing on the other end.
const SIZE = { full: { bar: 320, sleeve: 104, pin: 200 }, compact: { bar: 200, sleeve: 68, pin: 112 } }

/** A 45 fills the height; lighter plates shrink on a curve that keeps a 2.5 visible. */
const plateHeight = (lb: number) => H * Math.min(1, 0.2 + 0.8 * Math.sqrt(lb / 45))
const plateWidth = (lb: number) => 5 + Math.min(9, lb / 5)

/** Plates laid outward from the collar, squeezed if the sleeve would overflow. */
export function layPlates(plates: number[], room: number) {
  const natural = plates.reduce((sum, lb) => sum + plateWidth(lb) + GAP, 0)
  const scale = Math.min(1, room / Math.max(1, natural))
  let at = 0
  return plates.map(lb => {
    const width = plateWidth(lb) * scale
    const placed = { lb, at, width, height: plateHeight(lb) }
    at += width + GAP * scale
    return placed
  })
}

/**
 * The bar as it should look on the rack: this set's plates, drawn to relative
 * size. A picture of the line of text under it, which is what gets read out.
 */
export default function LoadedBar(props: Props) {
  const paired = () => props.mode === 'paired'
  const size = () => props.compact ? SIZE.compact : SIZE.full
  const width = () => paired() ? size().bar : size().pin
  const laid = () => layPlates(props.plates, paired() ? size().sleeve : size().pin - 28)
  const collar = () => paired() ? size().sleeve + COLLAR + GAP + 6 : 14

  const Plate = (p: { x: number; width: number; height: number }) => (
    <rect
      x={p.x} y={MID - p.height / 2 + 0.75} width={p.width} height={p.height - 1.5}
      fill="var(--color-accent)" fill-opacity="0.28" stroke="var(--color-accent)" stroke-width="1.5"
    />
  )

  return (
    <svg viewBox={`0 0 ${width()} ${H}`} aria-hidden="true" class="block h-auto max-w-full" style={{ width: `${width() / 16}rem` }}>
      <rect x="4" y={MID - 1.5} width={width() - 8} height="3" fill="var(--color-border)" />
      <rect x={collar() - COLLAR} y={MID - 7} width={COLLAR} height="14" fill="var(--color-muted)" />
      {paired() && <rect x={width() - collar()} y={MID - 7} width={COLLAR} height="14" fill="var(--color-muted)" />}
      <For each={laid()} keyed={false}>
        {p => (
          <>
            <Plate x={paired() ? collar() - COLLAR - GAP - p().at - p().width : collar() + GAP + p().at} width={p().width} height={p().height} />
            {paired() && <Plate x={width() - collar() + COLLAR + GAP + p().at} width={p().width} height={p().height} />}
          </>
        )}
      </For>
    </svg>
  )
}
