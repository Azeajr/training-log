// @vitest-environment jsdom
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { createRoot } from 'solid-js'
import {
  workout, startSession, addSet, removeSet, logSet, editSet, moveToSet, deleteLastSet,
  logCrossSet, editCrossSet, deleteLastCrossSetFor,
  startRest, stopRest,
  addAccessory, logAccessorySet, editAccessorySet, deleteLastAccessorySet, removeAccessory,
  setAccessoryNotes,
  clearSession, setNotes, setupWorkoutPersistence,
  persistenceError, resetPersistenceError,
} from './workout-store'
import type { Session } from '../types/domain'

const SESSION: Session = {
  id: 42,
  cycleId: 1,
  liftId: 1,
  week: 1,
  date: new Date('2026-01-01'),
  notes: null,
  status: 'pending',
}

beforeEach(() => {
  clearSession()
})

// ─── startSession ─────────────────────────────────────────────────────────────

describe('startSession', () => {
  it('sets activeSession and resets all other fields', () => {
    logSet({ sessionId: 99, type: 'warmup', setNumber: 1, weight: 50, reps: 5, isAmrap: false })
    startSession(SESSION)
    expect(workout.activeSession).toMatchObject({ id: 42 })
    expect(workout.loggedSets).toHaveLength(0)
    expect(workout.loggedCrossSets).toHaveLength(0)
    expect(workout.currentSetIndex).toBe(0)
    expect(workout.isResting).toBe(false)
    expect(workout.restStartedAt).toBeNull()
    expect(workout.restType).toBe('normal')
    expect(workout.activeAccessories).toHaveLength(0)
    expect(workout.notes).toBe('')
  })
})

// ─── logSet / editSet / moveToSet / deleteLastSet ────────────────────────────

describe('logSet', () => {
  it('appends set to loggedSets', () => {
    startSession(SESSION)
    logSet({ sessionId: 42, type: 'warmup', setNumber: 1, weight: 45, reps: 5, isAmrap: false })
    expect(workout.loggedSets).toHaveLength(1)
    expect(workout.loggedSets[0]).toMatchObject({ weight: 45, reps: 5 })
  })

  it('appends multiple sets in order', () => {
    startSession(SESSION)
    logSet({ sessionId: 42, type: 'warmup', setNumber: 1, weight: 45, reps: 5, isAmrap: false })
    logSet({ sessionId: 42, type: 'main',   setNumber: 1, weight: 100, reps: 5, isAmrap: false })
    expect(workout.loggedSets).toHaveLength(2)
    expect(workout.loggedSets[1].type).toBe('main')
  })
})

describe('editSet', () => {
  it('updates the set at the given index', () => {
    startSession(SESSION)
    logSet({ sessionId: 42, type: 'main', setNumber: 1, weight: 100, reps: 5, isAmrap: false })
    editSet(0, { reps: 8 })
    expect(workout.loggedSets[0].reps).toBe(8)
    expect(workout.loggedSets[0].weight).toBe(100) // unchanged
  })
})

describe('moveToSet', () => {
  it('puts the cursor where it is told, forwards or back', () => {
    startSession(SESSION)
    expect(workout.currentSetIndex).toBe(0)
    moveToSet(4)
    expect(workout.currentSetIndex).toBe(4)
    moveToSet(1)
    expect(workout.currentSetIndex).toBe(1)
  })
})

describe('deleteLastSet', () => {
  it('removes the last logged set, and leaves the cursor to whoever has the plan', () => {
    startSession(SESSION)
    logSet({ sessionId: 42, type: 'warmup', setNumber: 1, weight: 45, reps: 5, isAmrap: false })
    logSet({ sessionId: 42, type: 'main',   setNumber: 1, weight: 100, reps: 5, isAmrap: false })
    moveToSet(2)
    deleteLastSet()
    expect(workout.loggedSets.map(s => s.type)).toEqual(['warmup'])
    expect(workout.currentSetIndex).toBe(2)
  })

  it('does nothing when no sets logged', () => {
    startSession(SESSION)
    deleteLastSet()
    expect(workout.loggedSets).toHaveLength(0)
    expect(workout.currentSetIndex).toBe(0)
  })
})

