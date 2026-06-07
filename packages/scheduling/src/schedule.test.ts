import { Collection } from '@mason/support'
import { describe, expect, it } from 'vitest'

import { Event } from './event'
import { Schedule } from './schedule'

/** A fixed UTC instant builder so every assertion is deterministic. */
function at(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0))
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
