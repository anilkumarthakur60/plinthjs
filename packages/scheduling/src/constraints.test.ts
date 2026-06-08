import { describe, expect, it } from 'vitest'

import { Event, Weekday } from './event'

/** A fixed UTC instant builder so every assertion is deterministic. */
function at(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0))
}

/** A mutable clock seam: returns whatever instant it currently points at. */
function fixedClock(initial: Date): { clock: () => Date; set: (next: Date) => void } {
  let current = initial
  return {
    clock: () => current,
    set: (next: Date) => {
      current = next
    },
  }
}

describe('Event frequency helper gaps', () => {
  it('everyTwoMinutes()', () => {
    const event = new Event(() => {}).everyTwoMinutes()
    expect(event.expression).toBe('*/2 * * * *')
    expect(event.isDue(at(2026, 6, 4, 0, 2))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 0, 3))).toBe(false)
  })

  it('everyFifteenMinutes()', () => {
    const event = new Event(() => {}).everyFifteenMinutes()
    expect(event.expression).toBe('*/15 * * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 15))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 10))).toBe(false)
  })

  it('twiceDaily() defaults to 01:00 and 13:00', () => {
    const event = new Event(() => {}).twiceDaily()
    expect(event.expression).toBe('0 1,13 * * *')
    expect(event.isDue(at(2026, 6, 4, 1, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 13, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 7, 0))).toBe(false)
  })

  it('twiceDaily(first, second) honours custom hours', () => {
    const event = new Event(() => {}).twiceDaily(6, 18)
    expect(event.expression).toBe('0 6,18 * * *')
    expect(event.isDue(at(2026, 6, 4, 18, 0))).toBe(true)
  })

  it('twiceDaily rejects an out-of-range hour', () => {
    expect(() => new Event(() => {}).twiceDaily(1, 24)).toThrow(/must be 0-23/)
    expect(() => new Event(() => {}).twiceDaily(-1)).toThrow(/must be 0-23/)
  })

  it('monthlyOn(day, time)', () => {
    const event = new Event(() => {}).monthlyOn(15, '14:30')
    expect(event.expression).toBe('30 14 15 * *')
    expect(event.isDue(at(2026, 6, 15, 14, 30))).toBe(true)
    expect(event.isDue(at(2026, 6, 16, 14, 30))).toBe(false)
  })

  it('monthlyOn defaults to midnight', () => {
    const event = new Event(() => {}).monthlyOn(3)
    expect(event.expression).toBe('0 0 3 * *')
  })

  it('monthlyOn rejects an out-of-range day', () => {
    expect(() => new Event(() => {}).monthlyOn(0)).toThrow(/must be 1-31/)
    expect(() => new Event(() => {}).monthlyOn(32)).toThrow(/must be 1-31/)
  })

  it('lastDayOfMonth() matches only the final day via the clock gate', async () => {
    const event = new Event(() => {}).lastDayOfMonth()
    expect(event.expression).toBe('0 0 28-31 * *')
    // June has 30 days: the 30th is due AND passes the wall-clock gate.
    event.useClock(() => at(2026, 6, 30, 0, 0))
    expect(event.isDue(at(2026, 6, 30, 0, 0))).toBe(true)
    expect(await event.filtersPass()).toBe(true)
  })

  it('lastDayOfMonth() rejects the 28th of a 30-day month', async () => {
    const event = new Event(() => {}).lastDayOfMonth().useClock(() => at(2026, 6, 28, 0, 0))
    // The 28th matches the cron part but is not the last day, so the gate rejects it.
    expect(event.isDue(at(2026, 6, 28, 0, 0))).toBe(true)
    expect(await event.filtersPass()).toBe(false)
  })

  it('lastDayOfMonth() handles February (28 days, non-leap)', async () => {
    const event = new Event(() => {}).lastDayOfMonth().useClock(() => at(2026, 2, 28, 0, 0))
    expect(await event.filtersPass()).toBe(true)
  })

  it('quarterly()', () => {
    const event = new Event(() => {}).quarterly()
    expect(event.expression).toBe('0 0 1 1,4,7,10 *')
    expect(event.isDue(at(2026, 4, 1, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 5, 1, 0, 0))).toBe(false)
  })

  it('yearly()', () => {
    const event = new Event(() => {}).yearly()
    expect(event.expression).toBe('0 0 1 1 *')
    expect(event.isDue(at(2026, 1, 1, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 2, 1, 0, 0))).toBe(false)
  })

  it('at(time) rewrites only the minute and hour fields', () => {
    const event = new Event(() => {}).weekly().at('08:45')
    // weekly() is `0 0 * * 0`; at() keeps the day-of-week but resets the time.
    expect(event.expression).toBe('45 8 * * 0')
    expect(event.isDue(at(2026, 6, 7, 8, 45))).toBe(true)
    expect(event.isDue(at(2026, 6, 7, 0, 0))).toBe(false)
  })

  it('days(...) restricts only the day-of-week field', () => {
    const event = new Event(() => {}).days(Weekday.Monday, Weekday.Friday)
    expect(event.expression).toBe('* * * * 1,5')
    // 2026-06-08 is a Monday, 2026-06-09 a Tuesday.
    expect(event.isDue(at(2026, 6, 8, 9, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 9, 9, 0))).toBe(false)
  })

  it('days(...) rejects an empty list and out-of-range values', () => {
    expect(() => new Event(() => {}).days()).toThrow(/at least one/)
    expect(() => new Event(() => {}).days(7)).toThrow(/must be 0-6/)
  })

  it('weekdays() restricts to Monday-Friday', () => {
    const event = new Event(() => {}).dailyAt('09:00').weekdays()
    expect(event.expression).toBe('0 9 * * 1-5')
    // 2026-06-05 is a Friday, 2026-06-06 a Saturday.
    expect(event.isDue(at(2026, 6, 5, 9, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 6, 9, 0))).toBe(false)
  })

  it('weekends() restricts to Saturday and Sunday', () => {
    const event = new Event(() => {}).dailyAt('09:00').weekends()
    expect(event.expression).toBe('0 9 * * 0,6')
    // 2026-06-06 is a Saturday, 2026-06-07 a Sunday, 2026-06-08 a Monday.
    expect(event.isDue(at(2026, 6, 6, 9, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 7, 9, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 8, 9, 0))).toBe(false)
  })
})

