import type { Component } from 'solid-js'
import { fireEvent, render } from '@solidjs/testing-library'
import { createRouter } from '@solidjs/router'
import ConfirmationDialog from '../components/modals/ConfirmationDialog'
import { ConfirmationContext, createConfirmation } from '../hooks/use-confirmation'
import { settle } from './walk'

/**
 * The hands of a walk: they put real screens on the page and tap what is on it. A tap on something
 * that is not there is an error, not a skipped step.
 */

export const buttonsIn = (root: ParentNode | null | undefined, name: string | RegExp) =>
  [...root?.querySelectorAll<HTMLElement>('button') ?? []].filter(button => {
    const text = button.textContent!.trim()
    return typeof name === 'string' ? text === name : name.test(text)
  })

export function tap(root: ParentNode | null | undefined, name: string | RegExp): void {
  const [button] = buttonsIn(root, name)
  if (!button) throw new Error(`there is no ${name} to tap`)
  fireEvent.click(button)
}

/** For a control that is told from the others by its spoken name. */
export function tapNamed(root: ParentNode | null | undefined, name: string): void {
  const control = root?.querySelector(`[aria-label="${name}"]`)
  if (!control) throw new Error(`there is no "${name}" to tap`)
  fireEvent.click(control)
}

/** The one on top. */
export const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].at(-1)

/** Taps something in the dialog that the last tap brought up. */
export async function answer(name: string | RegExp): Promise<void> {
  await settle()
  tap(dialog(), name)
  await settle()
}

export async function waitUntil(isReady: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !isReady(); i++) await settle()
  await settle()
}

// The router goes to the top of a new screen, which jsdom has no way to do.
window.scrollTo = () => {}

let unmount = () => {}

export async function leaveScreens(): Promise<void> {
  unmount()
  unmount = () => {}
  await settle()
}

/** Opens the app at `path`, with these screens in it. The ones that were open are left first. */
export async function showScreens(path: string, screens: Record<string, Component>, isReady: () => boolean): Promise<void> {
  await leaveScreens()
  window.history.pushState({}, '', path)
  const Router = createRouter({ routes: Object.entries(screens).map(([path, component]) => ({ path, component })) })
  unmount = render(() => (
    <ConfirmationContext value={createConfirmation()}><Router /><ConfirmationDialog /></ConfirmationContext>
  )).unmount
  await waitUntil(isReady)
}