describe('added sets', () => {
  const set = (type: import('../types/domain').Set['type']) =>
    ({ sessionId: 42, type, setNumber: 1, weight: 100, reps: 5, isAmrap: false })

  it('waits until it is logged, and again if it could not be saved', () => {
    startSession(SESSION)
    addSet('joker')
    addSet('joker')
    expect(workout.addedSets).toEqual(['joker'])

    logSet(set('joker'), 'joker')
    expect(workout.addedSets).toEqual([])

    deleteLastSet('joker')
    expect(workout.addedSets).toEqual(['joker'])
    expect(workout.loggedSets).toHaveLength(0)
  })

  it('leaves the plan when it is undone', () => {
    startSession(SESSION)
    addSet('supplemental')
    logSet(set('fsl'), 'supplemental')
    deleteLastSet()
    expect(workout.addedSets).toEqual([])
  })

  it('can be removed before it is logged, and only then', () => {
    startSession(SESSION)
    addSet('joker')
    addSet('supplemental')
    removeSet('joker')
    expect(workout.addedSets).toEqual(['supplemental'])

    logSet(set('fsl'), 'supplemental')
    removeSet('supplemental')
    expect(workout.loggedSets).toHaveLength(1)
    expect(workout.addedSets).toEqual([])
  })

  it('goes with the set a joker builds on, and with no other', () => {
    startSession(SESSION)
    logSet(set('main'))
    logSet(set('warmup')) // one that was skipped, and taken back after the main sets
    addSet('joker')
    addSet('supplemental')

    deleteLastSet()
    expect(workout.addedSets).toEqual(['joker', 'supplemental'])
    deleteLastSet()
    expect(workout.addedSets).toEqual(['supplemental'])
  })

  it('is not handed on to the next session', () => {
    startSession(SESSION)
    addSet('joker')
    startSession(SESSION)
    expect(workout.addedSets).toEqual([])
  })
})

// ─── cross-lift supplemental ─────────────────────────────────────────────────

const crossSet = (liftId: number, setNumber: number, extra: Partial<import('../types/domain').Set> = {}) => ({
  sessionId: 42, type: 'cross' as const, liftId, setNumber, weight: 150, reps: 5, isAmrap: false, ...extra,
})

describe('logCrossSet', () => {
  it('appends to loggedCrossSets without touching loggedSets or currentSetIndex', () => {
    startSession(SESSION)
    logCrossSet(crossSet(2, 1))
    expect(workout.loggedCrossSets).toHaveLength(1)
    expect(workout.loggedCrossSets[0]).toMatchObject({ liftId: 2, weight: 150 })
    expect(workout.loggedSets).toHaveLength(0)
    expect(workout.currentSetIndex).toBe(0)
  })
})

describe('editCrossSet', () => {
  it('updates the set at the given index', () => {
    startSession(SESSION)
    logCrossSet(crossSet(2, 1))
    editCrossSet(0, { reps: 8 })
    expect(workout.loggedCrossSets[0]).toMatchObject({ reps: 8, weight: 150 })
  })
})

describe('deleteLastCrossSetFor', () => {
  it('pops the last set of the given lift, leaving other lifts intact', () => {
    startSession(SESSION)
    logCrossSet(crossSet(2, 1))
    logCrossSet(crossSet(3, 1))
    logCrossSet(crossSet(2, 2))
    deleteLastCrossSetFor(2)
    const lift2 = workout.loggedCrossSets.filter(s => s.liftId === 2)
    expect(lift2).toHaveLength(1)
    expect(lift2[0].setNumber).toBe(1)
    expect(workout.loggedCrossSets.filter(s => s.liftId === 3)).toHaveLength(1)
  })

  it('does nothing when the lift has no logged sets', () => {
    startSession(SESSION)
    logCrossSet(crossSet(2, 1))
    deleteLastCrossSetFor(99)
    expect(workout.loggedCrossSets).toHaveLength(1)
  })
})

