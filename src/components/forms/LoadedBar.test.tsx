// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render } from '@solidjs/testing-library'
import LoadedBar, { layPlates } from './LoadedBar'

describe('layPlates', () => {
  it('lays plates outward in order, heavier ones taller, without overlap', () => {
    const [big, small] = layPlates([45, 10], 100)
    expect(big.at).toBe(0)
    expect(small.at).toBeGreaterThanOrEqual(big.at + big.width)
    expect(big.height).toBeGreaterThan(small.height)
  })

  it('squeezes a load that would run off the sleeve', () => {
    const last = layPlates(Array<number>(12).fill(45), 68).at(-1)!
    expect(last.at + last.width).toBeLessThanOrEqual(68)
  })

  it('keeps the lightest plate visible and the heaviest inside the drawing', () => {
    const [heavy, light] = layPlates([100, 1.25], 100)
    expect(heavy.height).toBe(64)
    expect(light.height).toBeGreaterThan(12)
  })
})

describe('LoadedBar', () => {
  const plates = (container: HTMLElement) => container.querySelectorAll('rect[fill-opacity]')

  it('mirrors one side of a barbell onto the other', () => {
    const { container } = render(() => <LoadedBar plates={[45, 5]} mode="paired" />)
    expect(plates(container)).toHaveLength(4)
  })

  it('draws a single stack once', () => {
    const { container } = render(() => <LoadedBar plates={[45, 5]} mode="total" />)
    expect(plates(container)).toHaveLength(2)
  })

  // PlateDisplay writes the same plates out underneath.
  it('is hidden from assistive technology', () => {
    const { container } = render(() => <LoadedBar plates={[45]} mode="paired" />)
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })
})
