/** Scrolls an element into view, without motion for someone who turned it off. */
export function reveal(el: Element | null | undefined, block: ScrollLogicalPosition = 'center') {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block })
}

/**
 * Centers the set being logged. One too tall for the room between the bars, which a
 * band picker makes it, shows its end instead: that is where LOG is.
 */
export function revealSet(el: HTMLElement | undefined) {
  const area = el?.closest('main')
  if (!area) return reveal(el)
  const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(area)
  const room = area.clientHeight - parseFloat(scrollPaddingTop) - parseFloat(scrollPaddingBottom)
  reveal(el, el!.offsetHeight > room ? 'end' : 'center')
}
