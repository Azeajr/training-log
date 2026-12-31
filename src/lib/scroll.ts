/** Scrolls an element into view, without motion for someone who turned it off. */
export function reveal(el: Element | null | undefined, block: ScrollLogicalPosition = 'center') {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block })
}

/** The part of `<main>` no bar covers. Its scroll padding follows them. */
function roomIn(area: Element) {
  const { top, bottom } = area.getBoundingClientRect()
  const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(area)
  return { top: top + parseFloat(scrollPaddingTop), bottom: bottom - parseFloat(scrollPaddingBottom) }
}

/**
 * Centers the set being logged. One too tall for the room between the bars, which a
 * band picker makes it, shows its end instead: that is where LOG is.
 */
export function revealSet(el: HTMLElement | null | undefined) {
  const area = el?.closest('main')
  if (!area) return reveal(el)
  const { top, bottom } = roomIn(area)
  reveal(el, el!.offsetHeight > bottom - top ? 'end' : 'center')
}

/** Brings LOG, the end of a set, out from under the bar. In plain sight it stays where it is. */
export function revealLog(el: HTMLElement | null | undefined) {
  const area = el?.closest('main')
  if (area && el!.getBoundingClientRect().bottom > roomIn(area).bottom) reveal(el, 'end')
}

/** The set a block is on, by the block's `data-section`. A finished one has none. */
export const activeSetIn = (section: string) =>
  document.querySelector<HTMLElement>(`[data-section="${section}"] [data-active-set]`)

/**
 * Once the bar of a rest that just started has grown over the bottom of the page.
 * `--bar-h`, which the room goes by, follows it a frame after it is laid out.
 */
export const afterRestBar = (run: () => void) => requestAnimationFrame(() => requestAnimationFrame(run))
