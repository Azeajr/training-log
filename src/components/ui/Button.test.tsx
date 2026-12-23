import { settle } from '@ui-sdk/core/testing'
import { fireEvent, render, screen } from '@solidjs/testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Button from './Button'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>(r => { resolve = r })
  return { promise, resolve }
}

describe('Button', () => {
  const unhandled = vi.fn()
  // Vitest's own listeners would fail the run for the rejection under test.
  const own = process.listeners('unhandledRejection')
  afterEach(() => {
    process.removeAllListeners('unhandledRejection')
    own.forEach(l => process.on('unhandledRejection', l))
  })

  it('ignores presses while the promise its handler returned is running', async () => {
    const work = deferred()
    const onClick = vi.fn(() => work.promise)
    render(() => <Button onClick={onClick}>SAVE</Button>)
    const button = screen.getByRole('button', { name: 'SAVE' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(button).toHaveAttribute('aria-busy', 'true')

    work.resolve()
    await settle()
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('leaves a rejected handler unhandled, so the trace and the fault policy see it', async () => {
    process.removeAllListeners('unhandledRejection')
    process.on('unhandledRejection', unhandled)
    const boom = new Error('boom')
    render(() => <Button onClick={() => Promise.reject(boom)}>GO</Button>)
    fireEvent.click(screen.getByRole('button'))
    await new Promise(r => setTimeout(r, 10))
    expect(unhandled).toHaveBeenCalledWith(boom, expect.anything())
  })

  it('reports what a handler throws', () => {
    const report = vi.fn()
    vi.stubGlobal('reportError', report)
    const boom = new Error('boom')
    render(() => <Button onClick={() => { throw boom }}>GO</Button>)
    fireEvent.click(screen.getByRole('button'))
    expect(report).toHaveBeenCalledWith(boom)
    vi.unstubAllGlobals()
  })
})
