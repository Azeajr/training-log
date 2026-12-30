import { createStore, flush } from 'solid-js'
import { db } from '../db/index'
import type { BandInventoryItem, PlateConfig, SupplementalTemplate, DeloadSupplemental, HighRepDiscount } from '../types/domain'
import { DEFAULT_BANDS } from '../lib/band-loading'

export const THEMES = {
  oled: {
    label: 'OLED',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#000000',
      '--color-surface':      '#080808',
      '--color-surface-high': '#141414',
      '--color-border-dim':   '#303030',
      '--color-border':       '#5d5d5d',
      '--color-text':         '#e5e5e5',
      '--color-text-dim':     '#cccccc',
      '--color-muted':        '#a3a3a3',
      '--color-faint':        '#787878',
      '--color-on-accent':    '#000000',
      '--color-accent':       '#4ade80',
      '--color-warn':         '#fbbf24',
      '--color-danger':       '#fb7185',
      '--color-info':         '#60a5fa',
    },
  },
  'oled-light': {
    label: 'OLED Light',
    colorScheme: 'light' as const,
    vars: {
      '--color-bg':           '#ffffff',
      '--color-surface':      '#ffffff',
      '--color-surface-high': '#f0f0f0',
      '--color-border-dim':   '#e0e0e0',
      '--color-border':       '#949494',
      '--color-text':         '#0a0a0a',
      '--color-text-dim':     '#333333',
      '--color-muted':        '#5c5c5c',
      '--color-faint':        '#767676',
      '--color-on-accent':    '#ffffff',
      '--color-accent':       '#08752f',
      '--color-warn':         '#9a4b00',
      '--color-danger':       '#c5162e',
      '--color-info':         '#1456c0',
    },
  },
  rosepine: {
    label: 'Rosé Pine',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#191724',
      '--color-surface':      '#1f1d2e',
      '--color-surface-high': '#26233a',
      '--color-border-dim':   '#26233a',
      '--color-border':       '#6a6878',
      '--color-text':         '#e0def4',
      '--color-text-dim':     '#908caa',
      '--color-muted':        '#8d8aa0',
      '--color-faint':        '#868495',
      '--color-on-accent':    '#191724',
      '--color-accent':       '#9ccfd8',
      '--color-warn':         '#f6c177',
      '--color-danger':       '#eb6f92',
      '--color-info':         '#c4a7e7',
    },
  },
  frappe: {
    label: 'Frappé',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#303446',
      '--color-surface':      '#292c3c',
      '--color-surface-high': '#414559',
      '--color-border-dim':   '#414559',
      '--color-border':       '#787d8e',
      '--color-text':         '#c6d0f5',
      '--color-text-dim':     '#b5bfe2',
      '--color-muted':        '#aab2d1',
      '--color-faint':        '#979cb0',
      '--color-on-accent':    '#303446',
      '--color-accent':       '#cda4e8',
      '--color-warn':         '#e5c890',
      '--color-danger':       '#e78284',
      '--color-info':         '#8caaee',
    },
  },
  macchiato: {
    label: 'Macchiato',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#24273a',
      '--color-surface':      '#1e2030',
      '--color-surface-high': '#363a4f',
      '--color-border-dim':   '#363a4f',
      '--color-border':       '#6d7183',
      '--color-text':         '#cad3f5',
      '--color-text-dim':     '#b8c0e0',
      '--color-muted':        '#a5adcb',
      '--color-faint':        '#8a8ea3',
      '--color-on-accent':    '#24273a',
      '--color-accent':       '#c6a0f6',
      '--color-warn':         '#eed49f',
      '--color-danger':       '#ed8796',
      '--color-info':         '#8aadf4',
    },
  },
  mocha: {
    label: 'Mocha',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#1e1e2e',
      '--color-surface':      '#181825',
      '--color-surface-high': '#313244',
      '--color-border-dim':   '#313244',
      '--color-border':       '#676979',
      '--color-text':         '#cdd6f4',
      '--color-text-dim':     '#bac2de',
      '--color-muted':        '#a6adc8',
      '--color-faint':        '#81869d',
      '--color-on-accent':    '#1e1e2e',
      '--color-accent':       '#cba6f7',
      '--color-warn':         '#f9e2af',
      '--color-danger':       '#f38ba8',
      '--color-info':         '#89b4fa',
    },
  },
  latte: {
    label: 'Latte',
    colorScheme: 'light' as const,
    vars: {
      '--color-bg':           '#eff1f5',
      '--color-surface':      '#e6e9ef',
      '--color-surface-high': '#ccd0da',
      '--color-border-dim':   '#ccd0da',
      '--color-border':       '#83858e',
      '--color-text':         '#4c4f69',
      '--color-text-dim':     '#56586f',
      '--color-muted':        '#56586a',
      '--color-faint':        '#666876',
      '--color-on-accent':    '#eff1f5',
      '--color-accent':       '#7330ca',
      '--color-warn':         '#925d13',
      '--color-danger':       '#d00f38',
      '--color-info':         '#1c5fe5',
    },
  },
  'solarized-dark': {
    label: 'Solarized',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#002b36',
      '--color-surface':      '#073642',
      '--color-surface-high': '#0b4653',
      '--color-border-dim':   '#174a55',
      '--color-border':       '#6a7d83',
      '--color-text':         '#eee8d5',
      '--color-text-dim':     '#a0adad',
      '--color-muted':        '#a0adae',
      '--color-faint':        '#8a9ba1',
      '--color-on-accent':    '#002b36',
      '--color-accent':       '#60b9b2',
      '--color-warn':         '#bb9316',
      '--color-danger':       '#e87674',
      '--color-info':         '#4b9fda',
    },
  },
  gruvbox: {
    label: 'Gruvbox',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#282828',
      '--color-surface':      '#1d2021',
      '--color-surface-high': '#3c3836',
      '--color-border-dim':   '#504945',
      '--color-border':       '#787069',
      '--color-text':         '#ebdbb2',
      '--color-text-dim':     '#d5c4a1',
      '--color-muted':        '#aea08c',
      '--color-faint':        '#978d84',
      '--color-on-accent':    '#282828',
      '--color-accent':       '#b8bb26',
      '--color-warn':         '#fabd2f',
      '--color-danger':       '#fb533f',
      '--color-info':         '#83a598',
    },
  },
  nord: {
    label: 'Nord',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#2e3440',
      '--color-surface':      '#272c36',
      '--color-surface-high': '#3b4252',
      '--color-border-dim':   '#434c5e',
      '--color-border':       '#757d8c',
      '--color-text':         '#eceff4',
      '--color-text-dim':     '#e5e9f0',
      '--color-muted':        '#b7c0d0',
      '--color-faint':        '#919cb1',
      '--color-on-accent':    '#2e3440',
      '--color-accent':       '#88c0d0',
      '--color-warn':         '#ebcb8b',
      '--color-danger':       '#cf888f',
      '--color-info':         '#81a1c1',
    },
  },
  dracula: {
    label: 'Dracula',
    colorScheme: 'dark' as const,
    vars: {
      '--color-bg':           '#282a36',
      '--color-surface':      '#21222c',
      '--color-surface-high': '#343746',
      '--color-border-dim':   '#44475a',
      '--color-border':       '#6272a4',
      '--color-text':         '#f8f8f2',
      '--color-text-dim':     '#e2e2dc',
      '--color-muted':        '#b8b8b2',
      '--color-faint':        '#8d90a1',
      '--color-on-accent':    '#282a36',
      '--color-accent':       '#bd93f9',
      '--color-warn':         '#f1fa8c',
      '--color-danger':       '#ff5555',
      '--color-info':         '#8be9fd',
    },
  },
}

