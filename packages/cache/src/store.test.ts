import { describe, expect, it } from 'vitest'
import { ArrayStore } from './store'

/** A controllable fake clock so expiry is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

describe('ArrayStore', () => {
  it('returns null for a missing key', async () => {
    const store = new ArrayStore()
    expect(await store.get('missing')).toBeNull()
  })

  it('put then get round-trips the value', async () => {
    const store = new ArrayStore()
    expect(await store.put('k', 'v')).toBe(true)
    expect(await store.get('k')).toBe('v')
  })

  it('preserves value types (objects, numbers, booleans, null)', async () => {
    const store = new ArrayStore()
    const obj = { a: 1, nested: { b: [2, 3] } }
    await store.put('obj', obj)
    await store.put('num', 7)
    await store.put('bool', false)
    await store.put('null', null)
    expect(await store.get('obj')).toBe(obj)
    expect(await store.get('num')).toBe(7)
    expect(await store.get('bool')).toBe(false)
    expect(await store.get('null')).toBeNull()
  })

  it('put overwrites an existing value', async () => {
    const store = new ArrayStore()
    await store.put('k', 'first')
    await store.put('k', 'second')
    expect(await store.get('k')).toBe('second')
  })

  it('honours TTL: live before expiry, miss at and after expiry (injected clock)', async () => {
    const clock = fakeClock()
    const store = new ArrayStore({ now: clock.now })
    await store.put('k', 'v', 60) // expires at start + 60_000

    clock.at += 59_999
    expect(await store.get('k')).toBe('v')

    clock.at += 1 // exactly at expiry — treated as expired
    expect(await store.get('k')).toBeNull()
  })

  it('an entry remains live indefinitely without a TTL', async () => {
    const clock = fakeClock()
    const store = new ArrayStore({ now: clock.now })
    await store.put('k', 'v')
    clock.at += 10 ** 9
    expect(await store.get('k')).toBe('v')
  })

  it('forever stores a value that never expires', async () => {
    const clock = fakeClock()
    const store = new ArrayStore({ now: clock.now })
    expect(await store.forever('k', 'v')).toBe(true)
    clock.at += 10 ** 12
    expect(await store.get('k')).toBe('v')
  })

  it('get prunes an expired entry so has() also reports a miss', async () => {
    const clock = fakeClock()
    const store = new ArrayStore({ now: clock.now })
    await store.put('k', 'v', 1)
    clock.at += 2_000
    expect(await store.get('k')).toBeNull()
    expect(await store.has('k')).toBe(false)
  })

  describe('has', () => {
    it('is true for a live key and false for a missing one', async () => {
      const store = new ArrayStore()
      await store.put('k', 'v')
      expect(await store.has('k')).toBe(true)
      expect(await store.has('nope')).toBe(false)
    })

    it('is false once a key has expired (injected clock)', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      await store.put('k', 'v', 30)
      expect(await store.has('k')).toBe(true)
      clock.at += 30_000
      expect(await store.has('k')).toBe(false)
    })
  })

  describe('add', () => {
    it('writes and returns true when the key is absent', async () => {
      const store = new ArrayStore()
      expect(await store.add('k', 'v')).toBe(true)
      expect(await store.get('k')).toBe('v')
    })

    it('returns false and does not overwrite when the key is present', async () => {
      const store = new ArrayStore()
      await store.put('k', 'original')
      expect(await store.add('k', 'replacement')).toBe(false)
      expect(await store.get('k')).toBe('original')
    })

    it('succeeds again once the existing key has expired (injected clock)', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      await store.put('k', 'original', 10)
      expect(await store.add('k', 'replacement')).toBe(false)
      clock.at += 10_000
      expect(await store.add('k', 'fresh')).toBe(true)
      expect(await store.get('k')).toBe('fresh')
    })

    it('honours its own TTL', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      expect(await store.add('k', 'v', 5)).toBe(true)
      clock.at += 5_000
      expect(await store.get('k')).toBeNull()
    })
  })

  describe('forget / flush', () => {
    it('forget removes a key and reports whether it existed', async () => {
      const store = new ArrayStore()
      await store.put('k', 'v')
      expect(await store.forget('k')).toBe(true)
      expect(await store.get('k')).toBeNull()
      expect(await store.forget('k')).toBe(false)
    })

    it('flush removes every key', async () => {
      const store = new ArrayStore()
      await store.put('a', 1)
      await store.put('b', 2)
      expect(await store.flush()).toBe(true)
      expect(await store.has('a')).toBe(false)
      expect(await store.has('b')).toBe(false)
    })
  })

  describe('increment / decrement', () => {
    it('seeds a missing key at 0 before adding', async () => {
      const store = new ArrayStore()
      expect(await store.increment('hits')).toBe(1)
      expect(await store.increment('hits')).toBe(2)
    })

    it('increments by a custom amount', async () => {
      const store = new ArrayStore()
      expect(await store.increment('n', 5)).toBe(5)
      expect(await store.increment('n', 3)).toBe(8)
    })

    it('decrements (seeding 0) and accepts a custom amount', async () => {
      const store = new ArrayStore()
      expect(await store.decrement('n')).toBe(-1)
      expect(await store.decrement('n', 4)).toBe(-5)
    })

    it('decrement after increment nets correctly', async () => {
      const store = new ArrayStore()
      await store.increment('n', 10)
      expect(await store.decrement('n', 4)).toBe(6)
    })

    it('treats a non-numeric existing value as 0', async () => {
      const store = new ArrayStore()
      await store.put('n', 'not-a-number')
      expect(await store.increment('n', 2)).toBe(2)
    })

    it('preserves the existing TTL window across increments (injected clock)', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      await store.put('n', 1, 60) // expires at start + 60_000
      clock.at += 30_000
      expect(await store.increment('n')).toBe(2)
      clock.at += 29_999
      expect(await store.get('n')).toBe(2) // still within the original window
      clock.at += 1
      expect(await store.get('n')).toBeNull() // original window has now elapsed
    })
  })

  it('isolates entries between separate stores', async () => {
    const a = new ArrayStore()
    const b = new ArrayStore()
    await a.put('k', 'in-a')
    expect(await b.get('k')).toBeNull()
  })
})
