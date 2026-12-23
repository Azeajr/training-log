// The look of the app's controls, shared by the components that draw them.
/** A bordered chip. Selected is a doubled border as well as a color. */
export const CHIP = 'border px-2 py-1 min-h-8 pointer-coarse:min-h-11 min-w-8 pointer-coarse:min-w-11 text-xs font-mono tracking-widest transition-colors '
  + 'border-border text-muted not-data-disabled:hover:border-accent not-data-disabled:hover:text-accent active:bg-surface-high '
  + 'data-disabled:opacity-40'

export const CHIP_CHECKED = 'data-checked:border-accent data-checked:text-accent data-checked:inset-ring data-checked:inset-ring-accent'
export const CHIP_PRESSED = 'data-pressed:border-accent data-pressed:text-accent data-pressed:inset-ring data-pressed:inset-ring-accent'

// 16px on touch: iOS zooms the page into any smaller field it focuses.
export const FIELD = 'w-full bg-surface border border-border text-text px-2 py-2 min-h-11 text-sm pointer-coarse:text-base '
  + 'placeholder:text-faint focus:border-accent focus:outline-2 focus:-outline-offset-2 focus:outline-accent '
  + 'data-invalid:border-danger disabled:opacity-40'