export type ThemeKey = keyof typeof THEMES

const DEFAULT_THEME: ThemeKey = 'oled'
export const DEFAULT_BAR_WEIGHT = 45
export const DEFAULT_PLATES: PlateConfig[] = [
  { weight: 45,  count: 4 },
  { weight: 35,  count: 2 },
  { weight: 25,  count: 4 },
  { weight: 15,  count: 2 },
  { weight: 10,  count: 4 },
  { weight: 5,   count: 4 },
  { weight: 2.5, count: 4 },
]

export const SETTINGS_DEFAULTS = {
  restTimer1: 90,
  restTimer2: 180,
  restTimerFail: 300,
  theme: DEFAULT_THEME,
  barWeight: DEFAULT_BAR_WEIGHT,
  plates: DEFAULT_PLATES,
  bands: DEFAULT_BANDS,
  supplementalTemplate: 'fsl+bbb' as SupplementalTemplate,
  deloadSupplemental: 'normal' as DeloadSupplemental,
  hasDeloadWeek: true,
  highRepDiscount: 'off' as HighRepDiscount,
  restTimerNotifications: false,
  crossLiftSupplemental: true,
}

function resolveThemeKey(key: string | null | undefined): ThemeKey {
  if (key === 'dark') return 'oled'
  if (key === 'light') return 'oled-light'
  return key && key in THEMES ? key as ThemeKey : DEFAULT_THEME
}

