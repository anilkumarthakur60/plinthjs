import { describe, expect, it } from 'vitest'

import { CronExpression } from './cron'

/** A fixed UTC instant builder so every assertion is deterministic. */
function at(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0))
}

describe('CronExpression parsing', () => {
  it('parses the wildcard everywhere', () => {
    const cron = new CronExpression('* * * * *')
    expect(cron.expression).toBe('* * * * *')
    expect(cron.isDue(at(2026, 6, 4, 0, 0))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 13, 37))).toBe(true)
  })

  it('parses a single literal minute', () => {
    const cron = new CronExpression('30 * * * *')
    expect(cron.isDue(at(2026, 6, 4, 9, 30))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 9, 31))).toBe(false)
  })

  it('parses a stepped wildcard (*/5)', () => {
    const cron = new CronExpression('*/5 * * * *')
    expect(cron.isDue(at(2026, 6, 4, 0, 0))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 0, 5))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 0, 55))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 0, 3))).toBe(false)
    expect(cron.isDue(at(2026, 6, 4, 0, 7))).toBe(false)
  })

  it('parses a stepped wildcard (*/10)', () => {
    const cron = new CronExpression('*/10 * * * *')
    for (const m of [0, 10, 20, 30, 40, 50]) {
      expect(cron.isDue(at(2026, 6, 4, 8, m))).toBe(true)
    }
    for (const m of [5, 15, 25, 55]) {
      expect(cron.isDue(at(2026, 6, 4, 8, m))).toBe(false)
    }
  })

  it('parses an inclusive range (9-17 on the hour field)', () => {
    const cron = new CronExpression('0 9-17 * * *')
    expect(cron.isDue(at(2026, 6, 4, 9, 0))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 17, 0))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 8, 0))).toBe(false)
    expect(cron.isDue(at(2026, 6, 4, 18, 0))).toBe(false)
  })

  it('parses a comma list (0,15,30,45)', () => {
    const cron = new CronExpression('0,15,30,45 * * * *')
    for (const m of [0, 15, 30, 45]) {
      expect(cron.isDue(at(2026, 6, 4, 1, m))).toBe(true)
    }
    expect(cron.isDue(at(2026, 6, 4, 1, 10))).toBe(false)
  })

  it('parses a range+step combo (0-30/10)', () => {
    const cron = new CronExpression('0-30/10 * * * *')
    for (const m of [0, 10, 20, 30]) {
      expect(cron.isDue(at(2026, 6, 4, 1, m))).toBe(true)
    }
    expect(cron.isDue(at(2026, 6, 4, 1, 40))).toBe(false)
    expect(cron.isDue(at(2026, 6, 4, 1, 5))).toBe(false)
  })

  it('parses a list of ranges and singles together', () => {
    const cron = new CronExpression('1-3,10,20-22 * * * *')
    for (const m of [1, 2, 3, 10, 20, 21, 22]) {
      expect(cron.isDue(at(2026, 6, 4, 0, m))).toBe(true)
    }
    for (const m of [0, 4, 11, 19, 23]) {
      expect(cron.isDue(at(2026, 6, 4, 0, m))).toBe(false)
    }
  })

  it('treats a bare-number step (5/15) as "from 5 to max stepping"', () => {
    const cron = new CronExpression('5/15 * * * *')
    for (const m of [5, 20, 35, 50]) {
      expect(cron.isDue(at(2026, 6, 4, 0, m))).toBe(true)
    }
    expect(cron.isDue(at(2026, 6, 4, 0, 0))).toBe(false)
    expect(cron.isDue(at(2026, 6, 4, 0, 10))).toBe(false)
  })

  it('exposes a static parse() factory', () => {
    expect(CronExpression.parse('* * * * *')).toBeInstanceOf(CronExpression)
  })
})

describe('CronExpression validation', () => {
  it('throws when there are not exactly five fields', () => {
    expect(() => new CronExpression('* * * *')).toThrow(/expected 5 fields/)
    expect(() => new CronExpression('* * * * * *')).toThrow(/expected 5 fields/)
  })

  it('throws on an out-of-range minute', () => {
    expect(() => new CronExpression('60 * * * *')).toThrow(/between 0 and 59/)
  })

  it('throws on an out-of-range hour', () => {
    expect(() => new CronExpression('0 24 * * *')).toThrow(/between 0 and 23/)
  })

  it('throws on an out-of-range month', () => {
    expect(() => new CronExpression('0 0 1 13 *')).toThrow(/between 1 and 12/)
  })

  it('throws on a reversed range', () => {
    expect(() => new CronExpression('30-10 * * * *')).toThrow(/exceeds end/)
  })

  it('throws on a non-integer value', () => {
    expect(() => new CronExpression('abc * * * *')).toThrow(/not an integer/)
  })

  it('throws on a zero or negative step', () => {
    expect(() => new CronExpression('*/0 * * * *')).toThrow(/positive integer/)
  })

  it('throws on an empty list item', () => {
    expect(() => new CronExpression('1,,3 * * * *')).toThrow(/empty list item/)
  })
})

