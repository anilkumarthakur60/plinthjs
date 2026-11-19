import nodeProcess from 'node:process'

import { Collection } from '@plinthjs/support'
import { describe, expect, it } from 'vitest'

import { Event, resetSchedulingWarnings, setSchedulingWarningHandler } from './event'
import { InMemoryLockStore } from './lock'
import { Schedule } from './schedule'

import type { LockStore } from './lock'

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

describe('Schedule registration', () => {
  it('call() registers an Event and returns it', () => {
    const schedule = new Schedule()
    const event = schedule.call(() => {})
    expect(event).toBeInstanceOf(Event)
    expect(schedule.events()).toHaveLength(1)
  })

  it('call() stores the optional name as the description', () => {
    const schedule = new Schedule()
    const event = schedule.call(() => {}, 'digest')
    expect(event.description).toBe('digest')
  })

  it('call() without a name leaves the description null', () => {
    const schedule = new Schedule()
    expect(schedule.call(() => {}).description).toBeNull()
  })

  it('command() registers a named Event and returns it', () => {
    const schedule = new Schedule()
    const event = schedule.command('backup:run', () => {})
    expect(event.description).toBe('backup:run')
    expect(schedule.events()).toHaveLength(1)
  })

  it('returns events in registration order', () => {
    const schedule = new Schedule()
    schedule.call(() => {}, 'a')
    schedule.call(() => {}, 'b')
    schedule.command('c', () => {})
    expect(schedule.events().map((e) => e.description)).toEqual(['a', 'b', 'c'])
  })

  it('events() returns a defensive copy', () => {
    const schedule = new Schedule()
    schedule.call(() => {})
    const list = schedule.events()
    list.push(new Event(() => {}))
    expect(schedule.events()).toHaveLength(1)
  })

  it('the returned Event chains cadence helpers', () => {
    const schedule = new Schedule()
    const event = schedule.call(() => {}).dailyAt('13:30')
    expect(event.expression).toBe('30 13 * * *')
  })

  it('collect() wraps the events in a Collection', () => {
    const schedule = new Schedule()
    schedule.call(() => {}, 'a')
    schedule.call(() => {}, 'b')
    const collection = schedule.collect()
    expect(collection).toBeInstanceOf(Collection)
    expect(collection.count()).toBe(2)
  })
})

describe('Schedule.dueEvents', () => {
  it('returns only the events due at the given instant', () => {
    const schedule = new Schedule()
    schedule.call(() => {}, 'daily').daily()
    schedule.call(() => {}, 'hourly').hourly()
    schedule.call(() => {}, 'every-minute').everyMinute()

    const midnight = schedule.dueEvents(at(2026, 6, 4, 0, 0))
    // eslint-disable-next-line unicorn/no-array-sort -- lib:ES2022 target lacks Array.toSorted; spread copy prevents mutation
    expect([...midnight.map((e) => e.description)].sort()).toEqual([
      'daily',
      'every-minute',
      'hourly',
    ])

    const oneThirteen = schedule.dueEvents(at(2026, 6, 4, 1, 13))
    expect(oneThirteen.map((e) => e.description)).toEqual(['every-minute'])
  })

  it('returns an empty array when nothing is due', () => {
    const schedule = new Schedule()
    schedule.call(() => {}).dailyAt('03:00')
    expect(schedule.dueEvents(at(2026, 6, 4, 9, 0))).toEqual([])
  })

  it('preserves registration order among due events', () => {
    const schedule = new Schedule()
    schedule.call(() => {}, 'first').everyMinute()
    schedule.call(() => {}, 'skip').dailyAt('03:00')
    schedule.call(() => {}, 'second').everyMinute()
    const due = schedule.dueEvents(at(2026, 6, 4, 9, 0))
    expect(due.map((e) => e.description)).toEqual(['first', 'second'])
  })
})

describe('Schedule.run', () => {
  it('invokes only the callbacks of due events', async () => {
    const schedule = new Schedule()
    const ran: string[] = []
    schedule.call(() => ran.push('minute'), 'minute').everyMinute()
    schedule.call(() => ran.push('daily'), 'daily').dailyAt('03:00')

    await schedule.run(at(2026, 6, 4, 9, 0))
    expect(ran).toEqual(['minute'])
  })

  it('runs all due callbacks when several match', async () => {
    const schedule = new Schedule()
    const ran: string[] = []
    schedule.call(() => ran.push('a'), 'a').everyMinute()
    schedule.call(() => ran.push('b'), 'b').everyMinute()

    await schedule.run(at(2026, 6, 4, 9, 0))
    // eslint-disable-next-line unicorn/no-array-sort -- lib:ES2022 target lacks Array.toSorted; spread copy prevents mutation
    expect([...ran].sort()).toEqual(['a', 'b'])
  })

  it('awaits async callbacks in registration order', async () => {
    const schedule = new Schedule()
    const ran: string[] = []
    schedule
      .call(async () => {
        await Promise.resolve()
        ran.push('first')
      })
      .everyMinute()
    schedule
      .call(async () => {
        ran.push('second')
      })
      .everyMinute()

    await schedule.run(at(2026, 6, 4, 9, 0))
    expect(ran).toEqual(['first', 'second'])
  })

  it('does nothing when nothing is due', async () => {
    const schedule = new Schedule()
    let ran = false
    schedule
      .call(() => {
        ran = true
      })
      .dailyAt('03:00')
    await schedule.run(at(2026, 6, 4, 9, 0))
    expect(ran).toBe(false)
  })

  it('propagates an error thrown by a due callback', async () => {
    const schedule = new Schedule()
    schedule
      .call(() => {
        throw new Error('boom')
      })
      .everyMinute()
    await expect(schedule.run(at(2026, 6, 4, 9, 0))).rejects.toThrow('boom')
  })
})

