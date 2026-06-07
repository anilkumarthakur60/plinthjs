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
} as const