// ─── startRest / stopRest ────────────────────────────────────────────────────

describe('startRest', () => {
  it('sets isResting to true with timestamp and rest type', () => {
    startSession(SESSION)
    const before = Date.now()
    startRest('fail')
    expect(workout.isResting).toBe(true)
    expect(workout.restStartedAt).toBeGreaterThanOrEqual(before)
    expect(workout.restType).toBe('fail')
  })

  it('supports all rest types', () => {
    startSession(SESSION)
    for (const t of ['normal', 'fail'] as const) {
      startRest(t)
      expect(workout.restType).toBe(t)
    }
  })
})

describe('stopRest', () => {
  it('clears isResting state', () => {
    startSession(SESSION)
    startRest('normal')
    stopRest()
    expect(workout.isResting).toBe(false)
    expect(workout.restStartedAt).toBeNull()
    expect(workout.restType).toBe('normal')
  })
})

// ─── accessories ─────────────────────────────────────────────────────────────

const makeAcc = () => ({
  exerciseId: 99,
  exerciseName: 'Chinup',
  tm: 50,
  calculatedWeight: 50,
  loggedSets: [] as { setNumber: number; weight: number; reps: number }[],
})

describe('addAccessory', () => {
  it('appends accessory to activeAccessories', () => {
    startSession(SESSION)
    addAccessory(makeAcc())
    expect(workout.activeAccessories).toHaveLength(1)
    expect(workout.activeAccessories[0].exerciseId).toBe(99)
  })

  it('replaces the current occupant of a fixed slot', () => {
    startSession(SESSION)
    addAccessory({ ...makeAcc(), exerciseId: 1, exerciseName: 'Dips', slot: 'push' })
    addAccessory({ ...makeAcc(), exerciseId: 2, exerciseName: 'Close-Grip Bench', slot: 'push' })
    const push = workout.activeAccessories.filter(a => a.slot === 'push')
    expect(push).toHaveLength(1)
    expect(push[0].exerciseId).toBe(2)
  })

  it('keeps different fixed slots independent', () => {
    startSession(SESSION)
    addAccessory({ ...makeAcc(), exerciseId: 1, slot: 'push' })
    addAccessory({ ...makeAcc(), exerciseId: 2, slot: 'pull' })
    addAccessory({ ...makeAcc(), exerciseId: 3, slot: 'legs_core' })
    expect(workout.activeAccessories).toHaveLength(3)
  })

  it('appends extras without replacing', () => {
    startSession(SESSION)
    addAccessory({ ...makeAcc(), exerciseId: 1, slot: 'extra' })
    addAccessory({ ...makeAcc(), exerciseId: 2, slot: 'extra' })
    expect(workout.activeAccessories.filter(a => a.slot === 'extra')).toHaveLength(2)
  })

  /*
   * A2. Replacing a fixed slot's occupant used to filter it out of the list
   * entirely, taking its logged sets and its note with it — no warning, no undo.
   */

  const dips = () => ({ ...makeAcc(), exerciseId: 1, exerciseName: 'Dips', slot: 'push' as const })
  const cgb = () => ({ ...makeAcc(), exerciseId: 2, exerciseName: 'Close-Grip Bench', slot: 'push' as const })
  const byId = (exerciseId: number) => workout.activeAccessories.filter(a => a.exerciseId === exerciseId)

  it('keeps a displaced exercise that has logged work, as an extra', () => {
    startSession(SESSION)
    addAccessory(dips())
    logAccessorySet(1, { setNumber: 1, weight: 50, reps: 8 })
    addAccessory(cgb())

    const retained = workout.activeAccessories.find(a => a.exerciseId === 1)
    expect(retained).toMatchObject({ slot: 'extra', exerciseName: 'Dips' })
    expect(retained!.loggedSets).toHaveLength(1)
    expect(workout.activeAccessories.find(a => a.exerciseId === 2)?.slot).toBe('push')
  })

  it('drops a displaced exercise that recorded nothing', () => {
    startSession(SESSION)
    addAccessory(dips())
    addAccessory(cgb())

    expect(byId(1)).toHaveLength(0)
    expect(workout.activeAccessories).toHaveLength(1)
  })

  it('keeps a displaced exercise that has only a note, and keeps it once', () => {
    startSession(SESSION)
    addAccessory(dips())
    setAccessoryNotes(1, 'shoulder felt off')
    addAccessory(cgb())

    expect(byId(1)).toHaveLength(1)
    expect(byId(1)[0]).toMatchObject({ slot: 'extra', notes: 'shoulder felt off' })
  })

  /**
   * The trap that makes the obvious fix unsafe. Every accessory mutator
   * addresses by exercise id with Solid's PREDICATE form, which applies to every
   * match — so a second entry for one exercise means one log writes two sets and
   * one edit rewrites both. Moving rather than pushing is a precondition of
   * retaining anything at all, not a follow-up.
   */
  it('never holds two entries for one exercise across a swap and back', () => {
    startSession(SESSION)
    addAccessory(dips())
    logAccessorySet(1, { setNumber: 1, weight: 50, reps: 8 })
    addAccessory(cgb())
    logAccessorySet(2, { setNumber: 1, weight: 95, reps: 5 })
    addAccessory(dips())

    const ids = workout.activeAccessories.map(a => a.exerciseId)
    expect(ids).toHaveLength(new Set(ids).size)

    // Each exercise holds its own work, and only its own.
    expect(byId(1)[0]).toMatchObject({ slot: 'push' })
    expect(byId(1)[0].loggedSets).toEqual([{ setNumber: 1, weight: 50, reps: 8 }])
    expect(byId(2)[0]).toMatchObject({ slot: 'extra' })
    expect(byId(2)[0].loggedSets).toEqual([{ setNumber: 1, weight: 95, reps: 5 }])

    // And a log lands once, not once per entry.
    logAccessorySet(1, { setNumber: 2, weight: 50, reps: 7 })
    expect(byId(1)[0].loggedSets).toHaveLength(2)
  })

  it('moves a retained extra back into its slot rather than duplicating it', () => {
    startSession(SESSION)
    addAccessory(dips())
    setAccessoryNotes(1, 'wide grip')
    logAccessorySet(1, { setNumber: 1, weight: 50, reps: 8 })
    addAccessory(cgb())
    // The picker offers a blank ActiveAccessory; what the entry already holds
    // wins over it.
    addAccessory({ ...makeAcc(), exerciseId: 1, exerciseName: 'Dips', slot: 'push' })

    expect(byId(1)).toHaveLength(1)
    expect(byId(1)[0]).toMatchObject({ slot: 'push', notes: 'wide grip' })
    expect(byId(1)[0].loggedSets).toHaveLength(1)
  })

  it('leaves the current occupant alone when it is picked again', () => {
    startSession(SESSION)
    addAccessory(dips())
    logAccessorySet(1, { setNumber: 1, weight: 50, reps: 8 })
    const before = workout.activeAccessories
    addAccessory({ ...makeAcc(), exerciseId: 1, exerciseName: 'Dips', slot: 'push' })

    expect(workout.activeAccessories).toBe(before)
    expect(byId(1)[0].loggedSets).toHaveLength(1)
  })

  it('moves an exercise between fixed slots without leaving a copy behind', () => {
    startSession(SESSION)
    addAccessory({ ...makeAcc(), exerciseId: 1, slot: 'push' })
    logAccessorySet(1, { setNumber: 1, weight: 50, reps: 8 })
    addAccessory({ ...makeAcc(), exerciseId: 1, slot: 'pull' })

    expect(byId(1)).toHaveLength(1)
    expect(byId(1)[0]).toMatchObject({ slot: 'pull' })
    expect(byId(1)[0].loggedSets).toHaveLength(1)
  })
})