describe('Schedule.runDueEvents', () => {
  it('runs only due events, in registration order', async () => {
    const schedule = new Schedule()
    const ran: string[] = []
    schedule.call(() => ran.push('a'), 'a').everyMinute()
    schedule.call(() => ran.push('skip'), 'skip').dailyAt('03:00')
    schedule.call(() => ran.push('b'), 'b').everyMinute()

    await schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    expect(ran).toEqual(['a', 'b'])
  })

  it('honours when() gates at run time', async () => {
    const schedule = new Schedule()
    let ran = false
    schedule
      .call(() => {
        ran = true
      })
      .everyMinute()
      .when(() => false)
    await schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    expect(ran).toBe(false)
  })

  it('honours skip() gates at run time', async () => {
    const schedule = new Schedule()
    let ran = false
    schedule
      .call(() => {
        ran = true
      })
      .everyMinute()
      .skip(() => true)
    await schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    expect(ran).toBe(false)
  })

  it('fires lifecycle hooks around each event', async () => {
    const schedule = new Schedule()
    const order: string[] = []
    schedule
      .call(() => order.push('run'))
      .everyMinute()
      .before(() => order.push('before'))
      .onSuccess(() => order.push('success'))
      .after(() => order.push('after'))
    await schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    expect(order).toEqual(['before', 'run', 'success', 'after'])
  })

  it('routes a failure to onFailure and keeps running later events', async () => {
    const schedule = new Schedule()
    const ran: string[] = []
    let received: unknown
    const boom = new Error('boom')
    schedule
      .call(() => {
        ran.push('first')
        throw boom
      }, 'first')
      .everyMinute()
      .onFailure((error) => {
        received = error
      })
    schedule.call(() => ran.push('second'), 'second').everyMinute()

    const error = await schedule
      .runDueEvents(at(2026, 6, 4, 9, 0))
      .catch((error_: unknown) => error_)
    expect(ran).toEqual(['first', 'second'])
    expect(received).toBe(boom)
    // The failure is reported after every event ran, not swallowed.
    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors).toEqual([boom])
  })

  it('skips an overlapping event across the shared lock store', async () => {
    const schedule = new Schedule()
    const gate = deferred()
    let invocations = 0
    const event = schedule
      .call(async () => {
        invocations++
        await gate.promise
      })
      .everyMinute()
      .withoutOverlapping()

    // Drive two ticks while the first invocation is still blocked.
    const firstTick = schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    await schedule.runDueEvents(at(2026, 6, 4, 9, 1))
    expect(invocations).toBe(1)

    gate.resolve()
    await firstTick
    // After release, a fresh tick runs again.
    await schedule.runDueEvents(at(2026, 6, 4, 9, 2))
    expect(invocations).toBe(2)
    expect(event.mutexName()).toBe('plinth/schedule-* * * * *')
  })

  it('uses an injected lock store', async () => {
    const acquired: string[] = []
    const store: LockStore = {
      acquire(key: string): boolean {
        acquired.push(key)
        return true
      },
      release(): void {},
    }
    const schedule = new Schedule(store)
    schedule
      .call(() => {}, 'digest')
      .everyMinute()
      .withoutOverlapping()
    await schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    expect(acquired).toEqual(['plinth/schedule-digest'])
  })

  it('does nothing when nothing is due', async () => {
    const schedule = new Schedule()
    let ran = false
    schedule
      .call(() => {
        ran = true
      })
      .dailyAt('03:00')
    await schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    expect(ran).toBe(false)
  })

  it('wires a working InMemoryLockStore by default', async () => {
    // Confirm the schedule wires a real InMemoryLockStore so withoutOverlapping is honoured
    // out of the box without injecting one.
    const schedule = new Schedule()
    const gate = deferred()
    let invocations = 0
    schedule
      .call(async () => {
        invocations++
        await gate.promise
      }, 'job')
      .everyMinute()
      .withoutOverlapping()
    const first = schedule.runDueEvents(at(2026, 6, 4, 9, 0))
    await schedule.runDueEvents(at(2026, 6, 4, 9, 1))
    expect(invocations).toBe(1)
    gate.resolve()
    await first
  })
})

