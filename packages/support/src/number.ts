/**
 * `Num` — number formatting helpers, the Laravel `Illuminate\Support\Number` equivalent.
 * Named `Num` to avoid shadowing the global `Number`.
 */

export const Num = {
  /** Locale-aware number formatting. */
  format(val: number, opts: { locale?: string; maximumFractionDigits?: number } = {}): string {
    const { locale = 'en-US', maximumFractionDigits } = opts
    return new Intl.NumberFormat(locale, { maximumFractionDigits }).format(val)
  },

  /** Currency formatting via `Intl`. */
  currency(val: number, currency?: string, locale?: string): string {
    return new Intl.NumberFormat(locale ?? 'en-US', {
      style: 'currency',
      currency: currency ?? 'USD',
    }).format(val)
  },

  /** Percentage formatting; `val` is a whole percent (e.g. `25` → "25%"). */
  percentage(val: number, precision?: number, locale?: string): string {
    const digits = precision ?? 0
    return new Intl.NumberFormat(locale ?? 'en-US', {
      style: 'percent',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(val / 100)
  },

  /** Ordinal suffix: 1 → "1st", 2 → "2nd", 11 → "11th". */
  ordinal(val: number): string {
    const abs = Math.abs(val) % 100
    const last = abs % 10
    const suffix =
      abs >= 11 && abs <= 13
        ? 'th'
        : last === 1
          ? 'st'
          : last === 2
            ? 'nd'
            : last === 3
              ? 'rd'
              : 'th'
    return `${val}${suffix}`
  },

  /** Human file size: 1024 → "1 KB". */
  fileSize(bytes: number, precision?: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
    let size = bytes
    let i = 0
    while (size >= 1024 && i < units.length - 1) {
      size /= 1024
      i++
    }
    const digits = i === 0 ? 0 : (precision ?? 0)
    return `${size.toFixed(digits)} ${units[i] ?? ''}`
  },

  /** Abbreviate large numbers: 1200 → "1.2K", 1_000_000 → "1M". */
  abbreviate(val: number, precision?: number): string {
    const tiers = [
      { v: 1e12, s: 'T' },
      { v: 1e9, s: 'B' },
      { v: 1e6, s: 'M' },
      { v: 1e3, s: 'K' },
    ]
    for (const { v, s } of tiers) {
      if (Math.abs(val) >= v) {
        return `${Number.parseFloat((val / v).toFixed(precision ?? 1))}${s}`
      }
    }
    return String(val)
  },

  /** Clamp `val` into the inclusive range `[min, max]`. */
  clamp(val: number, min: number, max: number): number {
    return Math.min(Math.max(val, min), max)
  },

  /**
   * Spell an integer in English words (US style — no "and"), e.g. `1234` →
   * "one thousand two hundred thirty-four". English-only.
   *
   * Non-integer input is truncated toward zero and only the integer part is spelled.
   * `options.after`: when `value <= after`, returns the numeral form via {@link Num.format}.
   * `options.until`: when `value >= until`, returns the numeral form via {@link Num.format}.
   */
  spell(value: number, options: { after?: number; until?: number } = {}): string {
    const { after, until } = options
    if (after !== undefined && value <= after) return Num.format(value)
    if (until !== undefined && value >= until) return Num.format(value)

    const int = Math.trunc(value)
    if (int === 0) return 'zero'

    const negative = int < 0
    let remaining = Math.abs(int)

    const groups: string[] = []
    let scaleIndex = 0
    while (remaining > 0) {
      const chunk = remaining % 1000
      if (chunk > 0) {
        groups.unshift(spellChunk(chunk) + (SPELL_SCALES[scaleIndex] ?? ''))
      }
      remaining = Math.floor(remaining / 1000)
      scaleIndex++
    }

    const words = groups.join(' ')
    return negative ? `negative ${words}` : words
  },

  /**
   * Human-readable words for large numbers, e.g. `1_230_000` (precision 2) →
   * "1.23 million". Numbers below 1000 are returned via {@link Num.format}.
   *
   * `precision` sets the fractional digits (default 0). When `maxPrecision` is given the
   * fractional part is capped at it and trailing zeros are trimmed.
   */
  forHumans(value: number, precision?: number, maxPrecision?: number): string {
    if (Math.abs(value) < 1000) return Num.format(value)

    const negative = value < 0
    let scaled = Math.abs(value)
    let unitIndex = -1
    while (scaled >= 1000 && unitIndex < FOR_HUMANS_UNITS.length - 1) {
      scaled /= 1000
      unitIndex++
    }

    const digits = maxPrecision ?? precision ?? 0
    let formatted = scaled.toFixed(digits)
    if (maxPrecision !== undefined && formatted.includes('.')) {
      formatted = formatted.replace(/\.?0+$/, '')
    }

    const sign = negative ? '-' : ''
    return `${sign}${formatted} ${FOR_HUMANS_UNITS[unitIndex] ?? ''}`
  },

  /**
   * Split the range `[0, to]` into `[start, end]` pairs of width `by`. Each subsequent
   * pair starts at the previous end plus `offset` (default 1); the final pair's end is
   * clamped to `to`. Mirrors Laravel's `Number::pairs`.
   */
  pairs(to: number, by: number, offset?: number): [number, number][] {
    const result: [number, number][] = []
    const step = by + (offset ?? 1)
    for (let start = 0; start < to; start += step) {
      result.push([start, Math.min(start + by, to)])
    }
    return result
  },

  /**
   * Best-effort parse of an integer from a string: strips grouping separators, currency
   * symbols, spaces, and any other non `[0-9+-]` characters, then {@link Number.parseInt}.
   * Returns `NaN` when unparseable. English-only best effort — there is no `Intl` reverse
   * parser, so `locale` is accepted but unused.
   */
  parseInt(value: string, locale?: string): number {
    void locale
    const cleaned = value.replaceAll(/[^\d+-]/g, '')
    return Number.parseInt(cleaned, 10)
  },

  /**
   * Best-effort parse of a float from a string: like {@link Num.parseInt} but keeps a
   * single decimal point. Returns `NaN` when unparseable. English-only best effort, so
   * `locale` is accepted but unused.
   */
  parseFloat(value: string, locale?: string): number {
    void locale
    const cleaned = value.replaceAll(/[^\d+.-]/g, '')
    const firstDot = cleaned.indexOf('.')
    const normalized =
      firstDot === -1
        ? cleaned
        : cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replaceAll('.', '')
    return Number.parseFloat(normalized)
  },
} as const

/** Scale words for {@link Num.spell}, indexed by 3-digit group (`''`, ` thousand`, …). */
const SPELL_SCALES: readonly string[] = [
  '',
  ' thousand',
  ' million',
  ' billion',
  ' trillion',
  ' quadrillion',
  ' quintillion',
]

/** Unit words for {@link Num.forHumans}, indexed by powers of one thousand. */
const FOR_HUMANS_UNITS: readonly string[] = [
  'thousand',
  'million',
  'billion',
  'trillion',
  'quadrillion',
]

/** 0–19 spelled out (English). */
const SPELL_ONES: readonly string[] = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]

/** Tens words spelled out (English), indexed by the tens digit (`SPELL_TENS[2]` → "twenty"). */
const SPELL_TENS: readonly string[] = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
]

/** Spell a number in `[0, 999]` (no leading "zero" for 0 — callers skip empty chunks). */
function spellChunk(value: number): string {
  const parts: string[] = []
  const hundreds = Math.floor(value / 100)
  const rest = value % 100

  if (hundreds > 0) parts.push(`${SPELL_ONES[hundreds]!} hundred`)

  if (rest > 0 && rest < 20) {
    parts.push(SPELL_ONES[rest]!)
  } else if (rest >= 20) {
    const tens = Math.floor(rest / 10)
    const ones = rest % 10
    parts.push(ones > 0 ? `${SPELL_TENS[tens]!}-${SPELL_ONES[ones]!}` : SPELL_TENS[tens]!)
  }

  return parts.join(' ')
}