describe('CronExpression.isDue field combinations', () => {
  it('matches a specific month', () => {
    const cron = new CronExpression('0 0 1 6 *') // June 1 midnight
    expect(cron.isDue(at(2026, 6, 1, 0, 0))).toBe(true)
    expect(cron.isDue(at(2026, 7, 1, 0, 0))).toBe(false)
  })

  it('matches when only day-of-month is restricted', () => {
    const cron = new CronExpression('0 0 15 * *')
    expect(cron.isDue(at(2026, 6, 15, 0, 0))).toBe(true)
    expect(cron.isDue(at(2026, 6, 16, 0, 0))).toBe(false)
  })

  it('matches when only day-of-week is restricted', () => {
    // 2026-06-04 is a Thursday (day 4).
    const cron = new CronExpression('0 0 * * 4')
    expect(cron.isDue(at(2026, 6, 4, 0, 0))).toBe(true)
    expect(cron.isDue(at(2026, 6, 5, 0, 0))).toBe(false)
  })

  it('uses OR semantics when both day fields are restricted', () => {
    // Fire on the 1st of the month OR on any Sunday (day 0).
    const cron = new CronExpression('0 0 1 * 0')
    // 2026-06-01 is a Monday: matches via day-of-month.
    expect(cron.isDue(at(2026, 6, 1, 0, 0))).toBe(true)
    // 2026-06-07 is a Sunday: matches via day-of-week.
    expect(cron.isDue(at(2026, 6, 7, 0, 0))).toBe(true)
    // 2026-06-03 is a Wednesday, not the 1st: no match.
    expect(cron.isDue(at(2026, 6, 3, 0, 0))).toBe(false)
  })

  it('requires every non-day field to match simultaneously', () => {
    const cron = new CronExpression('30 14 * * *')
    expect(cron.isDue(at(2026, 6, 4, 14, 30))).toBe(true)
    expect(cron.isDue(at(2026, 6, 4, 14, 31))).toBe(false)
    expect(cron.isDue(at(2026, 6, 4, 13, 30))).toBe(false)
  })

  it('ignores seconds and milliseconds', () => {
    const cron = new CronExpression('30 14 * * *')
    expect(cron.isDue(new Date(Date.UTC(2026, 5, 4, 14, 30, 45, 123)))).toBe(true)
  })
})

describe('CronExpression.nextRunDate', () => {
  it('returns the same minute when already due', () => {
    const cron = new CronExpression('*/5 * * * *')
    const next = cron.nextRunDate(at(2026, 6, 4, 9, 5))
    expect(next.getTime()).toBe(at(2026, 6, 4, 9, 5).getTime())
  })

  it('floors seconds/millis before matching', () => {
    const cron = new CronExpression('*/5 * * * *')
    const from = new Date(Date.UTC(2026, 5, 4, 9, 5, 30, 500))
    const next = cron.nextRunDate(from)
    expect(next.getTime()).toBe(at(2026, 6, 4, 9, 5).getTime())
  })

  it('advances to the next matching minute', () => {
    const cron = new CronExpression('*/15 * * * *')
    const next = cron.nextRunDate(at(2026, 6, 4, 9, 7))
    expect(next.getTime()).toBe(at(2026, 6, 4, 9, 15).getTime())
  })

  it('rolls over the hour boundary', () => {
    const cron = new CronExpression('0 * * * *')
    const next = cron.nextRunDate(at(2026, 6, 4, 9, 1))
    expect(next.getTime()).toBe(at(2026, 6, 4, 10, 0).getTime())
  })

  it('rolls over to the next day', () => {
    const cron = new CronExpression('0 0 * * *')
    const next = cron.nextRunDate(at(2026, 6, 4, 12, 0))
    expect(next.getTime()).toBe(at(2026, 6, 5, 0, 0).getTime())
  })

  it('finds the next matching month', () => {
    const cron = new CronExpression('0 0 1 7 *') // July 1 midnight
    const next = cron.nextRunDate(at(2026, 6, 4, 0, 0))
    expect(next.getTime()).toBe(at(2026, 7, 1, 0, 0).getTime())
  })

  it('finds the next matching weekday', () => {
    // Next Sunday (day 0) at midnight after Thu 2026-06-04 is 2026-06-07.
    const cron = new CronExpression('0 0 * * 0')
    const next = cron.nextRunDate(at(2026, 6, 4, 0, 0))
    expect(next.getTime()).toBe(at(2026, 6, 7, 0, 0).getTime())
  })

  it('does not mutate the input date', () => {
    const cron = new CronExpression('0 0 * * *')
    const from = at(2026, 6, 4, 12, 0)
    const before = from.getTime()
    cron.nextRunDate(from)
    expect(from.getTime()).toBe(before)
  })
})
