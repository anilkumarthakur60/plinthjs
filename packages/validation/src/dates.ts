/**
 * Dependency-free date parsing for the `date` rule family — the slice of PHP's `strtotime()` /
 * `DateTime::createFromFormat()` that `Illuminate\Validation\Concerns\ValidatesAttributes` relies
 * on. Supports ISO 8601, `Y-m-d`, `Y-m-d H:i:s`, `d/m/Y`-style token formats, and the relative
 * keywords `now`/`today`/`tomorrow`/`yesterday`. Anything date-only or zone-less parses as UTC so
 * comparisons between two parsed values are deterministic.
 */

/** The regex fragment each supported `DateTime::createFromFormat` token matches. */
const TOKEN_PATTERNS: Record<string, string> = {
  Y: String.raw`(\d{4})`,
  m: String.raw`(\d{2})`,
  d: String.raw`(\d{2})`,
  H: String.raw`(\d{2})`,
  i: String.raw`(\d{2})`,
  s: String.raw`(\d{2})`,
}

/** A full ISO 8601 datetime (with `T` separator and optional fraction/offset). */
const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/

/** The number of days in a month of a given year (handles leap years). */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * Parse a string against a `DateTime::createFromFormat`-style format using the tokens
 * `Y m d H i s` (all other characters match literally). Returns the epoch milliseconds (UTC) when
 * the string matches the format *and* denotes a real calendar date, `null` otherwise — the
 * behaviour the `date_format` rule needs from PHP's strict format parsing.
 */
export function parseDateFormat(value: string, format: string): number | null {
  const order: string[] = []
  let pattern = '^'
  for (const char of format) {
    const tokenPattern = TOKEN_PATTERNS[char]
    if (tokenPattern === undefined) {
      pattern += char.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
    } else {
      order.push(char)
      pattern += tokenPattern
    }
  }
  pattern += '$'

  const match = new RegExp(pattern).exec(value)
  if (!match) return null

  const parts: Record<string, number> = { Y: 1970, m: 1, d: 1, H: 0, i: 0, s: 0 }
  for (const [position, token] of order.entries()) {
    parts[token] = Number(match[position + 1])
  }

  const year = parts['Y']!
  const month = parts['m']!
  const day = parts['d']!
  const hour = parts['H']!
  const minute = parts['i']!
  const second = parts['s']!

  if (month < 1 || month > 12) return null
  if (day < 1 || day > daysInMonth(year, month)) return null
  if (hour > 23 || minute > 59 || second > 59) return null

  return Date.UTC(year, month - 1, day, hour, minute, second)
}

/** Resolve a relative date keyword (`now`/`today`/`tomorrow`/`yesterday`) to epoch ms, or `null`. */
function parseRelative(value: string): number | null {
  const now = Date.now()
  switch (value.toLowerCase()) {
    case 'now': {
      return now
    }
    case 'today': {
      return startOfUtcDay(now)
    }
    case 'tomorrow': {
      return startOfUtcDay(now) + 86_400_000
    }
    case 'yesterday': {
      return startOfUtcDay(now) - 86_400_000
    }
    default: {
      return null
    }
  }
}

/** Midnight UTC of the day containing the given epoch milliseconds. */
function startOfUtcDay(epochMs: number): number {
  return Math.floor(epochMs / 86_400_000) * 86_400_000
}

/**
 * Parse any value the date rules accept into epoch milliseconds, or `null` when it is not a
 * recognisable date. Accepts `Date` instances, relative keywords, `Y-m-d`, `Y-m-d H:i:s`,
 * `d/m/Y`, and full ISO 8601 strings — the pragmatic subset of PHP's `strtotime()` the
 * `date`/`before`/`after` rules need.
 */
export function parseDate(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isNaN(ms) ? null : ms
  }
  if (typeof value !== 'string' || value.trim() === '') return null

  const input = value.trim()
  const relative = parseRelative(input)
  if (relative !== null) return relative

  return (
    parseDateFormat(input, 'Y-m-d') ??
    parseDateFormat(input, 'Y-m-d H:i:s') ??
    parseDateFormat(input, 'd/m/Y') ??
    parseIsoDatetime(input)
  )
}

/** Parse a full ISO 8601 datetime via `Date.parse`, returning `null` for anything else. */
function parseIsoDatetime(input: string): number | null {
  if (!ISO_DATETIME_RE.test(input)) return null
  const ms = Date.parse(input)
  return Number.isNaN(ms) ? null : ms
}