describe('logAccessorySet', () => {
  it('appends set to the matching accessory loggedSets', () => {
    startSession(SESSION)
    addAccessory(makeAcc())
    logAccessorySet(99, { setNumber: 1, weight: 50, reps: 8 })
    expect(workout.activeAccessories[0].loggedSets).toHaveLength(1)
    expect(workout.activeAccessories[0].loggedSets[0]).toMatchObject({ reps: 8 })
  })
})

describe('editAccessorySet', () => {
  it('updates fields on the specified set', () => {
    startSession(SESSION)
    addAccessory(makeAcc())
    logAccessorySet(99, { setNumber: 1, weight: 50, reps: 8 })
    editAccessorySet(99, 0, { reps: 10 })
    expect(workout.activeAccessories[0].loggedSets[0]).toMatchObject({ reps: 10, weight: 50 })
  })
})

describe('setAccessoryNotes', () => {
  it('sets notes on the matching accessory only', () => {
    startSession(SESSION)
    addAccessory({ ...makeAcc(), exerciseId: 1 })
    addAccessory({ ...makeAcc(), exerciseId: 2 })
    setAccessoryNotes(1, 'purple band')
    expect(workout.activeAccessories.find(a => a.exerciseId === 1)?.notes).toBe('purple band')
    expect(workout.activeAccessories.find(a => a.exerciseId === 2)?.notes).toBeUndefined()
  })
})

