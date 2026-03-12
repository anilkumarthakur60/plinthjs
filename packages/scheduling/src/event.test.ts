import { describe, expect, it } from 'vitest'
import { Event, Weekday } from './event'

/** A fixed UTC instant builder so every assertion is deterministic. */
function at(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0))
}

describe('Event construction', () => {
  it('defaults to every minute', () => {
    const event = new Event(() => undefined)
    expect(event.expression).toBe('* * * * *')
    expect(event.isDue(at(2026, 6, 4, 3, 17))).toBe(true)
  })

  it('accepts a starting expression', () => {
    const event = new Event(() => undefined, '0 0 * * *')
    expect(event.expression).toBe('0 0 * * *')
  })

  it('stores no description by default', () => {
    const event = new Event(() => undefined)
    expect(event.description).toBeNull()
  })

  it('attaches a description via named()', () => {
    const event = new Event(() => undefined).named('cleanup')
    expect(event.description).toBe('cleanup')
  })
})

describe('Event cadence helpers', () => {
  it('everyMinute()', () => {
    expect(new Event(() => undefined).hourly().everyMinute().expression).toBe('* * * * *')
  })

  it('everyFiveMinutes()', () => {
    const event = new Event(() => undefined).everyFiveMinutes()
    expect(event.expression).toBe('*/5 * * * *')
    expect(event.isDue(at(2026, 6, 4, 0, 5))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 0, 6))).toBe(false)
  })

  it('everyTenMinutes()', () => {
    expect(new Event(() => undefined).everyTenMinutes().expression).toBe('*/10 * * * *')
  })

  it('everyThirtyMinutes()', () => {
    const event = new Event(() => undefined).everyThirtyMinutes()
    expect(event.expression).toBe('*/30 * * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 30))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 15))).toBe(false)
  })

  it('hourly()', () => {
    const event = new Event(() => undefined).hourly()
    expect(event.expression).toBe('0 * * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 1))).toBe(false)
  })

  it('hourlyAt(min)', () => {
    const event = new Event(() => undefined).hourlyAt(17)
    expect(event.expression).toBe('17 * * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 17))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 9, 0))).toBe(false)
  })

  it('hourlyAt rejects an out-of-range minute', () => {
    expect(() => new Event(() => undefined).hourlyAt(60)).toThrow(/must be 0-59/)
  })

  it('daily()', () => {
    const event = new Event(() => undefined).daily()
    expect(event.expression).toBe('0 0 * * *')
    expect(event.isDue(at(2026, 6, 4, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 0, 1))).toBe(false)
  })

  it('dailyAt("HH:MM")', () => {
    const event = new Event(() => undefined).dailyAt('13:30')
    expect(event.expression).toBe('30 13 * * *')
    expect(event.isDue(at(2026, 6, 4, 13, 30))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 13, 31))).toBe(false)
    expect(event.isDue(at(2026, 6, 4, 14, 30))).toBe(false)
  })

  it('dailyAt handles a single-digit hour', () => {
    const event = new Event(() => undefined).dailyAt('9:05')
    expect(event.expression).toBe('5 9 * * *')
    expect(event.isDue(at(2026, 6, 4, 9, 5))).toBe(true)
  })

  it('dailyAt rejects a malformed time', () => {
    expect(() => new Event(() => undefined).dailyAt('1330')).toThrow(/expected "HH:MM"/)
  })

  it('dailyAt rejects an out-of-range hour', () => {
    expect(() => new Event(() => undefined).dailyAt('25:00')).toThrow(/hour must be 0-23/)
  })

  it('weekly()', () => {
    const event = new Event(() => undefined).weekly()
    expect(event.expression).toBe('0 0 * * 0')
    // 2026-06-07 is a Sunday.
    expect(event.isDue(at(2026, 6, 7, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 0, 0))).toBe(false)
  })

  it('weeklyOn(day, "HH:MM")', () => {
    const event = new Event(() => undefined).weeklyOn(Weekday.Thursday, '08:15')
    expect(event.expression).toBe('15 8 * * 4')
    // 2026-06-04 is a Thursday.
    expect(event.isDue(at(2026, 6, 4, 8, 15))).toBe(true)
    expect(event.isDue(at(2026, 6, 4, 8, 16))).toBe(false)
    // 2026-06-05 is a Friday.
    expect(event.isDue(at(2026, 6, 5, 8, 15))).toBe(false)
  })

  it('weeklyOn defaults to midnight', () => {
    const event = new Event(() => undefined).weeklyOn(Weekday.Monday)
    expect(event.expression).toBe('0 0 * * 1')
  })

  it('weeklyOn rejects an out-of-range day', () => {
    expect(() => new Event(() => undefined).weeklyOn(7)).toThrow(/must be 0-6/)
  })

  it('monthly()', () => {
    const event = new Event(() => undefined).monthly()
    expect(event.expression).toBe('0 0 1 * *')
    expect(event.isDue(at(2026, 6, 1, 0, 0))).toBe(true)
    expect(event.isDue(at(2026, 6, 2, 0, 0))).toBe(false)
  })

  it('cron(expr) sets an explicit expression', () => {
    const event = new Event(() => undefined).cron('*/15 9-17 * * 1-5')
    expect(event.expression).toBe('*/15 9-17 * * 1-5')
  })

  it('cadence helpers are chainable and the last one wins', () => {
    const event = new Event(() => undefined).daily().hourly().everyFiveMinutes()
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
    const event = new Event(() => undefined).dailyAt('00:00')
    const next = event.nextRunDate(at(2026, 6, 4, 12, 0))
    expect(next.getTime()).toBe(at(2026, 6, 5, 0, 0).getTime())
  })
})
