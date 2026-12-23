/** Scrolls an element into view, without motion for someone who turned it off. */
export function reveal(el: Element | null | undefined, block: ScrollLogicalPosition = 'center') {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block })
}