describe('deleteLastAccessorySet', () => {
  it('pops the last logged set from the matching accessory', () => {
    startSession(SESSION)
    addAccessory(makeAcc())
    logAccessorySet(99, { setNumber: 1, weight: 50, reps: 8 })
    logAccessorySet(99, { setNumber: 2, weight: 50, reps: 7 })
    deleteLastAccessorySet(99)
    expect(workout.activeAccessories[0].loggedSets).toHaveLength(1)
  })

  it('does nothing when loggedSets is empty', () => {
    startSession(SESSION)
    addAccessory(makeAcc())
    deleteLastAccessorySet(99)
    expect(workout.activeAccessories[0].loggedSets).toHaveLength(0)
  })
})

describe('removeAccessory', () => {
  it('removes the accessory with matching exerciseId', () => {
    startSession(SESSION)
    addAccessory(makeAcc())
    addAccessory({ ...makeAcc(), exerciseId: 100, exerciseName: 'Dip' })
    removeAccessory(99)
    expect(workout.activeAccessories).toHaveLength(1)
    expect(workout.activeAccessories[0].exerciseId).toBe(100)
  })
})

// ─── clearSession / setNotes ───────────────────────────────

describe('clearSession', () => {
  it('resets all workout state to defaults', () => {
    startSession(SESSION)
    logSet({ sessionId: 42, type: 'warmup', setNumber: 1, weight: 45, reps: 5, isAmrap: false })
    logCrossSet(crossSet(2, 1))
    moveToSet(1)
    startRest('fail')
    addAccessory(makeAcc())
    setNotes('some note')
    clearSession()
    expect(workout.activeSession).toBeNull()
    expect(workout.loggedSets).toHaveLength(0)
    expect(workout.loggedCrossSets).toHaveLength(0)
    expect(workout.currentSetIndex).toBe(0)
    expect(workout.isResting).toBe(false)
    expect(workout.restStartedAt).toBeNull()
    expect(workout.activeAccessories).toHaveLength(0)
    expect(workout.notes).toBe('')
  })
})

describe('setNotes', () => {
  it('updates notes field', () => {
    startSession(SESSION)
    setNotes('great session')
    expect(workout.notes).toBe('great session')
  })

  it('replaces previous notes', () => {
    startSession(SESSION)
    setNotes('first')
    setNotes('second')
    expect(workout.notes).toBe('second')
  })
})

// ─── loadFromStorage ──────────────────────────────────────────────────────────