describe('Event time-of-day windows (between / unlessBetween)', () => {
  it('between() passes inside the window and fails outside it, via the clock', async () => {
    const clock = fixedClock(at(2026, 6, 4, 10, 0))
    const event = new Event(() => {}).useClock(clock.clock).between('09:00', '17:00')

    expect(await event.filtersPass()).toBe(true)

    clock.set(at(2026, 6, 4, 8, 0))
    expect(await event.filtersPass()).toBe(false)

    clock.set(at(2026, 6, 4, 18, 0))
    expect(await event.filtersPass()).toBe(false)
  })

  it('between() includes both inclusive boundaries', async () => {
    const clock = fixedClock(at(2026, 6, 4, 9, 0))
    const event = new Event(() => {}).useClock(clock.clock).between('09:00', '17:00')
    expect(await event.filtersPass()).toBe(true)
    clock.set(at(2026, 6, 4, 17, 0))
    expect(await event.filtersPass()).toBe(true)
  })

  it('between() wraps a window that crosses midnight', async () => {
    const clock = fixedClock(at(2026, 6, 4, 23, 30))
    const event = new Event(() => {}).useClock(clock.clock).between('22:00', '02:00')

    expect(await event.filtersPass()).toBe(true)

    clock.set(at(2026, 6, 4, 1, 0))
    expect(await event.filtersPass()).toBe(true)

    clock.set(at(2026, 6, 4, 12, 0))
    expect(await event.filtersPass()).toBe(false)
  })

  it('unlessBetween() blocks inside the window and allows outside it', async () => {
    const clock = fixedClock(at(2026, 6, 4, 3, 0))
    const event = new Event(() => {}).useClock(clock.clock).unlessBetween('01:00', '05:00')

    expect(await event.filtersPass()).toBe(false)

    clock.set(at(2026, 6, 4, 9, 0))
    expect(await event.filtersPass()).toBe(true)
  })

  it('unlessBetween() wraps past midnight too', async () => {
    const clock = fixedClock(at(2026, 6, 4, 0, 30))
    const event = new Event(() => {}).useClock(clock.clock).unlessBetween('23:00', '01:00')
    expect(await event.filtersPass()).toBe(false)
    clock.set(at(2026, 6, 4, 6, 0))
    expect(await event.filtersPass()).toBe(true)
  })

  it('defaults the clock to the wall clock when none is injected', async () => {
    // With no clock and a 24h window, the gate must pass at whatever the real time is.
    const event = new Event(() => {}).between('00:00', '23:59')
    expect(await event.filtersPass()).toBe(true)
  })
})

describe('Event when / skip gating', () => {
  it('when() blocks the run when the predicate is false and allows it when true', async () => {
    let allow = false
    const event = new Event(() => {}).when(() => allow)
    expect(await event.filtersPass()).toBe(false)
    allow = true
    expect(await event.filtersPass()).toBe(true)
  })

  it('skip() blocks the run when the predicate is true and allows it when false', async () => {
    let block = true
    const event = new Event(() => {}).skip(() => block)
    expect(await event.filtersPass()).toBe(false)
    block = false
    expect(await event.filtersPass()).toBe(true)
  })

  it('awaits async when()/skip() predicates', async () => {
    const blocked = new Event(() => {}).when(async () => {
      await Promise.resolve()
      return false
    })
    const allowed = new Event(() => {}).skip(async () => {
      await Promise.resolve()
      return false
    })
    expect(await blocked.filtersPass()).toBe(false)
    expect(await allowed.filtersPass()).toBe(true)
  })
})

describe('Event environments gating', () => {
  it('runs only in a listed environment', async () => {
    const event = new Event(() => {}).environments('production', 'staging')

    event.useEnvironment('production')
    expect(await event.filtersPass()).toBe(true)

    event.useEnvironment('local')
    expect(await event.filtersPass()).toBe(false)
  })

  it('passes when no current environment is set (unknown environment)', async () => {
    const event = new Event(() => {}).environments('production')
    // No useEnvironment() call: the gate cannot filter, so it permits the run.
    expect(await event.filtersPass()).toBe(true)
  })

  it('useEnvironment can be set before or after environments()', async () => {
    const before = new Event(() => {}).useEnvironment('staging').environments('staging')
    const after = new Event(() => {}).environments('staging').useEnvironment('production')
    expect(await before.filtersPass()).toBe(true)
    expect(await after.filtersPass()).toBe(false)
  })
})
