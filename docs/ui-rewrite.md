# The look, and why each screen is laid out as it is

Training Log looks like an instrument: monospace, square corners, one-pixel outlines,
`--- LABEL ---` rules and a theme the user picks. The December 2026 pass kept all of that. What it
added is emphasis. Every control used to have the same outline, so nothing on a screen said where to
look first.

Before and after pictures, with made-up training data, are in [images/ui-rewrite](images/ui-rewrite).
The repository is public, so never add a screenshot of a real log.

## Shared pieces

Four utilities in [index.css](../src/index.css) are mixed from the theme's own tokens, so a new theme
needs nothing extra.

- **`panel`**: corner brackets and a 5% tint of the accent, for the set that matters now. At 5% `muted`
  and `warn` text keep 4.5:1 in every theme. `faint` does not, so a panel swaps it for `muted`.
  `settings-store.test.ts` checks this.
- **`action`**: a filled button, for the one thing a screen is for. In the workout only the current
  main-lift set has it. Cross-lift and assistance blocks log with an outline, because they can be done
  in any order.
- **`lit`**: a glow on headline digits, on dark themes only.
- **`cells`**: cuts a meter into countable cells.

[LoadedBar](../src/components/forms/LoadedBar.tsx) draws the plates for a set at relative size. It uses
the same plate calculation as the line of text under it, and that text is what a screen reader gets.

## Screens

- **Today.** The top set and START WORKOUT come first and fit a phone's first screen. The rest of the
  plan and the assistance picks follow. Each lift shows its status under its name, and the week heading
  counts the lifts settled.
- **Workout.** The bar stands beside the weight, not under it: the height it saves keeps LOG on screen
  during a rest. The rest starts only after the set is saved, so the page centers the next set again
  once the timer has taken its space. The session meter has one cell per planned set.
- **History.** Rows have two lines in two columns, so dates and loads align down the list. The chart's
  viewBox is close to a phone's width, which keeps axis labels near 10px (they were about 6).
- **Records.** Training max history has a bar per change above the numbers. The shortest bar is a fifth
  of the height, so read the numbers for size.

## Motion, contrast and large text

Motion is opt-in through `prefers-reduced-motion: no-preference`: a new current set arrives, the chart
draws once, meters fill. In forced colors the main action has a double border, and drawings switch to
system colors. Steppers and the rest controls wrap at large text sizes.

Google's Modern Web Guidance informed the color mixing, motion and forced-color rules. Controls are
still UI SDK components behind `components/ui`. No dependencies were added. The build grew by about
4 kB gzipped.

## Checking a change

Run `pnpm check:ci` and `pnpm test:e2e`. `narrow.spec.ts` holds the two layout promises above: START
WORKOUT on the first screen, and LOG clear of the rest timer. Look at a dark theme, OLED Light, 320px
and enlarged text.
