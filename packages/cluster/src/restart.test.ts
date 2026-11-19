import { describe, expect, it } from 'vitest'

import { ClusterCrashLoopError, RestartGuard } from './server'

describe('RestartGuard', () => {
  it('doubles the delay up to the cap', () => {
    let t = 0
    const guard = new RestartGuard(
      { baseDelayMs: 100, maxDelayMs: 350, maxRestarts: 10, windowMs: 60_000 },
      () => t,
    )
    expect([guard.next(), guard.next(), guard.next(), guard.next()]).toEqual([100, 200, 350, 350])
    t += 1
  })

  it('trips the circuit breaker with a clear error after maxRestarts in the window', () => {
    const t = 0
    const guard = new RestartGuard({ maxRestarts: 3, windowMs: 1000 }, () => t)
    guard.next()
    guard.next()
    guard.next()
    expect(() => guard.next()).toThrow(ClusterCrashLoopError)
    expect(() => guard.next()).toThrow(/giving up instead of restarting/)
  })

  it('forgets restarts that fall out of the window and resets the backoff', () => {
    let t = 0
    const guard = new RestartGuard({ baseDelayMs: 100, maxRestarts: 2, windowMs: 1000 }, () => t)
    expect(guard.next()).toBe(100)
    expect(guard.next()).toBe(200)
    t = 5000
    expect(guard.next()).toBe(100)
  })
})
