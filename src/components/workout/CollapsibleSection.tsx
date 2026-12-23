import { createEffect, createSignal, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import SectionLabel from '../layout/SectionLabel'
import FoldGlyph from '../ui/FoldGlyph'
import Button from '../ui/Button'

let seq = 0

interface Props {
  label: string
  /**
   * Non-clickable trailing info (sets × reps, weight mode). Rendered after the
   * label but NOT underlined — the underline marks the name only, matching the
   * accessory idiom (name underlined, meta muted).
   */
  labelMeta?: string
  /**
   * True when every set in this section is behind the linear cursor. This is
   * the whole safety condition: a section is only ever collapsible once the
   * active row has left it, so collapsing can never unmount the element the
   * page's scroll-to-active-set effect is holding.
   */
  complete: boolean
  /** Shown in place of the content when collapsed, e.g. "3 sets". */
  summary?: string
  /**
   * Scroll target id for the session bar (`data-section`). Set it on any block
   * the bar reports progress for, so tapping that segment lands here.
   */
  anchor?: string
  class?: string
  children: JSX.Element
  onLabelClick?: () => void
}

// A finished section on the workout page is a long stretch of rows the user has
// no further business with — on a lift with two cross blocks and a full
// assistance slate that adds up to a lot of scrolling past done work to reach
// the set they're actually on.
//
// So a section folds itself away once it's finished, and only then. While a
// section still holds the cursor it renders exactly as it did before: a plain
// label and its rows, with no toggle to fumble mid-set. Undoing back into a
// finished section un-completes it, which re-opens it automatically.
export default function CollapsibleSection(props: Props) {
  const id = `section-${++seq}`
  const [userExpanded, setUserExpanded] = createSignal(false)

  // Re-fold on each fresh completion: a user who opened a finished section to
  // check something, then logged another set into it, shouldn't find it still
  // open the second time it finishes.
  createEffect(() => props.complete, done => { if (done) setUserExpanded(false) }, { defer: true })

  const expanded = () => !props.complete || userExpanded()

  // Unbreakable, so a long movement name wraps the header BEFORE the meta:
  // "SAFETY BAR SQUAT 5 × 10 75%" over "TM" read as two broken halves.
  const meta = () => (
    <Show when={props.labelMeta}>
      <span class="text-muted">{'  '}<span class="whitespace-nowrap">{props.labelMeta}</span></span>
    </Show>
  )

  // The history tap target (onLabelClick) must survive the fold: previously it
  // existed only in the un-complete branch, so finishing a cross block silently
  // removed its history entry point. Label and fold toggle are separate buttons.
  // Name bright (text-text), meta muted — the AccessoryLog header idiom, so
  // every labeled block on the page reads the same.
  const labelButton = (extraClass?: string) => (
    <Show
      when={props.onLabelClick}
      fallback={
        <SectionLabel class={extraClass}>
          <span class="text-text">{props.label}</span>
          {meta()}
        </SectionLabel>
      }
    >
      <Button
        onClick={props.onLabelClick}
        class={`text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${extraClass ?? ''}`}
      >
        <SectionLabel>
          <span class="text-text underline underline-offset-2 decoration-faint hover:decoration-accent">{props.label}</span>
          {meta()}
        </SectionLabel>
      </Button>
    </Show>
  )

  return (
    <div class={props.class} data-section={props.anchor}>
      <Show
        when={props.complete}
        fallback={labelButton('mb-2')}
      >
        {/* With a history handler the row splits: label → history, triangle →
            fold. Without one the whole row stays the fold toggle, keeping the
            big tap target warmup/main always had. */}
        <Show
          when={props.onLabelClick}
          fallback={
            <Button
              onClick={() => setUserExpanded(v => !v)}
              aria-expanded={`${expanded()}`}
              aria-controls={id}
              class="w-full flex items-baseline gap-2 mb-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <SectionLabel>
                <span class="text-text">{props.label}</span>
                {meta()}
              </SectionLabel>
              <FoldSummary expanded={expanded()} summary={props.summary} summaryClass="text-faint text-xs tracking-widest" glyphClass="text-faint text-xs ml-auto" />
            </Button>
          }
        >
          <div class="w-full flex items-baseline gap-2 mb-2">
            {labelButton()}
            <Button
              onClick={() => setUserExpanded(v => !v)}
              aria-expanded={`${expanded()}`}
              aria-controls={id}
              aria-label={`${expanded() ? 'Collapse' : 'Expand'} ${props.label}`}
              class="shrink-0 flex items-baseline gap-2 ml-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <FoldSummary expanded={expanded()} summary={props.summary} summaryClass="text-faint text-xs tracking-widest" glyphClass="text-faint text-xs" />
            </Button>
          </div>
        </Show>
      </Show>
      <div id={id} hidden={!expanded()}>
        {props.children}
      </div>
    </div>
  )
}

// Summary chip + fold triangle, shared by both complete-branch layouts above.
// The triangle itself lives in `ui/FoldGlyph` — every collapsible in the app
// draws from the same one; the "N done" summary is this page's own.
function FoldSummary(props: { expanded: boolean; summary?: string; summaryClass: string; glyphClass: string }) {
  return (
    <>
      <Show when={!props.expanded && props.summary}>
        <span class={`whitespace-nowrap ${props.summaryClass}`}>{props.summary} done</span>
      </Show>
      <FoldGlyph expanded={props.expanded} class={props.glyphClass} />
    </>
  )
}
