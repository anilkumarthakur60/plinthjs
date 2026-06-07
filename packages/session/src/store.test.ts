import { describe, expect, it } from 'vitest'

import { ArraySessionStore } from './store'

/** A controllable fake clock so garbage collection is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

describe('ArraySessionStore', () => {
  it('returns null for a missing id', async () => {
    const store = new ArraySessionStore()
    expect(await store.read('missing')).toBeNull()
  })

  it('write then read round-trips the bag', async () => {
    const store = new ArraySessionStore()
    await store.write('id', { user: 7, name: 'ada' })
    expect(await store.read('id')).toEqual({ user: 7, name: 'ada' })
  })

  it('read returns a clone so mutating it does not affect the store', async () => {
    const store = new ArraySessionStore()
    await store.write('id', { count: 1 })
    const first = await store.read('id')
    first!['count'] = 999
    expect(await store.read('id')).toEqual({ count: 1 })
  })

  it('write clones its input so later caller mutation does not leak in', async () => {
    const store = new ArraySessionStore()
    const data = { count: 1 }
    await store.write('id', data)
    data.count = 999
    expect(await store.read('id')).toEqual({ count: 1 })
  })

  it('write overwrites a prior bag', async () => {
    const store = new ArraySessionStore()
    await store.write('id', { a: 1 })
    await store.write('id', { b: 2 })
    expect(await store.read('id')).toEqual({ b: 2 })
  })

  it('destroy removes a session', async () => {
    const store = new ArraySessionStore()
    await store.write('id', { a: 1 })
    await store.destroy('id')
    expect(await store.read('id')).toBeNull()
  })

  it('destroy on a missing id is a no-op', async () => {
    const store = new ArraySessionStore()
    await expect(store.destroy('nope')).resolves.toBeUndefined()
  })

  it('isolates sessions between separate stores', async () => {
    const a = new ArraySessionStore()
    const b = new ArraySessionStore()
    await a.write('id', { in: 'a' })
    expect(await b.read('id')).toBeNull()
  })

  describe('gc', () => {
    it('prunes entries older than the max lifetime (injected clock)', async () => {
      const clock = fakeClock()
      const store = new ArraySessionStore({ now: clock.now })
      await store.write('old', { v: 1 }) // touched at start
      clock.at += 60_000
      await store.write('fresh', { v: 2 }) // touched 60s later

      clock.at += 1 // now start + 60_001; lifetime 60s -> cutoff at start + 1
      await store.gc(60)

      expect(await store.read('old')).toBeNull()
      expect(await store.read('fresh')).toEqual({ v: 2 })
    })

    it('treats an entry exactly at the cutoff as expired', async () => {
      const clock = fakeClock()
      const store = new ArraySessionStore({ now: clock.now })
      await store.write('id', { v: 1 }) // touched at start
      clock.at += 30_000 // now start + 30_000; lifetime 30s -> cutoff exactly at start
      await store.gc(30)
      expect(await store.read('id')).toBeNull()
    })

    it('keeps everything when nothing has aged past the lifetime', async () => {
      const clock = fakeClock()
      const store = new ArraySessionStore({ now: clock.now })
      await store.write('a', { v: 1 })
      await store.write('b', { v: 2 })
      clock.at += 10_000
      await store.gc(3600)
      expect(await store.read('a')).toEqual({ v: 1 })
      expect(await store.read('b')).toEqual({ v: 2 })
    })

    it('a rewrite refreshes the entry so gc spares it', async () => {
      const clock = fakeClock()
      const store = new ArraySessionStore({ now: clock.now })
      await store.write('id', { v: 1 })
      clock.at += 50_000
      await store.write('id', { v: 2 }) // refresh the timestamp
      clock.at += 50_000 // 50s since the refresh
      await store.gc(60)
      expect(await store.read('id')).toEqual({ v: 2 })
    })
  })
})
