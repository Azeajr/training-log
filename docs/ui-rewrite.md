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

- **`panel`**: corner brackets and a 5% tint of the accent, for Today's top set and for a set you can log
  now. At 5% `muted` and `warn` text keep 4.5:1 in every theme. `faint` does not, so a panel swaps it for
  `muted`. `settings-store.test.ts` reads the 5% from the CSS and checks it.
- **`action`**: a filled button, for the one thing a screen is for. In the workout only the current
  main-lift set has it. Cross-lift and assistance blocks log with an outline, because they can be done
  in any order.
- **`lit`**: a glow on headline digits.
- **`cells`**: cuts a meter into countable cells.

Both glows, `lit` and the one around `action`, are for dark themes: on a light one they are a smudge.
`applyTheme` sets their strength in `--glow`. `light-dark()` would be shorter and shows in development,
but the production build rewrites it into variables that only a `color-scheme` in the CSS would set, and
this app sets that from the theme.

`surface-high` is for `text`, `text-dim`, `muted` and `accent` only. `faint`, `warn`, `danger` and `info`
each fall under 4.5:1 on it in some themes, so an opened row or a chart's tooltip stands on `surface`.

Plates are a line of text, `each side: 45 · 10`, and not a picture. A drawing of the loaded bar was
tried and dropped: the app knows how plates go on, not what they go on, so it drew a barbell for
dumbbells and nothing for a lift without plates.

## Screens

- **Today.** The top set and START WORKOUT come first and fit a phone's first screen. The rest of the
  plan and the assistance picks follow. Each lift shows its status under its name, and the week heading
  counts the lifts settled.
- **Workout.** LOG stays on screen during a rest. The rest starts only after the set is saved, so the
  page brings the lift's next set back into view once the timer has taken its space: centered, or with
  its end showing when a band picker makes it too tall. So does the block the lift hands over to. A
  cross-lift and an exercise keep their place, and move only if the timer would cover LOG. What a bell
  says replaces the timer's label, so the bar is no taller at the moment the next set is due. The
  session meter has one cell per planned set. A set that was added has REMOVE until it is logged, at the
  top right, away from LOG. It asks nothing first: nothing is recorded yet, and the button that added
  the set comes back. Under 375px the JOKER tag makes room for it, so the steppers stay put while a
  weight is dialled. An undo takes the rest of that set with it, and the timer goes back to the rest
  before: LOG is easily tapped by accident in the middle of one. A supplemental scheme chosen in
  Settings halfway is for the sets still to do.
- **History.** Rows have two lines in two columns, so dates and loads align down the list. The chart's
  viewBox is close to a phone's width, which keeps axis labels near 10px (they were about 6). In the
  edit screen, an added exercise has the three sets of the plan. + ADD SET has no REMOVE beside it: a
  set that is left empty is not saved. The lift and each cross-lift have + ADD SET too, under the
  warmups and the main sets only while one is missing. Such a set starts at the load of the one before
  it and asks for its reps. Sets that failed to save during the workout are listed at the top, in the
  red box they have in History, and ADD puts one back with its numbers. SAVE settles it, and the red
  mark in History goes.
- **Records.** Training max history has a bar per change above the numbers. The shortest bar is a fifth
  of the height, so read the numbers for size.

## Motion, contrast and large text

Motion is opt-in through `prefers-reduced-motion: no-preference`: a new current set arrives, the chart
draws once, meters fill. In forced colors the main action has a double border, and the chart switches
to system colors. Steppers and the rest controls wrap at large text sizes, and the bottom bar always
leaves room for LOG: past that it scrolls. LOG stays in view through a rest up to 200% text.

Google's Modern Web Guidance informed the color mixing, motion and forced-color rules. Controls are
still UI SDK components behind `components/ui`. No dependencies were added. The build grew by about
3 kB gzipped.

## Checking a change

Run `pnpm check:ci` and `pnpm test:e2e`. `narrow.spec.ts` holds the layout promises above: START WORKOUT
on the first screen, LOG clear of the rest timer in every kind of block, and a bar that a bell does not
grow. `bands.spec.ts` checks LOG for a lift with bands, and `app.spec.ts` the glow, which only a
production build can lose. Look at a dark theme, OLED Light, 320px and enlarged text, and take pictures
from a production build.
