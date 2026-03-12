/**
 * Cron expression parsing and matching — the engine behind Mason's scheduler. There is no single
 * Laravel class for this (Illuminate leans on the `dragonmantank/cron-expression` package), so
 * {@link CronExpression} is the Mason port of that capability: parse the classic five-field cron
 * string, test whether a {@link Date} falls due, and walk forward to the next matching minute.
 *
 * The five fields are, in order: minute, hour, day-of-month, month, day-of-week. Each supports the
 * wildcard `*`, stepped wildcards `* /step`, inclusive ranges `a-b`, comma lists `a,b,c`, and the
 * range+step combo `a-b/step`. Matching is minute-granular; seconds and milliseconds are ignored.
 */

/** The bounds (inclusive) a given cron field may take, used to expand wildcards and validate values. */
interface FieldRange {
  /** The lowest legal value for the field. */
  readonly min: number
  /** The highest legal value for the field. */
  readonly max: number
}

/** Field metadata indexed positionally to mirror the five-field cron layout. */
const FIELD_RANGES: readonly FieldRange[] = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day-of-month
  { min: 1, max: 12 }, // month
  { min: 0, max: 6 }, // day-of-week (0 = Sunday)
]

/** Human-readable names for each field position, surfaced in parse errors. */
const FIELD_NAMES = ['minute', 'hour', 'day-of-month', 'month', 'day-of-week'] as const

/**
 * Parse one whitespace-trimmed cron field into the sorted set of values it matches. Handles `*`,
 * `* /step`, `a`, `a-b`, `a-b/step`, and comma-separated lists of any of those. Throws on anything
 * out of range or syntactically malformed so callers fail loudly rather than silently never firing.
 */
function parseField(raw: string, range: FieldRange, name: string): Set<number> {
  const values = new Set<number>()

  for (const part of raw.split(',')) {
    const segment = part.trim()
    if (segment === '') {
      throw new Error(`Invalid cron ${name} field "${raw}": empty list item`)
    }

    const [rangePart, stepPart] = segment.split('/') as [string, string | undefined]
    let step = 1
    if (stepPart !== undefined) {
      step = Number(stepPart)
      if (!Number.isInteger(step) || step <= 0) {
        throw new Error(`Invalid cron ${name} field "${raw}": step must be a positive integer`)
      }
    }

    let lo: number
    let hi: number
    if (rangePart === '*') {
      lo = range.min
      hi = range.max
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-') as [string, string, ...string[]]
      lo = Number(a)
      hi = Number(b)
      if (!Number.isInteger(lo) || !Number.isInteger(hi)) {
        throw new Error(`Invalid cron ${name} field "${raw}": range bounds must be integers`)
      }
      if (lo > hi) {
        throw new Error(`Invalid cron ${name} field "${raw}": range start ${lo} exceeds end ${hi}`)
      }
    } else {
      const single = Number(rangePart)
      if (!Number.isInteger(single)) {
        throw new Error(`Invalid cron ${name} field "${raw}": "${rangePart}" is not an integer`)
      }
      // A bare number with a step (e.g. `5/15`) means "from 5 to the max, stepping".
      lo = single
      hi = stepPart !== undefined ? range.max : single
    }

    if (lo < range.min || hi > range.max) {
      throw new Error(
        `Invalid cron ${name} field "${raw}": values must be between ${range.min} and ${range.max}`,
      )
    }

    for (let v = lo; v <= hi; v += step) {
      values.add(v)
    }
  }

  return values
}

/**
 * `CronExpression` — the parsed, reusable representation of a five-field cron string. Construct it
 * once and reuse it: {@link CronExpression.isDue} tests a date and {@link CronExpression.nextRunDate}
 * scans forward to the next matching minute. The Mason equivalent of `CronExpression::factory()`.
 */
export class CronExpression {
  /** The matching minutes (0-59). */
  private readonly minutes: Set<number>
  /** The matching hours (0-23). */
  private readonly hours: Set<number>
  /** The matching days of the month (1-31). */
  private readonly daysOfMonth: Set<number>
  /** The matching months (1-12). */
  private readonly months: Set<number>
  /** The matching days of the week (0-6, Sunday = 0). */
  private readonly daysOfWeek: Set<number>
  /** Whether the day-of-month field was restricted (i.e. not a bare `*`). */
  private readonly dayOfMonthRestricted: boolean
  /** Whether the day-of-week field was restricted (i.e. not a bare `*`). */
  private readonly dayOfWeekRestricted: boolean

  /**
   * @param expression A five-field cron string: `"minute hour day-of-month month day-of-week"`.
   * @throws If the expression does not have exactly five fields or any field is malformed.
   */
  constructor(public readonly expression: string) {
    const fields = expression.trim().split(/\s+/)
    if (fields.length !== 5) {
      throw new Error(
        `Invalid cron expression "${expression}": expected 5 fields, got ${fields.length}`,
      )
    }

    const sets = fields.map((field, i) => parseField(field, FIELD_RANGES[i]!, FIELD_NAMES[i]!))

    this.minutes = sets[0]!
    this.hours = sets[1]!
    this.daysOfMonth = sets[2]!
    this.months = sets[3]!
    this.daysOfWeek = sets[4]!

    this.dayOfMonthRestricted = fields[2]! !== '*'
    this.dayOfWeekRestricted = fields[4]! !== '*'
  }

  /** Parse `expression` into a {@link CronExpression}. The `CronExpression::factory` equivalent. */
  static parse(expression: string): CronExpression {
    return new CronExpression(expression)
  }

  /**
   * Whether `date` matches all five fields (UTC, minute-granular). Per the cron convention, when
   * both the day-of-month and day-of-week fields are restricted the date matches if *either* day
   * field matches; when only one is restricted, only that one must match.
   */
  isDue(date: Date): boolean {
    if (!this.minutes.has(date.getUTCMinutes())) return false
    if (!this.hours.has(date.getUTCHours())) return false
    if (!this.months.has(date.getUTCMonth() + 1)) return false

    const domMatch = this.daysOfMonth.has(date.getUTCDate())
    const dowMatch = this.daysOfWeek.has(date.getUTCDay())

    if (this.dayOfMonthRestricted && this.dayOfWeekRestricted) {
      return domMatch || dowMatch
    }
    if (this.dayOfMonthRestricted) return domMatch
    if (this.dayOfWeekRestricted) return dowMatch
    return true
  }

  /**
   * The next minute at or after `from` that satisfies the expression. Scans forward minute by minute
   * (with the seconds/millis floored to the start of the minute) and is bounded so an impossible
   * expression throws rather than spinning forever. The `CronExpression::getNextRunDate` equivalent.
   */
  nextRunDate(from: Date): Date {
    const candidate = new Date(from.getTime())
    candidate.setUTCSeconds(0, 0)

    // Four years of minutes is well past any reachable schedule (covers leap-year day-of-month).
    const maxIterations = 366 * 4 * 24 * 60
    for (let i = 0; i < maxIterations; i++) {
      if (this.isDue(candidate)) {
        return new Date(candidate.getTime())
      }
      candidate.setUTCMinutes(candidate.getUTCMinutes() + 1)
    }

    throw new Error(`Unable to find a next run date for cron expression "${this.expression}"`)
  }
}
