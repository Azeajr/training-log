import { announce } from '@ui-sdk/core'
import { Toolbar, ToolbarButton } from '@ui-sdk/solid/toolbar'

const BUTTON = 'min-w-8 pointer-coarse:min-w-9 text-muted text-xs hover:text-accent aria-disabled:opacity-30'

interface Props {
  /** The row being moved, for the buttons' names and the announcement. */
  name: string
  index: number
  count: number
  onMove: (delta: 1 | -1) => void | Promise<void>
  class?: string
}

/**
 * Reorders a row of a list. The row that takes this one's place has the same
 * buttons, so what moved is said aloud, and focus stays with the row pressed.
 */
export default function MoveButtons(props: Props) {
  let up: HTMLElement | undefined
  let down: HTMLElement | undefined

  const move = async (delta: 1 | -1) => {
    const { name, count } = props
    const position = props.index + delta + 1
    await props.onMove(delta)
    announce(`${name} moved to ${position} of ${count}`)
    // The list may have moved this row's elements, which drops their focus.
    const target = delta === -1 ? up : down
    if (target?.isConnected && !target.contains(document.activeElement)) target.focus({ preventScroll: true })
  }

  return (
    <Toolbar aria-label={`Reorder ${props.name}`} class={`flex shrink-0 ${props.class ?? ''}`}>
      <ToolbarButton ref={el => { up = el }} disabled={props.index === 0} onClick={() => move(-1)} aria-label={`Move ${props.name} up`} class={BUTTON}>
        ▲
      </ToolbarButton>
      <ToolbarButton ref={el => { down = el }} disabled={props.index === props.count - 1} onClick={() => move(1)} aria-label={`Move ${props.name} down`} class={BUTTON}>
        ▼
      </ToolbarButton>
    </Toolbar>
  )
}
