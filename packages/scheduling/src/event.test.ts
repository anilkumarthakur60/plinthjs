import { describe, expect, it } from 'vitest'

import { Event, Weekday } from './event'
import { InMemoryLockStore } from './lock'

/** A fixed UTC instant builder so every assertion is deterministic. */
function at(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0))
}

/** A promise plus its resolver, so a test can hold a callback open and release it by hand. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('Event construction', () => {
  it('defaults to every minute', () => {
    const event = new Event(() => {})
    expect(event.expression).toBe('* * * * *')
    expect(event.isDue(at(2026, 6, 4, 3, 17))).toBe(true)
  })

  it('accepts a starting expression', () => {
    const event = new Event(() => {}, '0 0 * * *')
    expect(event.expression).toBe('0 0 * * *')
  })

  it('stores no description by default', () => {
    const event = new Event(() => {})
    expect(event.description).toBeNull()
  })

  it('attaches a description via named()', () => {
    const event = new Event(() => {}).named('cleanup')
    expect(event.description).toBe('cleanup')
  })
})

describe('Event cadence helpers', () => {
  it('everyMinute()', () => {
    expect(new Event(() => {}).hourly().everyMinute().expression).toBe('* * * * *')
  })

  it('everyFiveMinutes()', () => {
    const event = new Event(() => {}).everyFiveMinutes()
    expect(event.expression).toBe('*/5 * * * *')
    expect(event.isDue(at(2026, 6, 4, 0, 5))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 0, 6))).toBe(false)
  })

  it('everyTenMinutes()', () => {
    expect(new Event(() => {}).everyTenMinutes().expression).toBe('*/10 * * * *')
  })

  it('everyThirtyMinutes()', () => {
    const event = new Event(() => {}).everyThirtyMinutes()
    expect(event.expression).toBe('*/30 * * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 30))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 15))).toBe(false)
  })

  it('hourly()', () => {
    const event = new Event(() => {}).hourly()
    expect(event.expression).toBe('0 * * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 1))).toBe(false)
  })

  it('hourlyAt(min)', () => {
    const event = new Event(() => {}).hourlyAt(17)
    expect(event.expression).toBe('17 * * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 17))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 0))).toBe(false)
  })

  it('hourlyAt rejects an out-of-range minute', () => {
    expect(() => new Event(() => {}).hourlyAt(60)).toThrow(/must be 0-59/)
  })

  it('daily()', () => {
    const event = new Event(() => {}).daily()
    expect(event.expression).toBe('0 0 * * *')
    expect(event.isDue(at(2026, 6, 4, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 0, 1))).toBe(false)
  })

  it('dailyAt("HH:MM")', () => {
    const event = new Event(() => {}).dailyAt('13:30')
    expect(event.expression).toBe('30 13 * * *')
    expect(event.isDue(at(2026, 6, 4, 13, 30))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 13, 31))).toBe(false)
    expect(event.isDue(at(2026, 6, 4, 14, 30))).toBe(false)
  })

  it('dailyAt handles a single-digit hour', () => {
    const event = new Event(() => {}).dailyAt('9:05')
    expect(event.expression).toBe('5 9 * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 5))).toBe(true)
  })

  it('dailyAt rejects a malformed time', () => {
    expect(() => new Event(() => {}).dailyAt('1330')).toThrow(/expected "HH:MM"/)
  })

  it('dailyAt rejects an out-of-range hour', () => {
    expect(() => new Event(() => {}).dailyAt('25:00')).toThrow(/hour must be 0-23/)
  })

  it('weekly()', () => {
    const event = new Event(() => {}).weekly()
    expect(event.expression).toBe('0 0 * * 0')
    // 2026-06-07 is a Sunday.
    expect(event.isDue(at(2026, 6, 7, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 0, 0))).toBe(false)
  })

  it('weeklyOn(day, "HH:MM")', () => {
    const event = new Event(() => {}).weeklyOn(Weekday.Thursday, '08:15')
    expect(event.expression).toBe('15 8 * * 4')
    // 2026-06-04 is a Thursday.
    expect(event.isDue(at(2026, 6, 4, 8, 15))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 8, 16))).toBe(false)
    // 2026-06-05 is a Friday.
    expect(event.isDue(at(2026, 6, 5, 8, 15))).toBe(false)
  })

  it('weeklyOn defaults to midnight', () => {
    const event = new Event(() => {}).weeklyOn(Weekday.Monday)
    expect(event.expression).toBe('0 0 * * 1')
  })

  it('weeklyOn rejects an out-of-range day', () => {
    expect(() => new Event(() => {}).weeklyOn(7)).toThrow(/must be 0-6/)
  })

  it('monthly()', () => {
    const event = new Event(() => {}).monthly()
    expect(event.expression).toBe('0 0 1 * *')
    expect(event.isDue(at(2026, 6, 1, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 2, 0, 0))).toBe(false)
  })

  it('cron(expr) sets an explicit expression', () => {
    const event = new Event(() => {}).cron('*/15 9-17 * * 1-5')
    expect(event.expression).toBe('*/15 9-17 * * 1-5')
  })

  it('cadence helpers are chainable and the last one wins', () => {
    const event = new Event(() => {}).daily().hourly().everyFiveMinutes()
    expect(event.expression).toBe('*/5 * * * *')
  })

  it('Weekday constants map to cron day-of-week numbers', () => {
    expect(Weekday.Sunday).toBe(0)
    expect(Weekday.Saturday).toBe(6)
  })
})