export function applyTheme(key: string) {
  const theme = THEMES[resolveThemeKey(key)]
  for (const [prop, value] of Object.entries(theme.vars)) {
    document.documentElement.style.setProperty(prop, value)
  }
  document.documentElement.style.colorScheme = theme.colorScheme
  // Light on a dark ground, a smudge on a light one. Not `light-dark()` in the CSS: the build
  // rewrites that into variables which only a `color-scheme` written in the CSS would set.
  document.documentElement.style.setProperty('--glow', theme.colorScheme === 'dark' ? '45%' : '0%')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.vars['--color-bg'])
}

interface SettingsState {
  restTimer1: number
  restTimer2: number
  restTimerFail: number
  theme: string
  barWeight: number
  plates: PlateConfig[]
  bands: BandInventoryItem[]
  supplementalTemplate: SupplementalTemplate
  deloadSupplemental: DeloadSupplemental
  hasDeloadWeek: boolean
  highRepDiscount: HighRepDiscount
  restTimerNotifications: boolean
  crossLiftSupplemental: boolean
}

const [settings, setSettings] = createStore<SettingsState>({ ...SETTINGS_DEFAULTS })
export { settings }

/**
 * Change settings in memory only; `updateSettings` is the one that saves them.
 * Settled before returning, so the caller can act on the new values at once.
 */
export function patchSettings(updates: Partial<SettingsState>): void {
  setSettings(current => { Object.assign(current, updates) })
  flush()
}

export async function loadSettings() {
  const row = await db.settings.toCollection().first()
  if (!row) {
    // Follow the database down. This used to `return`, so an import carrying no
    // settings table left the PREVIOUS install's values live in memory — bar
    // weight, plates, cycle shape, supplemental template — over a database that
    // had none of them, until something happened to reload the page (F11).
    patchSettings({ ...SETTINGS_DEFAULTS })
    applyTheme(SETTINGS_DEFAULTS.theme)
    return
  }
  patchSettings({
    restTimer1: row.restTimer1,
    restTimer2: row.restTimer2,
    restTimerFail: row.restTimerFail,
    theme: resolveThemeKey(row.theme),
    barWeight: row.barWeight ?? DEFAULT_BAR_WEIGHT,
    plates: row.plates ?? DEFAULT_PLATES,
    bands: row.bands ?? DEFAULT_BANDS,
    supplementalTemplate: row.supplementalTemplate ?? 'fsl+bbb',
    deloadSupplemental: row.deloadSupplemental ?? 'normal',
    hasDeloadWeek: row.hasDeloadWeek ?? true,
    highRepDiscount: row.highRepDiscount ?? 'off',
    restTimerNotifications: row.restTimerNotifications ?? false,
    crossLiftSupplemental: row.crossLiftSupplemental ?? true,
  })
  // Applied here, not only in updateSettings and at boot: a restored theme was
  // written into the store and left unpainted, so the screen kept the old
  // palette while the store already reported the new one (F11).
  applyTheme(resolveThemeKey(row.theme))
}

export async function updateSettings(
  updates: Partial<SettingsState>
) {
  const row = await db.settings.toCollection().first()
  if (row?.id) {
    await db.settings.update(row.id, updates)
  } else {
    await db.settings.add({ ...SETTINGS_DEFAULTS, ...updates })
  }
  if (updates.theme) applyTheme(updates.theme)
  patchSettings(updates)
}
