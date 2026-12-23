import { FileInput, FileInputTrigger } from '@ui-sdk/solid/file-input'
import { createSignal, Show } from 'solid-js'

interface Props {
  onFile: (file: File) => void
  children: string
  class?: string
  /** What went wrong with the last file, from the caller. */
  error?: string | null
}

/** Picks one JSON backup. Never holds it, so the same file can be picked again. */
export default function ImportButton(props: Props) {
  const [rejected, setRejected] = createSignal(false)
  const error = () => rejected() ? 'That is not a JSON file. Choose a backup made with EXPORT JSON.' : props.error
  return (
    <FileInput
      accept=".json,application/json"
      value={[]}
      announcement={() => null}
      onValueChange={files => {
        setRejected(false)
        if (files[0]) props.onFile(files[0])
      }}
      onReject={() => setRejected(true)}
    >
      <FileInputTrigger class={props.class}>{props.children}</FileInputTrigger>
      <Show when={error()}>
        <p role="alert" class="text-danger text-xs mt-1">✕ {error()}</p>
      </Show>
    </FileInput>
  )
}
