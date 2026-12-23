import { flush } from 'solid-js'
import { describe, expect, it, vi } from 'vitest'
import { canInstall, install, watchInstall } from './install'

const offerFrom = (win: EventTarget, outcome: 'accepted' | 'dismissed') => {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(async () => ({ outcome })),
  })
  win.dispatchEvent(event)
  flush()
  return event
}

describe('install', () => {
  it('has nothing to offer until the browser does', async () => {
    expect(canInstall()).toBe(false)
    expect(await install()).toBe(false)
  })

  it('keeps the offer for the button, and spends it once', async () => {
    const win = new EventTarget()
    watchInstall(win as unknown as Window)
    const event = offerFrom(win, 'accepted')
    expect(event.defaultPrevented).toBe(true)
    expect(canInstall()).toBe(true)

    expect(await install()).toBe(true)
    flush()
    expect(event.prompt).toHaveBeenCalledOnce()
    expect(canInstall()).toBe(false)
  })

  it('reports a dismissed prompt, and drops the offer once installed another way', async () => {
    const win = new EventTarget()
    watchInstall(win as unknown as Window)
    offerFrom(win, 'dismissed')
    expect(await install()).toBe(false)

    offerFrom(win, 'accepted')
    win.dispatchEvent(new Event('appinstalled'))
    flush()
    expect(canInstall()).toBe(false)
  })
})
