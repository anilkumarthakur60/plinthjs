import { describe, expect, it } from 'vitest'

import { Event } from './event'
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

describe('Event withoutOverlapping with expiry', () => {
  it('skips a concurrent run while the lock is held', async () => {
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
    expect(await event.run()).toBeUndefined()
    expect(invocations).toBe(1)

    gate.resolve()
    await first
    expect(invocations).toBe(1)
  })

  it('acquires the overlap lock with the given TTL', () => {
    const calls: { key: string; ttl: number | undefined }[] = []
    const store = {
      acquire(key: string, ttlSeconds?: number): boolean {
        calls.push({ key, ttl: ttlSeconds })
        return true
      },
      release(): void {},
    }
    const event = new Event(() => {}, '* * * * *', store).named('digest').withoutOverlapping(30)

    void event.run()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.key).toBe('plinth/schedule-digest')
    // 30 minutes -> 1800 seconds.
    expect(calls[0]!.ttl).toBe(1800)
  })

  it('defaults to a 24h TTL when no expiry is given', () => {
    const calls: (number | undefined)[] = []
    const store = {
      acquire(_key: string, ttlSeconds?: number): boolean {
        calls.push(ttlSeconds)
        return true
      },
      release(): void {},
    }
    const event = new Event(() => {}, '* * * * *', store).withoutOverlapping()
    void event.run()
    expect(calls).toEqual([24 * 60 * 60])
  })

  it('rejects a non-positive expiry', () => {
    expect(() => new Event(() => {}).withoutOverlapping(0)).toThrow(/positive/)
    expect(() => new Event(() => {}).withoutOverlapping(-5)).toThrow(/positive/)
  })

  it('lets a held overlap lock be reclaimed once its TTL lapses', () => {
    let now = at(2026, 6, 4, 0, 0)
    const store = new InMemoryLockStore(() => now)
    // 60-second TTL.
    expect(store.acquire('k', 60)).toBe(true)
    expect(store.acquire('k', 60)).toBe(false)
    now = at(2026, 6, 4, 0, 2) // two minutes later, past the TTL
    expect(store.acquire('k', 60)).toBe(true)
  })
})

describe('Event onOneServer', () => {
  it('lets only the first runner take a due window and skips the rest', async () => {
    const store = new InMemoryLockStore()
    const now = at(2026, 6, 4, 9, 0)
    let invocations = 0
    const make = (): Event =>
      new Event(
        () => {
          invocations++
        },
        '* * * * *',
        store,
      )
        .named('report')
        .onOneServer()

    const a = make()
    const b = make()

    await a.run(now)
    // A second runner for the same window is locked out and does not invoke its callback.
    expect(await b.run(now)).toBeUndefined()
    // Both events share the store and the same due-window key, so only one ran.
    expect(invocations).toBe(1)
  })

  it('keys the single-server lock to the due minute', async () => {
    const store = new InMemoryLockStore()
    let invocations = 0
    const event = new Event(
      () => {
        invocations++
      },
      '* * * * *',
      store,
    )
      .named('report')
      .onOneServer()

    await event.run(at(2026, 6, 4, 9, 0))
    // A different minute is a different window, so it runs again.
    await event.run(at(2026, 6, 4, 9, 1))
    expect(invocations).toBe(2)
  })

  it('derives a stable, minute-stamped one-server key', () => {
    const event = new Event(() => {}).named('digest')
    expect(event.oneServerKey(at(2026, 6, 4, 9, 5))).toBe('plinth/schedule-digest-202606040905')
    expect(event.oneServerKey(at(2026, 1, 1, 0, 0))).toBe('plinth/schedule-digest-202601010000')
  })
})

describe('Event runInBackground flag', () => {
  it('defaults to not running in the background', () => {
    expect(new Event(() => {}).runsInBackground()).toBe(false)
  })

  it('flags background execution and chains', () => {
    const event = new Event(() => {}).runInBackground()
    expect(event).toBeInstanceOf(Event)
    expect(event.runsInBackground()).toBe(true)
  })
})

describe('Event lifecycle hooks fire around the seams', () => {
  it('fires before, onSuccess, and after on a successful run', async () => {
    const order: string[] = []
    const event = new Event(() => {
      order.push('callback')
    })
      .before(() => order.push('before'))
      .onSuccess(() => order.push('success'))
      .after(() => order.push('after'))

    await event.run()
    expect(order).toEqual(['before', 'callback', 'success', 'after'])
  })

  it('fires onFailure (not onSuccess) and after when the callback throws', async () => {
    const order: string[] = []
    let received: unknown
    const boom = new Error('boom')
    const event = new Event(() => {
      throw boom
    })
      .onSuccess(() => order.push('success'))
      .onFailure((error) => {
        received = error
        order.push('failure')
      })
      .after(() => order.push('after'))

    await expect(event.run()).rejects.toBe(boom)
    expect(order).toEqual(['failure', 'after'])
    expect(received).toBe(boom)
  })
})

