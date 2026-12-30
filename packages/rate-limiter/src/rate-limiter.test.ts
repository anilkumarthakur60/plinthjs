import { describe, expect, it, vi } from 'vitest'

import { Limit } from './limit'
import { RateLimiter } from './rate-limiter'
import { throttleUsing } from './throttle'

/** A controllable fake clock so window expiry is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

describe('RateLimiter', () => {
  describe('hit / attempts', () => {
    it('starts at zero attempts for an unknown key', () => {
      const limiter = new RateLimiter()
      expect(limiter.attempts('k')).toBe(0)
    })

    it('hit returns the new running count', () => {
      const limiter = new RateLimiter()
      expect(limiter.hit('k')).toBe(1)
      expect(limiter.hit('k')).toBe(2)
      expect(limiter.hit('k')).toBe(3)
    })

    it('attempts reflects the recorded hits', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      expect(limiter.attempts('k')).toBe(2)
    })

    it('tracks distinct keys independently', () => {
      const limiter = new RateLimiter()
      limiter.hit('a')
      limiter.hit('a')
      limiter.hit('b')
      expect(limiter.attempts('a')).toBe(2)
      expect(limiter.attempts('b')).toBe(1)
    })

    it('keeps the original window expiry across hits (does not extend on each hit)', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      const firstAvailableAt = limiter.availableAt('k')
      clock.at += 30_000
      limiter.hit('k', 60)
      expect(limiter.availableAt('k')).toBe(firstAvailableAt)
    })
  })

  describe('tooManyAttempts', () => {
    it('is false below the ceiling', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      expect(limiter.tooManyAttempts('k', 3)).toBe(false)
    })

    it('is true once attempts reach the ceiling', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      limiter.hit('k')
      expect(limiter.tooManyAttempts('k', 3)).toBe(true)
    })

    it('is true when attempts exceed the ceiling', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      limiter.hit('k')
      limiter.hit('k')
      expect(limiter.tooManyAttempts('k', 3)).toBe(true)
    })

    it('is false for an unknown key', () => {
      const limiter = new RateLimiter()
      expect(limiter.tooManyAttempts('k', 1)).toBe(false)
    })
  })

  describe('remaining / retriesLeft', () => {
    it('reports the full allowance for an unknown key', () => {
      const limiter = new RateLimiter()
      expect(limiter.remaining('k', 5)).toBe(5)
    })

    it('decreases as attempts accrue', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      expect(limiter.remaining('k', 5)).toBe(3)
    })

    it('never goes negative once over the limit', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      limiter.hit('k')
      expect(limiter.remaining('k', 2)).toBe(0)
    })

    it('retriesLeft is an alias of remaining', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      expect(limiter.retriesLeft('k', 5)).toBe(limiter.remaining('k', 5))
    })
  })

  describe('window expiry (injected clock)', () => {
    it('resets attempts to zero once the window elapses on the next read', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      limiter.hit('k', 60)
      expect(limiter.attempts('k')).toBe(2)
      clock.at += 60_000
      expect(limiter.attempts('k')).toBe(0)
    })

    it('keeps attempts while still inside the window', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      clock.at += 59_000
      expect(limiter.attempts('k')).toBe(1)
    })

    it('starts a fresh window on the next hit after expiry', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      limiter.hit('k', 60)
      clock.at += 60_000
      expect(limiter.hit('k', 60)).toBe(1)
    })

    it('clears lockout once the window elapses', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      limiter.hit('k', 60)
      expect(limiter.tooManyAttempts('k', 2)).toBe(true)
      clock.at += 60_000
      expect(limiter.tooManyAttempts('k', 2)).toBe(false)
    })

    it('treats the exact expiry instant as elapsed', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 10)
      clock.at += 10_000
      expect(limiter.attempts('k')).toBe(0)
    })
  })

  describe('availableIn / availableAt', () => {
    it('counts down the seconds until the window resets', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      expect(limiter.availableIn('k')).toBe(60)
      clock.at += 20_000
      expect(limiter.availableIn('k')).toBe(40)
    })

    it('rounds a partial second up', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      clock.at += 59_500
      expect(limiter.availableIn('k')).toBe(1)
    })

    it('returns zero for an unknown key', () => {
      const limiter = new RateLimiter()
      expect(limiter.availableIn('k')).toBe(0)
    })

    it('returns zero once the window has elapsed', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      clock.at += 60_000
      expect(limiter.availableIn('k')).toBe(0)
    })

    it('availableAt is the absolute reset instant', () => {
      const clock = fakeClock(2_000_000)
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 30)
      expect(limiter.availableAt('k')).toBe(2_000_000 + 30_000)
    })

    it('availableAt falls back to the current time for an unknown key', () => {
      const clock = fakeClock(2_000_000)
      const limiter = new RateLimiter({ now: clock.now })
      expect(limiter.availableAt('k')).toBe(2_000_000)
    })
  })

  describe('resetAttempts / clear', () => {
    it('resetAttempts zeroes the count', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      limiter.resetAttempts('k')
      expect(limiter.attempts('k')).toBe(0)
    })

    it('clear zeroes the count and lockout', () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      limiter.clear('k')
      expect(limiter.attempts('k')).toBe(0)
      expect(limiter.tooManyAttempts('k', 2)).toBe(false)
    })

    it('clearing an unknown key is a no-op', () => {
      const limiter = new RateLimiter()
      expect(() => limiter.clear('missing')).not.toThrow()
      expect(limiter.attempts('missing')).toBe(0)
    })

    it('a hit after clear opens a fresh window', () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      limiter.hit('k', 60)
      clock.at += 10_000
      limiter.clear('k')
      expect(limiter.hit('k', 60)).toBe(1)
      expect(limiter.availableIn('k')).toBe(60)
    })
  })

  describe('attempt', () => {
    it('runs the callback and returns its result while under the limit', async () => {
      const limiter = new RateLimiter()
      const result = await limiter.attempt('k', 3, () => 'done')
      expect(result).toBe('done')
    })

    it('records a hit when it runs the callback', async () => {
      const limiter = new RateLimiter()
      await limiter.attempt('k', 3, () => 'done')
      expect(limiter.attempts('k')).toBe(1)
    })

    it('awaits an async callback', async () => {
      const limiter = new RateLimiter()
      const result = await limiter.attempt('k', 3, async () => 42)
      expect(result).toBe(42)
    })

    it('returns false and skips the callback once over the limit', async () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      const callback = vi.fn(() => 'should-not-run')
      expect(await limiter.attempt('k', 2, callback)).toBe(false)
      expect(callback).not.toHaveBeenCalled()
    })

    it('does not record an attempt when blocked', async () => {
      const limiter = new RateLimiter()
      limiter.hit('k')
      limiter.hit('k')
      await limiter.attempt('k', 2, () => 'x')
      expect(limiter.attempts('k')).toBe(2)
    })

    it('uses the supplied decaySeconds for the window', async () => {
      const clock = fakeClock()
      const limiter = new RateLimiter({ now: clock.now })
      await limiter.attempt('k', 3, () => 'done', 120)
      expect(limiter.availableIn('k')).toBe(120)
    })

    it('allows exactly maxAttempts runs then blocks', async () => {
      const limiter = new RateLimiter()
      const callback = vi.fn(() => 'ok')
      expect(await limiter.attempt('k', 2, callback)).toBe('ok')
      expect(await limiter.attempt('k', 2, callback)).toBe('ok')
      expect(await limiter.attempt('k', 2, callback)).toBe(false)
      expect(callback).toHaveBeenCalledTimes(2)
    })
  })

  describe('named limiters (for / limiter)', () => {
    it('resolves a registered limiter to its Limit', () => {
      const limiter = new RateLimiter()
      limiter.for('uploads', () => Limit.perHour(100))
      const limit = limiter.limiter('uploads')
      expect(limit?.maxAttempts).toBe(100)
      expect(limit?.decaySeconds).toBe(3600)
    })

    it('returns undefined for an unregistered name', () => {
      const limiter = new RateLimiter()
      expect(limiter.limiter('missing')).toBeUndefined()
    })

    it('for returns the limiter for chaining', () => {
      const limiter = new RateLimiter()
      const returned = limiter.for('a', () => Limit.perMinute(1))
      expect(returned).toBe(limiter)
    })

    it('forwards the payload to the resolver', () => {
      const limiter = new RateLimiter()
      limiter.for<{ vip: boolean }>('api', (req) =>
        req?.vip ? Limit.perMinute(1000) : Limit.perMinute(60),
      )
      expect(limiter.limiter('api', { vip: true })?.maxAttempts).toBe(1000)
      expect(limiter.limiter('api', { vip: false })?.maxAttempts).toBe(60)
    })

    it('a later registration overrides an earlier one for the same name', () => {
      const limiter = new RateLimiter()
      limiter.for('x', () => Limit.perMinute(10))
      limiter.for('x', () => Limit.perMinute(20))
      expect(limiter.limiter('x')?.maxAttempts).toBe(20)
    })

    it('drives hit/tooManyAttempts off a resolved Limit', () => {
      const limiter = new RateLimiter()
      limiter.for('login', () => Limit.perMinute(2))
      const limit = limiter.limiter('login')
      const max = limit?.maxAttempts ?? 0
      limiter.hit('login|ip', limit?.decaySeconds)
      limiter.hit('login|ip', limit?.decaySeconds)
      expect(limiter.tooManyAttempts('login|ip', max)).toBe(true)
    })
  })

  describe('default clock', () => {
    it('uses the system clock when no now is injected', () => {
      const limiter = new RateLimiter()
      limiter.hit('k', 60)
      // A freshly opened 60s window is available in (0, 60].
      const left = limiter.availableIn('k')
      expect(left).toBeGreaterThan(0)
      expect(left).toBeLessThanOrEqual(60)
    })
  })
})

describe('named limiter enforcement', () => {
  it('consume enforces Limit.by keys, layered limits and Limit.response', () => {
    let t = 0
    const limiter = new RateLimiter({ now: () => t })
    limiter.for('api', (req) => {
      const who = (req as { ip: string }).ip
      return [
        Limit.perMinute(2)
          .by(who)
          .response((_p, retry) => `slow down ${String(retry)}`),
      ]
    })
    const check = throttleUsing(limiter, 'api')
    expect(check({ ip: 'a' })).toMatchObject({ allowed: true, remaining: 1, maxAttempts: 2 })
    expect(check({ ip: 'a' }).remaining).toBe(0)
    const blocked = check({ ip: 'a' })
    expect(blocked).toMatchObject({ allowed: false, retryAfter: 60, response: 'slow down 60' })
    // a different key has its own window
    expect(check({ ip: 'b' }).allowed).toBe(true)
    t = 61_000
    expect(check({ ip: 'a' }).allowed).toBe(true)
  })

  it('an unregistered name allows everything', () => {
    expect(new RateLimiter().consume('missing').allowed).toBe(true)
  })

  it('flush forgets every key', () => {
    const limiter = new RateLimiter()
    limiter.hit('a')
    limiter.hit('b')
    limiter.flush()
    expect([limiter.attempts('a'), limiter.attempts('b')]).toEqual([0, 0])
  })

  it('hit with a different decaySeconds on a live window throws', () => {
    const limiter = new RateLimiter({ now: () => 0 })
    limiter.hit('k', 60)
    expect(() => limiter.hit('k', 3600)).toThrow(RangeError)
    limiter.resetAttempts('k')
    expect(limiter.hit('k', 3600)).toBe(1)
  })
})
