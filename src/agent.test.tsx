import { cleanup, render, screen } from '@solidjs/testing-library'
import { createAgent } from '@ui-sdk/solid/agent'
import type { Component } from 'solid-js'
import { createRouter } from '@solidjs/router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allowStep } from './agent'
import ConfirmationDialog from './components/modals/ConfirmationDialog'
import { db } from './db/index'
import { ConfirmationContext, createConfirmation } from './hooks/use-confirmation'
import History from './screens/History'
import PT from './screens/PT'
import PtRoutineEdit from './screens/PtRoutineEdit'
import Settings from './screens/Settings'
import Setup from './screens/Setup'
import Today from './screens/Today'

const show = (screenOf: Component) => {
  const Router = createRouter({ routes: [{ path: '*', component: screenOf }] })
  return render(() => (
    <ConfirmationContext value={createConfirmation()}>
      <Router />
      <ConfirmationDialog />
    </ConfirmationContext>
  ))
}

const onPage = (agent: ReturnType<typeof createAgent>) =>
  agent.snapshot().filter(entry => !entry.offPage && !['more', 'closed'].includes(entry.component))

beforeEach(async () => {
  await Promise.all([db.lifts.clear(), db.trainingMaxes.clear(), db.exercises.clear(), db.ptRoutines.clear(), db.settings.clear()])
  for (const [order, name] of ['OHP', 'Belt Squat'].entries()) {
    const liftId = await db.lifts.add({ name, order, progressionIncrement: 5, baseWeight: 45, liftType: 'upper' })
    await db.trainingMaxes.add({ liftId, weight: 150, setAt: new Date() })
  }
  await db.exercises.add({ name: 'Chin-ups', type: 'reps' })
  await db.ptRoutines.add({ name: 'Shoulder', order: 0 })
})
afterEach(async () => {
  cleanup()
  for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0))
})

describe('an agent can name every control', () => {
  it.each([
    ['Setup', Setup, 'OHP'], ['Today', Today, 'START WORKOUT'], ['Settings', Settings, 'Chin-ups'],
    ['History', History, 'OHP'], ['PT', PT, 'Shoulder'], ['the PT routine editor', PtRoutineEdit, '+ ADD EXERCISE'],
  ] as const)('%s', async (_, component, landmark) => {
    const agent = createAgent()
    show(component)
    await screen.findAllByText(landmark)

    const entries = onPage(agent)
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.filter(entry => !entry.label).map(entry => `${entry.component} ${entry.ref}`)).toEqual([])
  })
})

describe('what an agent may do', () => {
  it('changes a setting through the same callback a tap uses', async () => {
    const agent = createAgent({ allow: allowStep })
    show(Settings)
    await screen.findAllByText('Chin-ups')
    const [cross] = onPage(agent).filter(entry => entry.label === 'Cross-lift')
    const result = await agent.act({ steps: [{ ref: cross.ref, action: 'setChecked', args: [false] }] })
    expect(JSON.stringify(result)).not.toMatch(/error/i)
    await vi.waitFor(async () => expect((await db.settings.toCollection().first())?.crossLiftSupplemental).toBe(false))
  })

  it('asks before a marked step, and takes no for an answer', () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    expect(allowStep({})).toBe(true)
    expect(ask).not.toHaveBeenCalled()
    expect(allowStep({ confirm: 'Deletes the session' })).toBe(false)
    expect(allowStep({ confirm: 'Deletes the session' })).toBe(true)
    expect(ask).toHaveBeenCalledWith('Deletes the session')
    ask.mockRestore()
  })
})
