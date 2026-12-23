import { createSignal } from 'solid-js'

// Chromium's install prompt. Not in the DOM types, and never fired by Safari,
// where the button this feeds simply does not appear.
interface InstallPromptEvent extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const [offer, setOffer] = createSignal<InstallPromptEvent | null>(null)

/** The browser would install the app if asked. */
export const canInstall = () => offer() !== null

/** Listens from boot: the browser offers once, before any screen is up. */
export function watchInstall(win: Pick<Window, 'addEventListener'> = window) {
  win.addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    setOffer(event as InstallPromptEvent)
  })
  win.addEventListener('appinstalled', () => { setOffer(null) })
}

/** Resolves true once the user accepts. An offer can be used only once. */
export async function install(): Promise<boolean> {
  const event = offer()
  if (!event) return false
  setOffer(null)
  return (await event.prompt()).outcome === 'accepted'
}
