/**
 * @mason/scheduling — the Laravel `Illuminate\Console\Scheduling` equivalent.
 *
 * A from-scratch {@link CronExpression} parser/matcher, the fluent {@link Event} (a cron expression
 * plus a callback and the cadence helpers `dailyAt`/`weeklyOn`/`everyFiveMinutes`/…), and the
 * {@link Schedule} registry that collects events and runs the ones due at a given instant. Every
 * time-aware method takes the reference {@link Date} explicitly, so scheduling stays deterministic
 * in tests — nothing here reads the wall clock by surprise.
 */

/** The Mason version this build of `scheduling` ships with. */
export const VERSION = '0.1.0'

export { CronExpression } from './cron'
export { Event, type EventCallback, Weekday } from './event'
export { Schedule } from './schedule'
