import { Button as SdkButton } from '@ui-sdk/solid/button'
import { merge, omit, type ComponentProps } from 'solid-js'

type Props = ComponentProps<typeof SdkButton>
type ClickArgs = Parameters<Extract<NonNullable<Props['onClick']>, (...args: never[]) => unknown>>

/**
 * Every button in the app. A handler that returns its promise makes the button
 * pending until it settles, so a second press can't run the same work twice.
 *
 * UI SDK keeps what a handler throws in the button's state and nothing else
 * hears of it. Both kinds of failure are raised again here, so the trace log and
 * the harness fault policy still see them.
 */
export default function Button(props: Props) {
  const onClick = (...args: ClickArgs) => {
    const handler = props.onClick
    if (!handler) return
    try {
      const result: unknown = typeof handler === 'function' ? handler(...args) : handler[0](handler[1], ...args)
      if (result instanceof Promise) void result.then(() => {})
      return result
    } catch (err) {
      reportError(err)
    }
  }
  return <SdkButton {...merge({ pendingAnnouncement: '' }, omit(props, 'onClick'))} onClick={onClick} />
}