describe('Event running', () => {
  it('invokes a synchronous callback and returns its value', async () => {
    const event = new Event(() => 42)
    expect(await event.run()).toBe(42)
  })

  it('awaits an async callback', async () => {
    let ran = false
    const event = new Event(async () => {
      ran = true
      return 'ok'
    })
    expect(await event.run()).toBe('ok')
    expect(ran).toBe(true)
  })

  it('nextRunDate delegates to the expression', () => {
    const event = new Event(() => {}).dailyAt('00:00')
    const next = event.nextRunDate(at(2026, 6, 4, 12, 0))
    expect(next.getTime()).toBe(at(2026, 6, 5, 0, 0).getTime())
  })
})

describe('Event lifecycle hooks', () => {
  it('runs before hooks, the callback, onSuccess, then after hooks in order', async () => {
    const order: string[] = []
    const event = new Event(() => {
      order.push('callback')
    })
      .before(() => {
        order.push('before')
      })
      .onSuccess(() => {
        order.push('success')
      })
      .after(() => {
        order.push('after')
      })

    await event.run()
    expect(order).toEqual(['before', 'callback', 'success', 'after'])
  })

  it('does not fire onSuccess when the callback throws', async () => {
    const order: string[] = []
    const event = new Event(() => {
      order.push('callback')
      throw new Error('boom')
    })
      .onSuccess(() => order.push('success'))
      .onFailure(() => order.push('failure'))

    await expect(event.run()).rejects.toThrow('boom')
    expect(order).toEqual(['callback', 'failure'])
  })

  it('runs onFailure with the thrown error, then after hooks, then re-throws', async () => {
    const order: string[] = []
    const failure = new Error('kaboom')
    let received: unknown
    const event = new Event(() => {
      throw failure
    })
      .before(() => order.push('before'))
      .onFailure((error) => {
        received = error
        order.push('failure')
      })
      .after(() => order.push('after'))

    await expect(event.run()).rejects.toBe(failure)
    expect(order).toEqual(['before', 'failure', 'after'])
    expect(received).toBe(failure)
  })

  it('still runs after hooks when the callback succeeds', async () => {
    let afterRan = false
    const event = new Event(() => 'ok').after(() => {
      afterRan = true
    })
    expect(await event.run()).toBe('ok')
    expect(afterRan).toBe(true)
  })

  it('awaits async hooks', async () => {
    const order: string[] = []
    const event = new Event(async () => {
      await Promise.resolve()
      order.push('callback')
    })
      .before(async () => {
        await Promise.resolve()
        order.push('before')
      })
      .after(async () => {
        await Promise.resolve()
        order.push('after')
      })
    await event.run()
    expect(order).toEqual(['before', 'callback', 'after'])
  })

  it('runs multiple hooks of the same kind in registration order', async () => {
    const order: string[] = []
    const event = new Event(() => {})
      .before(() => order.push('b1'))
      .before(() => order.push('b2'))
      .after(() => order.push('a1'))
      .after(() => order.push('a2'))
    await event.run()
    expect(order).toEqual(['b1', 'b2', 'a1', 'a2'])
  })
})

