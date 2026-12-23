import { createToaster } from '@ui-sdk/solid/toast'

export const toaster = createToaster()

// One message at a time: they share an id, so a new one takes the old one's
// place and starts its timer again.
const TOAST_ID = 'message'

export function showToast(msg: string, ms = 2500) {
  toaster(msg, { id: TOAST_ID, duration: ms })
}

/** The message on screen, or null. */
export const toast = () => {
  const title = toaster.toasts()[0]?.title
  return typeof title === 'string' ? title : null
}
