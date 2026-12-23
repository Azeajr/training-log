import { createSignal, For, Show } from 'solid-js'
import { db } from '../../db'
import { bandNameError, removeBand, renameBand } from '../../lib/band-loading'
import { settings, loadSettings, updateSettings } from '../../store/settings-store'
import { useConfirmation } from '../../hooks/use-confirmation'
import SectionLabel from '../layout/SectionLabel'
import Stepper from './Stepper'
import Button from '../ui/Button'
import TextField from '../ui/TextField'

/**
 * The bands you own, and how many of each — equipment, beside the plates.
 *
 * This is the one place band names are made, changed and removed. Each
 * movement's band settings only measure what these assist it by, so a rename or
 * a removal here reaches every movement at once (`renameBand`, `removeBand`).
 * Counts write straight through, the way plate counts do above; a name waits
 * for SAVE, because it is typed.
 */
export default function BandInventory(props: {
  /** Movements' profiles are rewritten by a rename or removal; reload them. */
  onChanged?: () => void
}) {
  const { confirm } = useConfirmation()
  const [renaming, setRenaming] = createSignal<{ from: string; to: string } | null>(null)
  const [adding, setAdding] = createSignal<string | null>(null)
  const [error, setError] = createSignal('')
  // A blank name is only wrong once you try to add it.
  const [tried, setTried] = createSignal(false)

  const setCount = (name: string, count: number) => void updateSettings({
    bands: settings.bands.map(b => ({ name: b.name, count: b.name === name ? count : b.count })),
  })

  const draftError = (): string | null => {
    const r = renaming()
    if (r) return bandNameError(settings.bands, r.to, r.from)
    const a = adding()
    return a == null ? null : bandNameError(settings.bands, a)
  }

  const afterChange = async () => {
    await loadSettings()
    props.onChanged?.()
  }

  const saveRename = async () => {
    const r = renaming()
    if (!r || draftError()) return
    try {
      await renameBand(db, r.from, r.to)
      setRenaming(null)
      setError('')
      await afterChange()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not rename that band.') }
  }

  const saveAdd = async () => {
    setTried(true)
    const name = adding()?.trim()
    if (name == null || draftError()) return
    await updateSettings({ bands: [...settings.bands.map(b => ({ ...b })), { name, count: 1 }] })
    setAdding(null)
  }

  const remove = async (name: string) => {
    if (!await confirm(
      `Remove ${name}? Its measured load goes from every movement's band settings, and cannot be restored. Sets already logged keep it. To put a band aside and keep its measurements, set its count to 0.`,
      { destructive: true, confirmLabel: 'REMOVE' },
    )) return
    try {
      await removeBand(db, name)
      await afterChange()
    } catch { setError('Could not remove that band.') }
  }

  return (
    <div class="mb-6">
      <SectionLabel class="mb-2">BANDS</SectionLabel>
      {/* Not keyed: a count press rebuilds `settings.bands`, and keying would
          remount the row — and the stepper being held — on every step. */}
      <For keyed={false} each={settings.bands}>{band => (
        <div class="flex items-center gap-3 py-1 border-b border-border-dim flex-wrap">
          <Show when={renaming()?.from === band().name} fallback={<>
            <span class="text-muted w-24 uppercase tracking-widest text-xs break-words">{band().name}</span>
            <Stepper value={band().count} onChange={v => setCount(band().name, v)} step={1} min={0} fieldLabel={`${band().name} count`} />
            <Button onClick={() => { setAdding(null); setRenaming({ from: band().name, to: band().name }) }}
              aria-label={`Rename ${band().name}`} class="text-muted text-xs hover:text-accent">rename</Button>
            <Button onClick={() => void remove(band().name)}
              aria-label={`Remove ${band().name}`} class="text-muted text-xs hover:text-danger">remove</Button>
          </>}>
            <TextField class="w-40" label={`new name for ${band().name}`} value={renaming()!.to} onChange={to => setRenaming(r => r && { ...r, to })} onEnter={() => void saveRename()} error={draftError() ?? error()} autofocus />
            <Button onClick={() => void saveRename()}
              class="text-accent text-xs">SAVE</Button>
            <Button onClick={() => setRenaming(null)} class="text-muted text-xs">CANCEL</Button>
          </Show>
        </div>
      )}</For>
      <Show when={adding() != null} fallback={
        <Button onClick={() => { setRenaming(null); setTried(false); setAdding('') }} class="text-accent text-xs py-2">+ ADD BAND</Button>
      }>
        <div class="flex items-center gap-3 py-1 flex-wrap">
          <TextField class="w-40" label="new band name" value={adding()!} onChange={setAdding} onEnter={() => void saveAdd()} error={adding() || tried() ? draftError() : null} autofocus />
          <Button onClick={() => void saveAdd()}
            class="text-accent text-xs">ADD</Button>
          <Button onClick={() => setAdding(null)} class="text-muted text-xs">CANCEL</Button>
        </div>
      </Show>
      <Show when={error() && !renaming()}><p role="alert" class="text-warn text-xs">{error()}</p></Show>
      <p class="text-muted text-xs mt-2">Bands stack, so a stack can use as many of a band as you own. Each movement measures what each band assists it by under its own band settings.</p>
    </div>
  )
}
