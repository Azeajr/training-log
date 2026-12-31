import Button from '../ui/Button'

interface Props {
  /** Which set, for the button's name: "joker set 1". */
  set: string
  onRemove: () => void
}

/**
 * Takes an added set away again, before it is logged. It asks nothing first: nothing
 * was recorded, and the button that added the set comes straight back.
 */
export default function RemoveSetButton(props: Props) {
  return (
    <Button
      onClick={() => props.onRemove()}
      aria-label={`Remove ${props.set}`}
      // The negative margin takes a touch target's height back out of the row.
      class="shrink-0 ml-auto -my-2 text-muted text-xs font-mono tracking-widest hover:text-accent"
    >
      REMOVE
    </Button>
  )
}