describe('loadFromStorage', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetModules()
  })

  afterEach(() => {
    localStorage.clear()
    vi.resetModules()
  })

  /**
   * C4. A skip is state of its own, and the serializer lists its keys rather
   * than iterating `PERSISTED_KEYS` — so a key added to the allowlist alone is
   * validated on read and never written. The skip would survive until the first
   * reload and then silently vanish, and the warmups would come back.
   */
  it('writes skipped and added sets as well as reading them back', async () => {
    const store = await import('./workout-store')
    const dispose = createRoot(d => { store.setupWorkoutPersistence(); return d })
    try {
      store.skipSets([0, 1, 2])
      store.addSet('joker')
      store.moveToSet(3)
      await new Promise(r => setTimeout(r, 0))
      const written = JSON.parse(localStorage.getItem('workout-store')!)
      expect(written.state.skippedSets).toEqual([0, 1, 2])
      expect(written.state.addedSets).toEqual(['joker'])
    } finally {
      dispose()
    }

    vi.resetModules()
    const restored = await import('./workout-store')
    expect(restored.workout.skippedSets).toEqual([0, 1, 2])
    expect(restored.workout.addedSets).toEqual(['joker'])
    expect(restored.workout.currentSetIndex).toBe(3)
  })

  it('goes back to the rest before after a reload, and does without in a workout from an older version', async () => {
    const set = (setNumber: number) => ({ sessionId: 1, type: 'main' as const, setNumber, weight: 100, reps: 5, isAmrap: false })
    const store = await import('./workout-store')
    const dispose = createRoot(d => { store.setupWorkoutPersistence(); return d })
    for (const n of [1, 2]) { store.logSet(set(n)); store.startRest(n === 1 ? 'fail' : 'normal', set(n)) }
    await new Promise(r => setTimeout(r, 0))
    dispose()
    const saved = JSON.parse(localStorage.getItem('workout-store')!)
    const first = saved.state.earlierRests[0].startedAt

    vi.resetModules()
    const restored = await import('./workout-store')
    restored.deleteLastSet()
    expect(restored.workout).toMatchObject({ isResting: true, restStartedAt: first, restType: 'fail' })

    delete saved.state.restOf
    delete saved.state.earlierRests
    localStorage.setItem('workout-store', JSON.stringify(saved))
    vi.resetModules()
    const older = await import('./workout-store')
    older.deleteLastSet()
    expect(older.workout).toMatchObject({ isResting: true, restStartedAt: saved.state.restStartedAt })
  })

  it('drops a malformed list of rests rather than storing it', async () => {
    for (const earlierRests of ['nope', [1], [{ startedAt: 'now' }], [null], null]) {
      localStorage.setItem('workout-store', JSON.stringify({ v: 1, state: { earlierRests, restOf: 7 } }))
      vi.resetModules()
      const { workout: w } = await import('./workout-store')
      expect([w.earlierRests, w.restOf], JSON.stringify(earlierRests)).toEqual([[], null])
    }
  })

  it('drops a malformed skipped-set list rather than storing it', async () => {
    for (const skippedSets of ['nope', [1, 'two'], [-1], [1.5], null]) {
      localStorage.setItem('workout-store', JSON.stringify({ v: 1, state: { skippedSets } }))
      vi.resetModules()
      const { workout: w } = await import('./workout-store')
      expect(w.skippedSets, JSON.stringify(skippedSets)).toEqual([])
    }
  })

  it('drops a malformed added-set list rather than storing it', async () => {
    for (const addedSets of ['joker', ['warmup'], ['joker', 1], null]) {
      localStorage.setItem('workout-store', JSON.stringify({ v: 1, state: { addedSets } }))
      vi.resetModules()
      const { workout: w } = await import('./workout-store')
      expect(w.addedSets, JSON.stringify(addedSets)).toEqual([])
    }
  })

  it('restores state from valid localStorage entry', async () => {
    localStorage.setItem('workout-store', JSON.stringify({ v: 1, state: { notes: 'recovered' } }))
    const { workout: w } = await import('./workout-store')
    expect(w.notes).toBe('recovered')
  })

  it('returns defaults when JSON has no state key', async () => {
    localStorage.setItem('workout-store', JSON.stringify({ v: 1 }))
    const { workout: w } = await import('./workout-store')
    expect(w.activeSession).toBeNull()
  })

  it('returns defaults when localStorage contains malformed JSON', async () => {
    localStorage.setItem('workout-store', '{not valid json{{')
    const { workout: w } = await import('./workout-store')
    expect(w.activeSession).toBeNull()
  })

  it('drops unknown keys from persisted state (hydration allowlist)', async () => {
    localStorage.setItem('workout-store', JSON.stringify({
      v: 1,
      state: {
        notes: 'kept',
        __proto__: { polluted: true },
        evilField: 'should not appear',
      },
    }))
    const { workout: w } = await import('./workout-store')
    expect(w.notes).toBe('kept')
    expect((w as unknown as Record<string, unknown>).evilField).toBeUndefined()
  })

  it('returns defaults when persisted state is not a plain object', async () => {
    localStorage.setItem('workout-store', JSON.stringify({ v: 1, state: [1, 2, 3] }))
    const { workout: w } = await import('./workout-store')
    expect(w.activeSession).toBeNull()
    expect(w.notes).toBe('')
  })

  it('returns defaults when storage version does not match (v !== STORAGE_VERSION)', async () => {
    localStorage.setItem('workout-store', JSON.stringify({ v: 99, state: { notes: 'stale' } }))
    const { workout: w } = await import('./workout-store')
    expect(w.notes).toBe('')
    expect(w.activeSession).toBeNull()
  })

  it('drops allowlisted keys whose persisted value has the wrong type', async () => {
    localStorage.setItem('workout-store', JSON.stringify({
      v: 1,
      state: {
        loggedSets: 'corrupt',      // string where array expected — would crash loggedSets.filter()
        activeAccessories: 42,      // number where array expected
        currentSetIndex: 'three',   // string where number expected
        isResting: 'yes',           // string where boolean expected
        restStartedAt: {},          // object where number|null expected
        restType: 'bogus',          // not one of normal|fail
        activeSession: [1, 2],      // array where object|null expected
        notes: 'kept',              // valid — must survive alongside the dropped keys
      },
    }))
    const { workout: w } = await import('./workout-store')
    expect(w.loggedSets).toEqual([])
    expect(w.activeAccessories).toEqual([])
    expect(w.currentSetIndex).toBe(0)
    expect(w.isResting).toBe(false)
    expect(w.restStartedAt).toBeNull()
    expect(w.restType).toBe('normal')
    expect(w.activeSession).toBeNull()
    expect(w.notes).toBe('kept')
  })

  it('resumes a legacy transition rest on the completed-set schedule', async () => {
    localStorage.setItem('workout-store', JSON.stringify({
      v: 1,
      state: { isResting: true, restStartedAt: 1234, restType: 'transition' },
    }))
    const { workout: w } = await import('./workout-store')
    expect(w.isResting).toBe(true)
    expect(w.restStartedAt).toBe(1234)
    expect(w.restType).toBe('normal')
  })

  it('rejects a negative currentSetIndex', async () => {
    localStorage.setItem('workout-store', JSON.stringify({ v: 1, state: { currentSetIndex: -5 } }))
    const { workout: w } = await import('./workout-store')
    expect(w.currentSetIndex).toBe(0)
  })

  it('keeps valid persisted values: session object, numeric index, rest timestamp', async () => {
    localStorage.setItem('workout-store', JSON.stringify({
      v: 1,
      state: { activeSession: { id: 7, liftId: 1, week: 2 }, currentSetIndex: 3, restStartedAt: 1234 },
    }))
    const { workout: w } = await import('./workout-store')
    expect(w.activeSession).toMatchObject({ id: 7, week: 2 })
    expect(w.currentSetIndex).toBe(3)
    expect(w.restStartedAt).toBe(1234)
  })
})