describe('Event run-time gates (when/skip)', () => {
  it('filtersPass is true with no gates', async () => {
    expect(await new Event(() => {}).filtersPass()).toBe(true)
  })

  it('when(false) blocks the run', async () => {
    const event = new Event(() => {}).when(() => false)
    expect(await event.filtersPass()).toBe(false)
  })

  it('requires every when() predicate to pass', async () => {
    const event = new Event(() => {}).when(() => true).when(() => false)
    expect(await event.filtersPass()).toBe(false)
  })

  it('skip(true) blocks the run', async () => {
    const event = new Event(() => {}).skip(() => true)
    expect(await event.filtersPass()).toBe(false)
  })

  it('any skip() predicate that passes blocks the run', async () => {
    const event = new Event(() => {}).skip(() => false).skip(() => true)
    expect(await event.filtersPass()).toBe(false)
  })

  it('passes when all when() are true and no skip() is', async () => {
    const event = new Event(() => {}).when(() => true).skip(() => false)
    expect(await event.filtersPass()).toBe(true)
  })

  it('awaits async predicates', async () => {
    const event = new Event(() => {}).when(async () => {
      await Promise.resolve()
      return false
    })
    expect(await event.filtersPass()).toBe(false)
  })

  it('does not consult gates inside run() itself', async () => {
    // run() executes regardless of gates; callers gate with filtersPass().
    let ran = false
    const event = new Event(() => {
      ran = true
    }).when(() => false)
    await event.run()
    expect(ran).toBe(true)
  })
})

describe('Event overlap prevention', () => {
  it('skips a run while a previous one is still in flight', async () => {
    const store = new InMemoryLockStore()
    const gate = deferred()
    let invocations = 0
    const event = new Event(
      async () => {
        invocations++
        await gate.promise
      },
      '* * * * *',
      store,
    ).withoutOverlapping()

    const first = event.run()
    // A concurrent run while the first is blocked is skipped and resolves to undefined.
    expect(await event.run()).toBeUndefined()
    expect(invocations).toBe(1)

    gate.resolve()
    await first
    expect(invocations).toBe(1)
  })

  it('releases the lock after completion so a later run proceeds', async () => {
    const store = new InMemoryLockStore()
    let invocations = 0
    const event = new Event(
      () => {
        invocations++
      },
      '* * * * *',
      store,
    ).withoutOverlapping()

    await event.run()
    await event.run()
    expect(invocations).toBe(2)
  })

  it('releases the lock even when the callback throws', async () => {
    const store = new InMemoryLockStore()
    let invocations = 0
    const event = new Event(
      () => {
        invocations++
        throw new Error('boom')
      },
      '* * * * *',
      store,
    ).withoutOverlapping()

    await expect(event.run()).rejects.toThrow('boom')
    // The lock was released in finally, so the next run is not skipped.
    await expect(event.run()).rejects.toThrow('boom')
    expect(invocations).toBe(2)
  })

  it('runs normally without withoutOverlapping even on a shared store', async () => {
    const store = new InMemoryLockStore()
    let invocations = 0
    const event = new Event(
      () => {
        invocations++
      },
      '* * * * *',
      store,
    )
    await event.run()
    await event.run()
    expect(invocations).toBe(2)
  })

  it('derives a stable mutex name from the description', () => {
    const event = new Event(() => {}).named('digest')
    expect(event.mutexName()).toBe('plinth/schedule-digest')
  })

  it('falls back to the expression for the mutex name when unnamed', () => {
    const event = new Event(() => {}, '*/5 * * * *')
    expect(event.mutexName()).toBe('plinth/schedule-*/5 * * * *')
  })
})
