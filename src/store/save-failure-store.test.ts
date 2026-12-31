import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  failures, gaps, recordSaveFailure, clearSaveFailure, dropGap,
  gapsForSession, resetSaveFailures, settleSet, type LostSet,
} from './save-failure-store'

const record = (sessionId: number, describe = 'Main set 3 · 255lb × 8') =>
  recordSaveFailure({ sessionId, describe, message: 'quota exceeded', retry: async () => {} })

describe('save-failure-store', () => {
  beforeEach(() => {
    resetSaveFailures()
    localStorage.clear()
  })

  it('records a failure in both the banner list and the persisted gaps', () => {
    record(7)
    expect(failures()).toHaveLength(1)
    expect(failures()[0]).toMatchObject({ sessionId: 7, message: 'quota exceeded' })
    expect(gaps()).toHaveLength(1)
    expect(gaps()[0]).toMatchObject({ sessionId: 7, describe: 'Main set 3 · 255lb × 8' })
  })

  it('hands back distinct ids so two identical failures stay separate', () => {
    const a = record(7)
    const b = record(7)
    expect(a).not.toBe(b)
    expect(failures().map(f => f.id)).toEqual([a, b])
  })

  it('clearing removes the banner entry and exactly one matching gap', () => {
    const a = record(7)
    record(7)
    clearSaveFailure(a)
    expect(failures()).toHaveLength(1)
    // Two identical failures wrote two gaps; clearing one must not clear both.
    expect(gaps()).toHaveLength(1)
  })

  it('clearing an unknown id is a no-op on the gaps', () => {
    record(7)
    clearSaveFailure(9999)
    expect(gaps()).toHaveLength(1)
    expect(failures()).toHaveLength(1)
  })

  it('scopes gaps to a session', () => {
    record(7, 'a')
    record(8, 'b')
    expect(gapsForSession(7).map(g => g.describe)).toEqual(['a'])
    expect(gapsForSession(8).map(g => g.describe)).toEqual(['b'])
    expect(gapsForSession(99)).toEqual([])
  })

  it('writes gaps to localStorage under a versioned key', () => {
    record(7)
    const raw = localStorage.getItem('session-gaps')
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw!) as { v: number; gaps: unknown[] }
    expect(parsed.v).toBe(1)
    expect(parsed.gaps).toHaveLength(1)
  })

  it('a cleared gap is removed from localStorage too', () => {
    const id = record(7)
    clearSaveFailure(id)
    const parsed = JSON.parse(localStorage.getItem('session-gaps')!) as { gaps: unknown[] }
    expect(parsed.gaps).toEqual([])
  })

  describe('with the set in it', () => {
    const main3: LostSet = { type: 'main', setNumber: 3, weight: 255, reps: 8, isAmrap: true, bandLoad: null }
    const cross = (liftId: number): LostSet => ({ type: 'cross', setNumber: 1, weight: 95, reps: 10, isAmrap: false, bandLoad: null, liftId })
    const lose = (sessionId: number, set: LostSet, what = 'set') =>
      recordSaveFailure({ sessionId, set, describe: `${what} · ${set.weight}lb × ${set.reps}`, message: 'quota exceeded' })
    const stored = () => (JSON.parse(localStorage.getItem('session-gaps')!) as { gaps: { set?: LostSet }[] }).gaps

    it('has one record a set, with the numbers it was last given', () => {
      lose(7, main3)
      lose(7, { ...main3, weight: 260 })
      expect(failures().map(f => f.set?.weight)).toEqual([260])
      expect(stored().map(g => g.set)).toEqual([{ ...main3, weight: 260 }])
    })

    it('is settled for that set alone: not another session, number, kind or movement', () => {
      lose(7, main3)
      lose(7, cross(2))
      for (const set of [{ ...main3, setNumber: 2 }, { ...main3, type: 'joker' as const }, cross(3)]) settleSet(7, set)
      settleSet(8, main3)
      expect(gaps()).toHaveLength(2)

      settleSet(7, { type: 'cross', setNumber: 1, liftId: 2 })
      expect(gaps().map(g => g.set)).toEqual([main3])
      // The database gives a lift's own set a null there.
      settleSet(7, { type: 'main', setNumber: 3, liftId: null })
      expect(failures()).toEqual([])
      expect(stored()).toEqual([])
    })

    it('leaves a record from before the set was kept with it, which dropGap takes', () => {
      record(7)
      record(7, 'another')
      settleSet(7, main3)
      expect(gaps()).toHaveLength(2)
      dropGap(gaps()[0])
      expect(gaps().map(g => g.describe)).toEqual(['another'])
      expect(stored()).toHaveLength(1)
    })

    it.each<[string, unknown, boolean]>([
      ['a whole set', main3, true],
      ['a cross set', cross(2), true],
      ['a kind there is not', { ...main3, type: 'superset' }, false],
      ['no number', { ...main3, setNumber: 0 }, false],
      ['a weight that is none', { ...main3, weight: '255' }, false],
      ['a broken band load', { ...main3, bandLoad: { bands: 'Green' } }, false],
      ['a movement that is no number', { ...cross(2), liftId: 'Squat' }, false],
    ])('after a reload keeps %s only if it could be saved', async (_, set, kept) => {
      const gap = { sessionId: 7, describe: 'Main set 3 · 255lb × 8', at: 1 }
      localStorage.setItem('session-gaps', JSON.stringify({ v: 1, gaps: [{ ...gap, set }] }))
      vi.resetModules()
      const reloaded = await import('./save-failure-store')
      expect(reloaded.gaps()).toEqual([kept ? { ...gap, set } : gap])
    })
  })
})
