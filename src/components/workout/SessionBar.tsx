import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/solid/meter'
import { For, Show } from 'solid-js'
import { reveal } from '../../lib/scroll'
import Button from '../ui/Button'

export interface SessionSegment {
  /** Matches the `data-section` attribute on the block this scrolls to. */
  id: string
  label: string
  done: number
  /** 0 = optional and unfilled (an assistance slot nobody picked). */
  total: number
}

interface Props {
  segments: SessionSegment[]
  onComplete: () => void
  disabled?: boolean
}

export const isOutstanding = (s: SessionSegment) => s.total > 0 && s.done < s.total

export function scrollToSection(id: string) {
  const section = document.querySelector<HTMLElement>(`[data-section="${id}"]`)
  if (!section) return
  reveal(section)
  // The next Tab continues from the block, not from the bar that jumped to it.
  section.tabIndex = -1
  section.focus({ preventScroll: true })
}

// The session's state, always on screen. Finishing used to be a button at the
// bottom of a long document, reached by scrolling back past every set already
// logged — and nothing anywhere said which blocks were still owed. This strip
// answers both: what's left, and (when nothing is) the one action that ends the
// session.
//
// It used to yield the whole strip to the rest timer, which took FINISH and
// section navigation with it — so getting back to either meant working out that
// "SKIP REST" was the way. They stack in `BottomBar` now, and this component
// neither knows nor cares whether a rest is running.
export default function SessionBar(props: Props) {
  const outstanding = () => props.segments.filter(isOutstanding)
  const allDone = () => props.segments.some(s => s.total > 0) && outstanding().length === 0

  const planned = () => props.segments.reduce((sum, s) => sum + s.total, 0)
  // Extra sets on one block don't stand in for ones still owed on another.
  const logged = () => props.segments.reduce((sum, s) => sum + Math.min(s.done, s.total), 0)

  return (
    <div class="pt-2 pb-2">
      <Meter
        class="mb-2"
        aria-label="Session progress"
        value={logged()}
        max={Math.max(1, planned())}
        getValueLabel={() => `${logged()} of ${planned()} sets logged`}
      >
        {/* A cell per set, so what is left can be counted at a glance. */}
        <MeterTrack class="cells block h-1.5 bg-border-dim" style={{ '--cells': Math.max(1, planned()) }}>
          <MeterIndicator class="block h-full bg-accent" />
        </MeterTrack>
      </Meter>
      <Show
        when={allDone()}
        fallback={
          <div class="flex items-center gap-3">
            {/* Faded at the right edge. On a phone the strip is always wider
                than the screen, and a segment cut off mid-count ("FSL+BBB 0/")
                read as broken rather than as more to scroll to — worse with
                cross-lift and assistance names, which live past that edge.
                The spacer keeps the last segment clear of the fade once the
                strip is scrolled to its end. */}
            <ul class="flex gap-3 overflow-x-auto py-1 flex-1 -mx-1 px-1 [mask-image:linear-gradient(to_right,#000_calc(100%_-_1.5rem),transparent)]">
              <For each={props.segments}>
                {s => (
                  <li class="shrink-0"><Button
                    onClick={() => scrollToSection(s.id)}
                    class={`min-h-8 pointer-coarse:min-h-11 font-mono text-xs tracking-widest whitespace-nowrap ${
                      s.total === 0
                        ? 'text-faint'
                        : s.done >= s.total
                          ? 'text-accent'
                          : 'text-text-dim hover:text-accent'
                    }`}
                  >
                    {s.label}{' '}
                    <span class="text-faint">
                      {s.total === 0 ? '—' : `${s.done}/${s.total}`}
                    </span>
                  </Button></li>
                )}
              </For>
              <li aria-hidden="true" class="shrink-0 w-3" />
            </ul>
            <Button
              onClick={props.onComplete}
              disabled={props.disabled}
              class="shrink-0 border border-border text-muted px-3 py-2 font-mono text-xs tracking-widest hover:border-accent hover:text-accent disabled:opacity-40"
            >
              FINISH
            </Button>
          </div>
        }
      >
        <div class="flex items-center justify-between gap-4 py-1">
          <span class="text-accent font-mono text-xs tracking-widest">ALL WORK LOGGED</span>
          <Button
            onClick={props.onComplete}
            disabled={props.disabled}
            class="action px-5 py-3 font-mono text-xs tracking-widest"
          >
            COMPLETE SESSION
          </Button>
        </div>
      </Show>
    </div>
  )
}