describe('Schedule.exec', () => {
  const node = `"${nodeProcess.execPath}"`

  it('registers an every-minute event named after the full command line', () => {
    const schedule = new Schedule()
    const event = schedule.exec('echo hello', ['--flag'])
    expect(schedule.events()).toContain(event)
    expect(event.expression).toBe('* * * * *')
    expect(event.description).toBe('echo hello --flag')
  })

  it('spawns the shell command at run time and routes stdout to output sinks', async () => {
    const schedule = new Schedule()
    const seen: string[] = []
    const event = schedule
      .exec(`${node} -e "process.stdout.write('scheduled-out')"`)
      .sendOutputTo((output) => seen.push(output))

    const result = await event.run(at(2026, 6, 4, 9, 0))
    expect(result).toBe('scheduled-out')
    expect(seen).toEqual(['scheduled-out'])
  })

  it('appends args to the command line, space-separated', async () => {
    const schedule = new Schedule()
    const event = schedule.exec(node, ['-e', `"process.stdout.write('argy')"`])

    const result = await event.run(at(2026, 6, 4, 9, 0))
    expect(result).toBe('argy')
  })

  it('rejects with the exit code and stderr on failure, firing onFailure hooks', async () => {
    const schedule = new Schedule()
    let failure: unknown
    const event = schedule
      .exec(`${node} -e "process.stderr.write('boom');process.exit(3)"`)
      .onFailure((error) => {
        failure = error
      })

    await expect(event.run(at(2026, 6, 4, 9, 0))).rejects.toThrow(/exit code 3/)
    expect(String(failure)).toContain('boom')
  })
})

describe('timezones, runIfDue and the default lock store warning', () => {
  it('dailyAt is evaluated in the event timezone (DST aware)', () => {
    const event = new Event(() => {}).dailyAt('09:00').timezone('America/New_York')
    // June: UTC-4, so 09:00 local is 13:00 UTC.
    expect(event.isDue(at(2026, 6, 4, 13, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 0))).toBe(false)
    // January: UTC-5, so 09:00 local is 14:00 UTC.
    expect(event.isDue(at(2026, 1, 15, 14, 0))).toBe(true)
    expect(event.nextRunDate(at(2026, 1, 15, 15, 0)).toISOString()).toBe('2026-01-16T14:00:00.000Z')
    expect(event.getTimezone()).toBe('America/New_York')
    expect(new Event(() => {}).getTimezone()).toBe('UTC')
  })

  it('between and lastDayOfMonth use the zone', async () => {
    let now = at(2026, 6, 4, 2, 30) // 22:30 the previous evening in New York
    const event = new Event(() => 'x')
      .timezone('America/New_York')
      .useClock(() => now)
      .between('22:00', '23:00')
    expect(await event.filtersPass()).toBe(true)
    now = at(2026, 6, 4, 15, 0)
    expect(await event.filtersPass()).toBe(false)

    // 2026-07-01 03:00 UTC is still June 30 (the last day) in New York.
    const last = new Event(() => 'x').timezone('America/New_York').lastDayOfMonth('23:00')
    const clock = at(2026, 7, 1, 3, 0)
    last.useClock(() => clock)
    expect(await last.filtersPass()).toBe(true)
  })

  it('rejects an unknown timezone and Schedule.useTimezone applies to all events', () => {
    expect(() => new Event(() => {}).timezone('Mars/Base')).toThrow(RangeError)
    const schedule = new Schedule().useTimezone('Asia/Kolkata')
    const event = schedule.call(() => {}).dailyAt('05:30')
    expect(event.isDue(at(2026, 6, 4, 0, 0))).toBe(true)
  })

  it('runIfDue honours cadence and conditions while run() is unconditional', async () => {
    let calls = 0
    const event = new Event(() => {
      calls++
    })
      .dailyAt('10:00')
      .when(() => false)
    expect(await event.runIfDue(at(2026, 6, 4, 10, 0))).toEqual({ ran: false })
    await event.run()
    expect(calls).toBe(1)
    const open = new Event(() => 'v').dailyAt('10:00')
    expect(await open.runIfDue(at(2026, 6, 4, 11, 0))).toEqual({ ran: false })
    expect(await open.runIfDue(at(2026, 6, 4, 10, 0))).toEqual({ ran: true, result: 'v' })
  })

  it('warns once when onOneServer/withoutOverlapping use the default store', () => {
    const messages: string[] = []
    resetSchedulingWarnings()
    setSchedulingWarningHandler((m) => messages.push(m))
    try {
      new Event(() => {}).withoutOverlapping()
      new Event(() => {}).onOneServer()
      expect(messages).toHaveLength(1)
      expect(messages[0]).toContain('shared LockStore')
      resetSchedulingWarnings()
      new Event(() => {}, '* * * * *', new InMemoryLockStore()).onOneServer()
      expect(messages).toHaveLength(1)
    } finally {
      setSchedulingWarningHandler(undefined)
      resetSchedulingWarnings()
    }
  })
})