// ─── setupWorkoutPersistence ──────────────────────────────────────────────────

describe('setupWorkoutPersistence', () => {
  let dispose: (() => void) | undefined

  beforeEach(() => {
    clearSession()
    localStorage.clear()
    dispose = undefined
  })

  afterEach(() => {
    dispose?.()
  })

  const flush = () => new Promise<void>(r => setTimeout(r, 0))

  it('writes initial state to localStorage after first effect run', async () => {
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    const raw = localStorage.getItem('workout-store')
    expect(raw).not.toBeNull()
    const stored = JSON.parse(raw!)
    expect(stored.v).toBe(1)
    expect(stored.state).toMatchObject({
      loggedSets: [],
      currentSetIndex: 0,
      isResting: false,
      activeAccessories: [],
      notes: '',
    })
  })

  it('updates localStorage when notes change', async () => {
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    setNotes('persisted note')
    await flush()
    const stored = JSON.parse(localStorage.getItem('workout-store')!)
    expect(stored.state.notes).toBe('persisted note')
  })

  it('updates localStorage when rest state changes', async () => {
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    startRest('fail')
    await flush()
    const stored = JSON.parse(localStorage.getItem('workout-store')!)
    expect(stored.state.isResting).toBe(true)
    expect(stored.state.restType).toBe('fail')
  })

  it('written value has version = 1 and contains all persisted keys', async () => {
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    const stored = JSON.parse(localStorage.getItem('workout-store')!)
    expect(stored.v).toBe(1)
    const keys = Object.keys(stored.state)
    expect(keys).toContain('activeSession')
    expect(keys).toContain('loggedSets')
    expect(keys).toContain('currentSetIndex')
    expect(keys).toContain('isResting')
    expect(keys).toContain('restStartedAt')
    expect(keys).toContain('restType')
    expect(keys).toContain('activeAccessories')
    expect(keys).toContain('notes')
  })

  it('clearSession is reflected in localStorage', async () => {
    startSession({ id: 1, cycleId: 1, liftId: 1, week: 1, date: new Date(), notes: null, status: 'pending' })
    setNotes('some note')
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    clearSession()
    await flush()
    const stored = JSON.parse(localStorage.getItem('workout-store')!)
    expect(stored.state.activeSession).toBeNull()
    expect(stored.state.notes).toBe('')
  })
})

