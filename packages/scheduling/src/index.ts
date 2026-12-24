/**
 * @plinthjs/scheduling.
 *
 * A from-scratch {@link CronExpression} parser/matcher, the fluent {@link Event} (a cron expression
 * plus a callback, the cadence helpers `dailyAt`/`weeklyOn`/`everyFiveMinutes`/…, lifecycle hooks,
 * run-time gates, and overlap prevention), and the {@link Schedule} registry that collects events,
 * reports which are due, and runs them. Every time-aware method takes the reference {@link Date}
 * explicitly, so scheduling stays deterministic in tests - nothing here reads the wall clock by
 * surprise.
 */

/** The Plinth version this build of `scheduling` ships with. */
export const VERSION = '0.1.0'

export { scheduleCommands } from './commands'
export { CronExpression } from './cron'
export {
  type Clock,
  Event,
  type EventCallback,
  type EventCondition,
  type EventFailureHook,
  type EventHook,
  type EventPing,
  type OutputSink,
  resetSchedulingWarnings,
  setSchedulingWarningHandler,
  Weekday,
} from './event'
export { InMemoryLockStore, type LockStore } from './lock'
export { Schedule } from './schedule'
