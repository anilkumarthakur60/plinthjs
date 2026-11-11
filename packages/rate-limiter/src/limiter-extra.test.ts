import { describe, expect, it, vi } from 'vitest'

import { GlobalLimit, Limit } from './limit'
import { RateLimiter } from './rate-limiter'

import type { ResponseCallback } from './limit'

/** A controllable fake clock so window expiry and delay math are deterministic. `at` is mutated. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/** A sample rejection builder for the {@link Limit.response} seam test (hoisted to satisfy lint). */
const sampleResponse: ResponseCallback<{ ip: string }, string> = (req, retryAfter) =>
  `blocked ${req?.ip ?? '?'} for ${retryAfter}s`

describe('rate-limiter extras', () => {
  describe('attempt - allows then blocks at max', () => {
    it('runs the callback while under the limit and blocks at the ceiling', async () => {
      const limiter = new RateLimiter()
      const callback = vi.fn(() => 'ran')
      expect(await limiter.attempt('k', 2, callback)).toBe('ran')
      expect(await limiter.attempt('k', 2, callback)).toBe('ran')
      expect(await limiter.attempt('k', 2, callback)).toBe(false)
      expect(callback).toHaveBeenCalledTimes(2)
    })

    it('does not record the blocked attempt', async () => {
      const limiter = new RateLimiter()
      await limiter.attempt('k', 1, () => 'ran')
      expect(await limiter.attempt('k', 1, () => 'nope')).toBe(false)
      expect(limiter.attempts('k')).toBe(1)
    })
  })

  describe('hit / attempts / remaining', () => {
    it('hit returns the running count and attempts mirrors it', () => {
      const limiter = new RateLimiter()
      expect(limiter.hit('k')).toBe(1)
      expect(limiter.hit('k')).toBe(2)
      expect(limiter.attempts('k')).toBe(2)
    })

    it('remaining counts down from the ceiling and floors at zero', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      expect(limiter.remaining('k', 3)).toBe(2)
      limiter.hit('k')
      limiter.hit('k')
      expect(limiter.remaining('k', 3)).toBe(0)
      expect(limiter.retriesLeft('k', 3)).toBe(0)
    })
  })

  describe('availableIn via fake clock', () => {
    it('reports the seconds left and counts down as the clock advances', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 90)
      expect(limiter.availableIn('k')).toBe(90)
      clock.at += 30_000
      expect(limiter.availableIn('k')).toBe(60)
    })

    it('returns zero once the window has elapsed', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 30)
      expect(limiter.availableIn('k')).toBe(30)
      clock.at += 30_000
      expect(limiter.availableIn('k')).toBe(0)
    })
  })

  describe('availableAt(delaySeconds) overload', () => {
    it('returns now plus the delay in epoch ms', () => {
      const clock = fakeClock(5_000_000)
      const limiter = new RateLimiter({ now: clock.now })
      expect(limiter.availableAt(10)).toBe(5_000_000 + 10_000)
      expect(limiter.availableAt(0)).toBe(5_000_000)
    })

    it('defaults the delay to zero (the current instant)', () => {
      const clock = fakeClock(7_000_000)
      const limiter = new RateLimiter({ now: clock.now })
      expect(limiter.availableAt()).toBe(7_000_000)
      clock.at += 1234
      expect(limiter.availableAt()).toBe(7_001_234)
    })

    it('still resolves a string key to its reset instant (existing overload preserved)', () => {
      const clock = fakeClock(9_000_000)
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 30)
      expect(limiter.availableAt('k')).toBe(9_000_000 + 30_000)
      expect(limiter.availableAt('missing')).toBe(9_000_000)
    })
  })

  describe('resetAttempts / clear', () => {
    it('resetAttempts zeroes the count', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      limiter.resetAttempts('k')
      expect(limiter.attempts('k')).toBe(0)
      expect(limiter.tooManyAttempts('k', 1)).toBe(false)
    })

    it('clear wipes attempts and lockout, and a later hit opens a fresh window', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      limiter.hit('k', 60)
      clock.at += 10_000
      limiter.clear('k')
      expect(limiter.attempts('k')).toBe(0)
      expect(limiter.hit('k', 60)).toBe(1)
      expect(limiter.availableIn('k')).toBe(60)
    })
  })

  describe('named limiters - for() / limiter()', () => {
    it('registers a resolver and resolves it to its Limit', () => {
      const limiter = new RateLimiter()
      const returned = limiter.for('login', () => Limit.perMinute(5))
      expect(returned).toBe(limiter)
      expect(limiter.limiter('login')?.maxAttempts).toBe(5)
    })

    it('forwards the payload and returns undefined for an unknown name', () => {
      const limiter = new RateLimiter()
      limiter.for<{ vip: boolean }>('api', (req) =>
        req?.vip ? Limit.perMinute(1000) : Limit.perMinute(60),
      )
      expect(limiter.limiter('api', { vip: true })?.maxAttempts).toBe(1000)
      expect(limiter.limiter('api', { vip: false })?.maxAttempts).toBe(60)
      expect(limiter.limiter('missing')).toBeUndefined()
    })

    it('resolves an array-returning resolver via limiters() and the first via limiter()', () => {
      const limiter = new RateLimiter()
      limiter.for('layered', () => [Limit.perMinute(10), Limit.perDay(100)])
      const all = limiter.limiters('layered')
      expect(all).toHaveLength(2)
      expect(all[1]?.decaySeconds).toBe(86_400)
      expect(limiter.limiter('layered')?.maxAttempts).toBe(10)
    })

    it('limiters() wraps a single Limit and yields [] for an unknown name', () => {
      const limiter = new RateLimiter()
      limiter.for('one', () => Limit.perHour(7))
      expect(limiter.limiters('one')).toHaveLength(1)
      expect(limiter.limiters('nope')).toStrictEqual([])
    })
  })

  describe('Limit factories + by/response', () => {
    it('perMinute / perHour / perDay build the expected windows', () => {
      expect(Limit.perMinute(30).decaySeconds).toBe(60)
      expect(Limit.perMinute(30).maxAttempts).toBe(30)
      expect(Limit.perHour(100).decaySeconds).toBe(3600)
      expect(Limit.perDay(500).decaySeconds).toBe(86_400)
    })

    it('none() is unlimited and is a keyless GlobalLimit', () => {
      const none = Limit.none()
      expect(none.maxAttempts).toBe(Number.POSITIVE_INFINITY)
      expect(none).toBeInstanceOf(GlobalLimit)
      expect(none.key).toBe('')
    })

    it('by() sets the throttle key fluently and returns the same instance', () => {
      const limit = Limit.perMinute(5)
      const returned = limit.by('user:42')
      expect(returned).toBe(limit)
      expect(limit.key).toBe('user:42')
    })

    it('response() stores a rejection callback fluently and returns the same instance', () => {
      const limit = Limit.perMinute(5)
      const returned = limit.response(sampleResponse as ResponseCallback)
      expect(returned).toBe(limit)
      expect(limit.responseCallback).toBe(sampleResponse)
    })

    it('a freshly built Limit has no key and no response callback by default', () => {
      const limit = Limit.perMinute(5)
      expect(limit.key).toBe('')
      expect(limit.responseCallback).toBeUndefined()
    })
  })

  describe('GlobalLimit', () => {
    it('extends Limit and carries the count/window with an empty key', () => {
      const limit = new GlobalLimit(50, 120)
      expect(limit).toBeInstanceOf(Limit)
      expect(limit.maxAttempts).toBe(50)
      expect(limit.decaySeconds).toBe(120)
      expect(limit.key).toBe('')
    })

    it('defaults its decay window to one minute', () => {
      expect(new GlobalLimit(10).decaySeconds).toBe(60)
    })
  })
})