// ── F12 ─────────────────────────────────────────────────────────────────────
// The persistence effect called localStorage.setItem with no catch, on the
// render path. A quota or write failure threw out of a reactive effect with
// nothing above it to handle the throw, and recovery for the active workout
// then stopped silently: logged sets are safe in the database, but the cursor,
// the accessory work and the session notes live only in this store until
// COMPLETE, so a reload after that point lost them with nothing having said so.
describe('persistence failure (F12)', () => {
  let dispose: (() => void) | undefined
  // createEffect is deferred, so every assertion here flushes first — the same
  // shape the setupWorkoutPersistence tests above already use.
  const flush = () => new Promise<void>(r => setTimeout(r, 0))

  beforeEach(() => {
    clearSession()
    localStorage.clear()
    resetPersistenceError()
    dispose = undefined
  })

  afterEach(() => {
    dispose?.()
    vi.restoreAllMocks()
    resetPersistenceError()
  })

  // The INSTANCE, not Storage.prototype: jsdom reaches localStorage through a
  // proxy that does not consult a patched prototype method, so a
  // `Storage.prototype` spy silently fails to intercept and the test passes
  // against broken code. Verified by probe before relying on it.
  const failWrites = (thrown: unknown = new Error('QuotaExceededError')) =>
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw thrown })

  it('does not throw out of the effect when the write fails', async () => {
    failWrites()
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await expect(flush()).resolves.toBeUndefined()
  })

  it('reports the failure so the screen can say recovery is off', async () => {
    failWrites()
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    expect(persistenceError()).toBe('QuotaExceededError')
  })

  it('reports nothing while writes are working', async () => {
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    expect(persistenceError()).toBeNull()
  })

  it('clears the report once a write succeeds again', async () => {
    const spy = vi.spyOn(window.localStorage, 'setItem')
    spy.mockImplementationOnce(() => { throw new Error('QuotaExceededError') })
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    expect(persistenceError()).toBe('QuotaExceededError')

    setNotes('a change that re-runs the effect')
    await flush()
    expect(persistenceError()).toBeNull()
  })

  it('describes a non-Error throw rather than reporting nothing', async () => {
    failWrites('nope')
    dispose = createRoot(d => { setupWorkoutPersistence(); return d })
    await flush()
    expect(persistenceError()).toBeTruthy()
  })
})
