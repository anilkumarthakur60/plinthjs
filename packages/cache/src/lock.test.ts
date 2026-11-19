import { describe, expect, it, vi } from 'vitest'

import { ArrayLock, LockTimeoutError } from './lock'
import { ArrayStore } from './store'

/** A controllable fake clock so blocking acquisition is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/**
 * An injected `sleep` that, instead of waiting, advances the supplied fake clock by the requested
 * milliseconds. This makes blocking-lock retries deterministic - no wall-clock time passes.
 */
function advancingSleep(clock: { at: number }): (ms: number) => Promise<void> {
  return async (ms: number) => {
    clock.at += ms
  }
}

describe('ArrayLock', () => {
  describe('acquire / release', () => {
    it('acquires a free lock', async () => {
      const lock = new ArrayLock(new ArrayStore(), 'l')
      expect(await lock.acquire()).toBe(true)
    })

    it('a second acquire on the same key fails (contention)', async () => {
      const store = new ArrayStore()
      const a = new ArrayLock(store, 'l')
      const b = new ArrayLock(store, 'l')
      expect(await a.acquire()).toBe(true)
      expect(await b.acquire()).toBe(false)
    })

    it('release frees the lock for another holder', async () => {
      const store = new ArrayStore()
      const a = new ArrayLock(store, 'l')
      const b = new ArrayLock(store, 'l')
      await a.acquire()
      await a.release()
      expect(await b.acquire()).toBe(true)
    })

    it('locks with different names do not contend', async () => {
      const store = new ArrayStore()
      const a = new ArrayLock(store, 'one')
      const b = new ArrayLock(store, 'two')
      expect(await a.acquire()).toBe(true)
      expect(await b.acquire()).toBe(true)
    })

    it('auto-expires after its TTL so a waiter can then acquire (injected clock)', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      const a = new ArrayLock(store, 'l', 10, { now: clock.now })
      const b = new ArrayLock(store, 'l', 10, { now: clock.now })
      expect(await a.acquire()).toBe(true)
      expect(await b.acquire()).toBe(false)
      clock.at += 10_000
      expect(await b.acquire()).toBe(true)
    })

    it('release is safe to call when not held (no throw)', async () => {
      const lock = new ArrayLock(new ArrayStore(), 'l')
      await expect(lock.release()).resolves.toBe(false)
    })
  })

  describe('get', () => {
    it('runs the callback while held and releases afterwards', async () => {
      const store = new ArrayStore()
      const lock = new ArrayLock(store, 'l')
      const result = await lock.get(async () => 'work-done')
      expect(result).toBe('work-done')
      // Released afterwards: a fresh lock on the same key can acquire.
      expect(await new ArrayLock(store, 'l').acquire()).toBe(true)
    })

    it('returns true when acquired without a callback (lock stays held)', async () => {
      const store = new ArrayStore()
      const lock = new ArrayLock(store, 'l')
      expect(await lock.get()).toBe(true)
      expect(await new ArrayLock(store, 'l').acquire()).toBe(false)
    })

    it('returns false and skips the callback when the lock is taken', async () => {
      const store = new ArrayStore()
      await new ArrayLock(store, 'l').acquire()
      const lock = new ArrayLock(store, 'l')
      const callback = vi.fn(async () => 'should-not-run')
      expect(await lock.get(callback)).toBe(false)
      expect(callback).not.toHaveBeenCalled()
    })

    it('releases the lock even when the callback throws', async () => {
      const store = new ArrayStore()
      const lock = new ArrayLock(store, 'l')
      await expect(
        lock.get(async () => {
          throw new Error('boom')
        }),
      ).rejects.toThrow('boom')
      expect(await new ArrayLock(store, 'l').acquire()).toBe(true)
    })
  })

  describe('block', () => {
    it('acquires immediately when the lock is free without sleeping', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      const sleep = vi.fn(advancingSleep(clock))
      const lock = new ArrayLock(store, 'l', undefined, { now: clock.now, sleep })
      expect(await lock.block(5, async () => 'done')).toBe('done')
      expect(sleep).not.toHaveBeenCalled()
    })

    it('returns true when acquired without a callback', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      const lock = new ArrayLock(store, 'l', undefined, {
        now: clock.now,
        sleep: advancingSleep(clock),
      })
      expect(await lock.block(5)).toBe(true)
    })

    it('retries until a TTL-locked key frees, then acquires (injected clock + sleep)', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      // Holder auto-expires after 1s.
      await new ArrayLock(store, 'l', 1, { now: clock.now }).acquire()

      const sleep = vi.fn(advancingSleep(clock))
      const waiter = new ArrayLock(store, 'l', undefined, {
        now: clock.now,
        retryAfterMs: 250,
        sleep,
      })
      expect(await waiter.block(5, async () => 'acquired')).toBe('acquired')
      // 1000ms / 250ms = 4 retries before the holder's TTL elapses.
      expect(sleep).toHaveBeenCalledTimes(4)
    })

    it('throws LockTimeoutError when the deadline passes (injected clock + sleep)', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      // Permanent holder - never frees.
      await new ArrayLock(store, 'l', undefined, { now: clock.now }).acquire()

      const sleep = vi.fn(advancingSleep(clock))
      const waiter = new ArrayLock(store, 'l', undefined, {
        now: clock.now,
        retryAfterMs: 250,
        sleep,
      })
      await expect(waiter.block(1)).rejects.toBeInstanceOf(LockTimeoutError)
      // 1000ms deadline / 250ms retries = 4 sleeps before the deadline is hit.
      expect(sleep).toHaveBeenCalledTimes(4)
    })

    it('LockTimeoutError names the lock and timeout', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      await new ArrayLock(store, 'reports', undefined, { now: clock.now }).acquire()
      const waiter = new ArrayLock(store, 'reports', undefined, {
        now: clock.now,
        retryAfterMs: 100,
        sleep: advancingSleep(clock),
      })
      await expect(waiter.block(2)).rejects.toThrow(/lock \[reports\]/)
    })

    it('releases the lock after a throwing callback under block', async () => {
      const clock = fakeClock()
      const store = new ArrayStore({ now: clock.now })
      const lock = new ArrayLock(store, 'l', undefined, {
        now: clock.now,
        sleep: advancingSleep(clock),
      })
      await expect(
        lock.block(5, async () => {
          throw new Error('boom')
        }),
      ).rejects.toThrow('boom')
      expect(await new ArrayLock(store, 'l').acquire()).toBe(true)
    })
  })
})

describe('ArrayLock owner tokens', () => {
  it('an expired holder cannot release the lock a new holder took', async () => {
    let t = 0
    const store = new ArrayStore({ now: () => t })
    const a = new ArrayLock(store, 'job', 10)
    const b = new ArrayLock(store, 'job', 10)
    expect(await a.acquire()).toBe(true)
    t = 11_000
    expect(await b.acquire()).toBe(true)
    expect(await a.release()).toBe(false)
    expect(await store.has('job')).toBe(true)
    expect(await b.release()).toBe(true)
    expect(await store.has('job')).toBe(false)
  })

  it('forceRelease frees the lock whoever holds it', async () => {
    const store = new ArrayStore()
    const a = new ArrayLock(store, 'job')
    const b = new ArrayLock(store, 'job')
    await a.acquire()
    await b.forceRelease()
    expect(await store.has('job')).toBe(false)
  })

  it('a restored owner token can release', async () => {
    const store = new ArrayStore()
    const a = new ArrayLock(store, 'job')
    await a.acquire()
    const restored = new ArrayLock(store, 'job', undefined, { owner: a.owner() })
    expect(await restored.release()).toBe(true)
  })
})
