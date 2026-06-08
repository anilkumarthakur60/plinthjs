import { describe, expect, it, vi } from 'vitest'

import { Repository } from './repository'
import { ArrayStore } from './store'

/** A controllable fake clock so expiry is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/** A repository over a fresh array store sharing one injected clock. */
function makeRepo(now?: () => number): Repository {
  const store = new ArrayStore(now === undefined ? {} : { now })
  return new Repository(store, now === undefined ? {} : { now })
}

describe('Repository', () => {
  describe('store forwarding', () => {
    it('put/get round-trips', async () => {
      const repo = makeRepo()
      expect(await repo.put('k', 'v')).toBe(true)
      expect(await repo.get('k')).toBe('v')
    })

    it('get returns null on a miss', async () => {
      const repo = makeRepo()
      expect(await repo.get('missing')).toBeNull()
    })

    it('add only writes when absent', async () => {
      const repo = makeRepo()
      expect(await repo.add('k', 1)).toBe(true)
      expect(await repo.add('k', 2)).toBe(false)
      expect(await repo.get('k')).toBe(1)
    })

    it('forever survives a large clock advance', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      await repo.forever('k', 'v')
      clock.at += 10 ** 12
      expect(await repo.get('k')).toBe('v')
    })

    it('forget and flush clear values', async () => {
      const repo = makeRepo()
      await repo.put('a', 1)
      await repo.put('b', 2)
      expect(await repo.forget('a')).toBe(true)
      expect(await repo.has('a')).toBe(false)
      await repo.flush()
      expect(await repo.has('b')).toBe(false)
    })

    it('has reflects presence', async () => {
      const repo = makeRepo()
      expect(await repo.has('k')).toBe(false)
      await repo.put('k', 1)
      expect(await repo.has('k')).toBe(true)
    })

    it('increment and decrement forward to the store', async () => {
      const repo = makeRepo()
      expect(await repo.increment('n', 3)).toBe(3)
      expect(await repo.decrement('n')).toBe(2)
    })

    it('put honours TTL through the repository (injected clock)', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      await repo.put('k', 'v', 10)
      clock.at += 10_000
      expect(await repo.get('k')).toBeNull()
    })
  })

  describe('remember', () => {
    it('computes on a miss then caches (callback runs once)', async () => {
      const repo = makeRepo()
      const callback = vi.fn(async () => 'computed')
      expect(await repo.remember('k', 60, callback)).toBe('computed')
      expect(await repo.remember('k', 60, callback)).toBe('computed')
      expect(callback).toHaveBeenCalledTimes(1)
    })

    it('returns the cached value without invoking the callback on a hit', async () => {
      const repo = makeRepo()
      await repo.put('k', 'pre-existing', 60)
      const callback = vi.fn(async () => 'computed')
      expect(await repo.remember('k', 60, callback)).toBe('pre-existing')
      expect(callback).not.toHaveBeenCalled()
    })

    it('recomputes after the cached entry expires (injected clock)', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      let calls = 0
      const callback = async () => {
        calls += 1
        return `value-${calls}`
      }
      expect(await repo.remember('k', 30, callback)).toBe('value-1')
      clock.at += 29_999
      expect(await repo.remember('k', 30, callback)).toBe('value-1') // still cached
      clock.at += 1 // entry now expired
      expect(await repo.remember('k', 30, callback)).toBe('value-2')
      expect(calls).toBe(2)
    })

    it('supports a synchronous callback', async () => {
      const repo = makeRepo()
      expect(await repo.remember('k', 60, () => 'sync')).toBe('sync')
    })

    it('caches falsy values so the callback is not re-run', async () => {
      const repo = makeRepo()
      const callback = vi.fn(async () => 0)
      expect(await repo.remember('k', 60, callback)).toBe(0)
      expect(await repo.remember('k', 60, callback)).toBe(0)
      expect(callback).toHaveBeenCalledTimes(1)
    })
  })

  describe('rememberForever', () => {
    it('computes once then caches for an unbounded time (injected clock)', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      const callback = vi.fn(async () => 'forever')
      expect(await repo.rememberForever('k', callback)).toBe('forever')
      clock.at += 10 ** 12
      expect(await repo.rememberForever('k', callback)).toBe('forever')
      expect(callback).toHaveBeenCalledTimes(1)
    })
  })

  describe('missing', () => {
    it('is true for an absent key and false once it is present', async () => {
      const repo = makeRepo()
      expect(await repo.missing('k')).toBe(true)
      await repo.put('k', 1)
      expect(await repo.missing('k')).toBe(false)
    })

    it('is the inverse of has after expiry (injected clock)', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      await repo.put('k', 'v', 10)
      expect(await repo.missing('k')).toBe(false)
      clock.at += 10_000
      expect(await repo.missing('k')).toBe(true)
      expect(await repo.has('k')).toBe(false)
    })
  })

  describe('sear', () => {
    it('computes once then caches like rememberForever (injected clock)', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      const callback = vi.fn(async () => 'seared')
      expect(await repo.sear('k', callback)).toBe('seared')
      clock.at += 10 ** 12
      expect(await repo.sear('k', callback)).toBe('seared')
      expect(callback).toHaveBeenCalledTimes(1)
    })

    it('returns a pre-existing value without invoking the callback', async () => {
      const repo = makeRepo()
      await repo.forever('k', 'pre-existing')
      const callback = vi.fn(async () => 'fresh')
      expect(await repo.sear('k', callback)).toBe('pre-existing')
      expect(callback).not.toHaveBeenCalled()
    })
  })

  describe('putMany / many', () => {
    it('putMany writes every pair and reports success', async () => {
      const repo = makeRepo()
      expect(await repo.putMany({ a: 1, b: 2, c: 3 })).toBe(true)
      expect(await repo.get('a')).toBe(1)
      expect(await repo.get('b')).toBe(2)
      expect(await repo.get('c')).toBe(3)
    })

    it('many returns a record with null for any miss', async () => {
      const repo = makeRepo()
      await repo.putMany({ a: 1, b: 2 })
      expect(await repo.many(['a', 'b', 'missing'])).toEqual({ a: 1, b: 2, missing: null })
    })

    it('getMany is an alias of many', async () => {
      const repo = makeRepo()
      await repo.putMany({ a: 1 })
      expect(await repo.getMany(['a', 'nope'])).toEqual({ a: 1, nope: null })
    })

    it('putMany honours a shared TTL through the injected clock', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      await repo.putMany({ a: 1, b: 2 }, 10)
      clock.at += 9999
      expect(await repo.many(['a', 'b'])).toEqual({ a: 1, b: 2 })
      clock.at += 1
      expect(await repo.many(['a', 'b'])).toEqual({ a: null, b: null })
    })

    it('putMany with no entries is a no-op that still succeeds', async () => {
      const repo = makeRepo()
      expect(await repo.putMany({})).toBe(true)
    })
  })

  describe('pull', () => {
    it('returns the value and removes the key', async () => {
      const repo = makeRepo()
      await repo.put('k', 'v')
      expect(await repo.pull('k')).toBe('v')
      expect(await repo.has('k')).toBe(false)
    })

    it('returns null for a missing key', async () => {
      const repo = makeRepo()
      expect(await repo.pull('missing')).toBeNull()
    })

    it('returns the supplied default for a missing key', async () => {
      const repo = makeRepo()
      expect(await repo.pull('missing', 'fallback')).toBe('fallback')
    })

    it('returns the stored value (not the default) when present, then removes it', async () => {
      const repo = makeRepo()
      await repo.put('k', 'stored')
      expect(await repo.pull('k', 'fallback')).toBe('stored')
      expect(await repo.has('k')).toBe(false)
    })
  })

  it('lock returns a Lock bound to the same store', async () => {
    const store = new ArrayStore()
    const repo = new Repository(store)
    const lock = repo.lock('jobs')
    expect(await lock.acquire()).toBe(true)
    // The lock key now occupies the shared store, so a second lock cannot acquire.
    expect(await repo.lock('jobs').acquire()).toBe(false)
    await lock.release()
    expect(await repo.lock('jobs').acquire()).toBe(true)
  })
})
