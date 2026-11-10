/**
 * Log levels — the PSR-3 / Monolog severity ladder Plinth's logger speaks. These mirror
 * `Psr\Log\LogLevel` and the `Illuminate\Log` channel methods (`Log::debug`, `Log::error`, …):
 * eight named severities ordered from the chattiest (`debug`) to the most urgent (`emergency`).
 *
 * A {@link Handler} compares a record's level against its own threshold using the numeric
 * {@link LEVEL_SEVERITY} map, so "handle records at/above `warning`" is a single integer compare.
 */

/**
 * The eight PSR-3 log levels — the `Psr\Log\LogLevel` equivalent. Listed here in ascending
 * severity (`debug` is least severe, `emergency` most), which is also the iteration order of
 * {@link LOG_LEVELS}.
 */
export type LogLevel =
  | 'debug'
  | 'info'
  | 'notice'
  | 'warning'
  | 'error'
  | 'critical'
  | 'alert'
  | 'emergency'

/** Every {@link LogLevel} in ascending-severity order — handy for iteration and validation. */
export const LOG_LEVELS: readonly LogLevel[] = [
  'debug',
  'info',
  'notice',
  'warning',
  'error',
  'critical',
  'alert',
  'emergency',
] as const satisfies readonly LogLevel[]

/**
 * Numeric severity of each {@link LogLevel}, mirroring Monolog's integer levels (`DEBUG = 100` …
 * `EMERGENCY = 800`). Higher means more urgent; thresholds compare with `>=`.
 */
export const LEVEL_SEVERITY: Record<LogLevel, number> = {
  debug: 100,
  info: 200,
  notice: 250,
  warning: 300,
  error: 400,
  critical: 500,
  alert: 550,
  emergency: 600,
} as const satisfies Record<LogLevel, number>

/** The numeric severity for a {@link LogLevel} — the Monolog `Level::toMonologLevel()` equivalent. */
export function severityOf(level: LogLevel): number {
  return LEVEL_SEVERITY[level]
}

/**
 * Whether `level` is at or above `threshold` in severity — the predicate a {@link Handler} uses to
 * decide if it should handle a record. `emergency` is `>=` everything; `debug` only `>=` itself.
 */
export function meetsThreshold(level: LogLevel, threshold: LogLevel): boolean {
  return LEVEL_SEVERITY[level] >= LEVEL_SEVERITY[threshold]
}

/** Whether `value` is one of the eight {@link LogLevel}s — a narrowing type guard. */
export function isLogLevel(value?: unknown): value is LogLevel {
  return typeof value === 'string' && value in LEVEL_SEVERITY
}
