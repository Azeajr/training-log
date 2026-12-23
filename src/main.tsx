import { render } from '@solidjs/web'
import './index.css'
import App from './App'
import { dbReady } from './db/index'
import { seedDatabase } from './db/seed'
import { loadSettings, applyTheme } from './store/settings-store'
import { settings } from './store/settings-store'
import { setupWorkoutPersistence } from './store/workout-store'
import { setupPtRunPersistence } from './store/pt-store'
import { prepareApp } from './startup'
import { StartupError, StorageUnavailable } from './components/StartupScreen'
import { installLayoutTrace } from './lib/layout-trace'
import { appUpdate } from './store/update-store'
import { watchInstall } from './lib/install'

const stopLayoutTrace = installLayoutTrace()
if (import.meta.hot) import.meta.hot.dispose(stopLayoutTrace)

watchInstall()

// Only a browser with an agent of its own (WebMCP) downloads the bridge to it.
if ('modelContext' in document) void import('./agent').then(agent => agent.connectAgent(), () => {})

const root = document.getElementById('root')!
const mount = (ui: () => unknown) => {
  root.replaceChildren()
  render(ui as never, root)
}

const startApp = () => {
  applyTheme(settings.theme)
  mount(() => {
    setupWorkoutPersistence()
    setupPtRunPersistence()
    return <App />
  })
}

void prepareApp({ dbReady, seed: seedDatabase, loadSettings }).then((result) => {
  if (result.status === 'failed') {
    // Without this the page keeps showing index.html's LOADING forever (F04).
    mount(() => <StartupError error={result.error} onRetry={() => location.reload()} />)
    return
  }
  if (!result.persistent) {
    // In-memory fallback: starting straight into the app would look identical
    // to a healthy launch right up until the data vanished (F02).
    applyTheme(settings.theme)
    mount(() => (
      <StorageUnavailable onRetry={() => location.reload()} onContinue={startApp} />
    ))
    return
  }
  startApp()
})

// Production only: the dev server serves no service worker. After `load`, as
// the generated registerSW.js this replaces did, so the SW's precache download
// does not compete with the app's own boot.
if (import.meta.env.PROD) window.addEventListener('load', () => void appUpdate.start())

// Read-only state accessor for the agent harness (harness.config.mjs). The
// dynamic import sits behind the DEV constant, so production builds drop it
// entirely — and the production smoke fails if `__harness` ever ships.
if (import.meta.env.DEV) void import('./dev/harness').then((harness) => harness.installHarnessAccessor())