describe('Event output sinks (sendOutputTo / appendOutputTo)', () => {
  it('sends a string callback result to the configured sink', async () => {
    const received: string[] = []
    const event = new Event(() => 'hello world').sendOutputTo((output) => {
      received.push(output)
    })
    await event.run()
    expect(received).toHaveLength(1)
    expect(received[0]).toBe('hello world')
  })

  it('ignores a non-string callback result', async () => {
    const received: string[] = []
    const event = new Event(() => 42).sendOutputTo((output) => {
      received.push(output)
    })
    await event.run()
    expect(received).toHaveLength(0)
  })

  it('sendOutputTo replaces a previously configured sink', async () => {
    const first: string[] = []
    const second: string[] = []
    const event = new Event(() => 'out')
      .sendOutputTo((o) => first.push(o))
      .sendOutputTo((o) => second.push(o))
    await event.run()
    expect(first).toEqual([])
    expect(second).toEqual(['out'])
  })

  it('appendOutputTo adds a sink without clearing existing ones', async () => {
    const first: string[] = []
    const second: string[] = []
    const event = new Event(() => 'out')
      .sendOutputTo((o) => first.push(o))
      .appendOutputTo((o) => second.push(o))
    await event.run()
    expect(first).toEqual(['out'])
    expect(second).toEqual(['out'])
  })

  it('awaits an async sink', async () => {
    const received: string[] = []
    const event = new Event(() => 'done').sendOutputTo(async (output) => {
      await Promise.resolve()
      received.push(output)
    })
    await event.run()
    expect(received).toEqual(['done'])
  })
})

describe('Event ping seams (pingBefore / thenPing)', () => {
  it('fires pingBefore before the callback and thenPing after it', async () => {
    const order: string[] = []
    const event = new Event(() => {
      order.push('callback')
    })
      .pingBefore(() => order.push('pingBefore'))
      .thenPing(() => order.push('thenPing'))

    await event.run()
    expect(order).toEqual(['pingBefore', 'callback', 'thenPing'])
  })

  it('still fires thenPing when the callback throws', async () => {
    const order: string[] = []
    const event = new Event(() => {
      order.push('callback')
      throw new Error('boom')
    })
      .pingBefore(() => order.push('pingBefore'))
      .thenPing(() => order.push('thenPing'))

    await expect(event.run()).rejects.toThrow('boom')
    expect(order).toEqual(['pingBefore', 'callback', 'thenPing'])
  })

  it('awaits async pings and runs multiple in registration order', async () => {
    const order: string[] = []
    const event = new Event(() => order.push('callback'))
      .pingBefore(async () => {
        await Promise.resolve()
        order.push('p1')
      })
      .pingBefore(() => order.push('p2'))
      .thenPing(() => order.push('t1'))
    await event.run()
    expect(order).toEqual(['p1', 'p2', 'callback', 't1'])
  })
})

describe('Event conditional pings (pingBeforeIf / thenPingIf)', () => {
  it('registers the pings only when the condition is true', async () => {
    const order: string[] = []
    const event = new Event(() => order.push('callback'))
      .pingBeforeIf(true, () => order.push('before-yes'))
      .pingBeforeIf(false, () => order.push('before-no'))
      .thenPingIf(true, () => order.push('then-yes'))
      .thenPingIf(false, () => order.push('then-no'))

    await event.run()
    expect(order).toEqual(['before-yes', 'callback', 'then-yes'])
  })
})

describe('Event outcome pings (pingOnSuccess / pingOnFailure)', () => {
  it('fires pingOnSuccess only when the callback completes cleanly', async () => {
    const order: string[] = []
    const event = new Event(() => order.push('callback'))
      .pingOnSuccess(() => order.push('success-ping'))
      .pingOnFailure(() => order.push('failure-ping'))

    await event.run()
    expect(order).toEqual(['callback', 'success-ping'])
  })

  it('fires pingOnFailure only when the callback throws', async () => {
    const order: string[] = []
    const event = new Event(() => {
      order.push('callback')
      throw new Error('boom')
    })
      .pingOnSuccess(() => order.push('success-ping'))
      .pingOnFailure(() => order.push('failure-ping'))

    await expect(event.run()).rejects.toThrow('boom')
    expect(order).toEqual(['callback', 'failure-ping'])
  })

  it('awaits an async outcome ping', async () => {
    const order: string[] = []
    const event = new Event(() => order.push('callback')).pingOnSuccess(async () => {
      await Promise.resolve()
      order.push('async-ping')
    })

    await event.run()
    expect(order).toEqual(['callback', 'async-ping'])
  })
})
