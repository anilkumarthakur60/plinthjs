import { describe, expect, it } from 'vitest'

import { CacheSessionStore } from './cache-store'
import { SessionManager } from './manager'

import type { SessionCache } from './cache-store'

/** A controllable fake clock so TTL expiry is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/** An in-memory TTL-honouring {@link SessionCache} fake, recording each `put` for assertions. */
function fakeCache(clock = fakeClock()): {
  cache: SessionCache
  clock: { now: () => number; at: number }
  entries: Map<string, { value: string; expiresAt: number }>
  puts: { key: string; value: string; seconds: number }[]
} {
  const entries = new Map<string, { value: string; expiresAt: number }>()
  const puts: { key: string; value: string; seconds: number }[] = []
  const cache: SessionCache = {
    async get(key) {
      const entry = entries.get(key)
      if (entry === undefined || entry.expiresAt <= clock.now()) return null
      return entry.value
    },
    async put(key, value, seconds) {
      puts.push({ key, value, seconds })
      entries.set(key, { value, expiresAt: clock.now() + seconds * 1000 })
    },
    async forget(key) {
      entries.delete(key)
    },
  }
  return { cache, clock, entries, puts }
}

describe('CacheSessionStore', () => {
  it('write then read round-trips the bag', async () => {
    const { cache } = fakeCache()
    const store = new CacheSessionStore(cache)
    await store.write('id', { user: 7, name: 'ada' })
    expect(await store.read('id')).toEqual({ user: 7, name: 'ada' })
  })

  it('returns null for a missing id', async () => {
    const { cache } = fakeCache()
    const store = new CacheSessionStore(cache)
    expect(await store.read('missing')).toBeNull()
  })

  it('serializes the payload as plain JSON in the cache', async () => {
    const { cache, entries } = fakeCache()
    const store = new CacheSessionStore(cache)
    await store.write('id', { v: 1 })
    expect(entries.get('id')?.value).toBe(JSON.stringify({ v: 1 }))
  })

  it('writes with the configured lifetime (defaulting to 7200 seconds)', async () => {
    const { cache, puts } = fakeCache()
    await new CacheSessionStore(cache).write('a', {})
    await new CacheSessionStore(cache, { lifetimeSeconds: 60 }).write('b', {})
    expect(puts).toEqual([
      { key: 'a', value: '{}', seconds: 7200 },
      { key: 'b', value: '{}', seconds: 60 },
    ])
  })

  it('honours the lifetime: an entry past its TTL reads as null', async () => {
    const { cache, clock } = fakeCache()
    const store = new CacheSessionStore(cache, { lifetimeSeconds: 60 })
    await store.write('id', { v: 1 })
    clock.at += 59_000
    expect(await store.read('id')).toEqual({ v: 1 })
    clock.at += 1000 // exactly at the TTL boundary -> expired
    expect(await store.read('id')).toBeNull()
  })

  it('a rewrite refreshes the TTL', async () => {
    const { cache, clock } = fakeCache()
    const store = new CacheSessionStore(cache, { lifetimeSeconds: 60 })
    await store.write('id', { v: 1 })
    clock.at += 50_000
    await store.write('id', { v: 2 })
    clock.at += 50_000 // 50s since the refresh, 100s since the first write
    expect(await store.read('id')).toEqual({ v: 2 })
  })

  it('prefixes cache keys when configured', async () => {
    const { cache, entries } = fakeCache()
    const store = new CacheSessionStore(cache, { prefix: 'session:' })
    await store.write('id', { v: 1 })
    expect(entries.has('session:id')).toBe(true)
    expect(entries.has('id')).toBe(false)
    expect(await store.read('id')).toEqual({ v: 1 })
  })

  it('returns null for a corrupt (non-JSON) payload without throwing', async () => {
    const { cache, entries, clock } = fakeCache()
    entries.set('broken', { value: '{ not json', expiresAt: clock.at + 60_000 })
    const store = new CacheSessionStore(cache)
    expect(await store.read('broken')).toBeNull()
  })

  it('returns null when the JSON is well-formed but not a record', async () => {
    const { cache, entries, clock } = fakeCache()
    entries.set('shape', { value: '[1,2,3]', expiresAt: clock.at + 60_000 })
    const store = new CacheSessionStore(cache)
    expect(await store.read('shape')).toBeNull()
  })

  it('read returns a clone so mutating it does not affect a re-read', async () => {
    const { cache } = fakeCache()
    const store = new CacheSessionStore(cache)
    await store.write('id', { count: 1 })
    const first = await store.read('id')
    first!['count'] = 999
    expect(await store.read('id')).toEqual({ count: 1 })
  })

  it('destroy forgets the cache entry', async () => {
    const { cache, entries } = fakeCache()
    const store = new CacheSessionStore(cache)
    await store.write('id', { v: 1 })
    await store.destroy('id')
    expect(entries.size).toBe(0)
    expect(await store.read('id')).toBeNull()
  })

  it('gc is a no-op (the backend TTL owns expiry)', async () => {
    const { cache, entries, clock } = fakeCache()
    const store = new CacheSessionStore(cache, { lifetimeSeconds: 60 })
    await store.write('id', { v: 1 })
    clock.at += 120_000
    await expect(store.gc(60)).resolves.toBeUndefined()
    // The entry is still physically present; only the TTL hides it from reads.
    expect(entries.has('id')).toBe(true)
  })

  it('accepts a synchronous seam (plain return values)', async () => {
    const values = new Map<string, string>()
    const sync: SessionCache = {
      get: (key) => values.get(key),
      put: (key, value) => {
        values.set(key, value)
      },
      forget: (key) => {
        values.delete(key)
      },
    }
    const store = new CacheSessionStore(sync)
    await store.write('id', { ok: true })
    expect(await store.read('id')).toEqual({ ok: true })
    await store.destroy('id')
    expect(await store.read('id')).toBeNull()
  })

  it('supports the full manager lifecycle: start -> mutate -> persist -> reload -> expire', async () => {
    const { cache, clock } = fakeCache()
    const store = new CacheSessionStore(cache, { lifetimeSeconds: 120 })
    const manager = new SessionManager(store, { now: clock.now })

    const session = await manager.start()
    session.put('user', 'ada')
    session.flash('status', 'saved')
    await manager.save(session)

    const reloaded = await manager.start(session.getId())
    expect(reloaded.get('user')).toBe('ada')
    expect(reloaded.get('status')).toBe('saved') // flash survives exactly one reload
    await manager.save(reloaded)

    const third = await manager.start(session.getId())
    expect(third.get('user')).toBe('ada')
    expect(third.get('status')).toBeNull() // aged out on the second load

    clock.at += 121_000 // outlive the lifetime -> the next start gets a fresh empty bag
    const expired = await manager.start(session.getId())
    expect(expired.get('user')).toBeNull()
  })
})
