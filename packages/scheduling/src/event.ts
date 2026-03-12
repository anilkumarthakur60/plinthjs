/**
 * A single scheduled task — the Mason equivalent of `Illuminate\Console\Scheduling\Event`. An
 * {@link Event} pairs a {@link CronExpression} (its cadence) with a callback to run and a
 * descriptive name. The fluent cadence helpers (`dailyAt`, `weeklyOn`, `everyFiveMinutes`, …) each
 * *replace* the underlying expression, mirroring Laravel's `$schedule->command(...)->dailyAt(...)`.
 */

import { CronExpression } from './cron'

/** The callback an {@link Event} runs when it fires. May be sync or async; its result is awaited. */
export type EventCallback = () => unknown | Promise<unknown>

/** Day-of-week constants for {@link Event.weeklyOn}, mirroring Laravel's `Schedule::SUNDAY` etc. */
export const Weekday = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
} as const

/** Parse and validate a `"HH:MM"` 24-hour time string into its hour/minute parts. */
function parseTime(time: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (match === null) {
    throw new Error(`Invalid time "${time}": expected "HH:MM"`)
  }
  const hour = Number(match[1]!)
  const minute = Number(match[2]!)
  if (hour > 23 || minute > 59) {
    throw new Error(`Invalid time "${time}": hour must be 0-23 and minute 0-59`)
  }
  return { hour, minute }
}

/**
 * `Event` — one scheduled task. Construct it with a callback (and optionally a starting cron
 * expression, defaulting to every minute), then shape its cadence fluently. The cadence helpers
 * return `this`, so calls chain: `event.dailyAt('13:30')`.
 */
export class Event {
  /** The cron expression that decides when this event is due. */
  private cronExpression: CronExpression

  /** A human-readable label for the event (a command name or caller-supplied description). */
  public description: string | null

  /**
   * @param callback   The work to perform when the event fires.
   * @param expression The starting cron expression. Defaults to `"* * * * *"` (every minute).
   */
  constructor(
    public readonly callback: EventCallback,
    expression = '* * * * *',
  ) {
    this.cronExpression = new CronExpression(expression)
    this.description = null
  }

  /** The current cron expression string driving this event. */
  get expression(): string {
    return this.cronExpression.expression
  }

  /** Attach a human-readable name/description, returning `this`. The `->name()`/`->description()`. */
  named(description: string): this {
    this.description = description
    return this
  }

  /** Set an explicit five-field cron expression. The `->cron()` equivalent. */
  cron(expression: string): this {
    this.cronExpression = new CronExpression(expression)
    return this
  }

  /** Run every minute (`* * * * *`). */
  everyMinute(): this {
    return this.cron('* * * * *')
  }

  /** Run every five minutes (`* /5 * * * *`). */
  everyFiveMinutes(): this {
    return this.cron('*/5 * * * *')
  }

  /** Run every ten minutes (`* /10 * * * *`). */
  everyTenMinutes(): this {
    return this.cron('*/10 * * * *')
  }

  /** Run every thirty minutes (`* /30 * * * *`). */
  everyThirtyMinutes(): this {
    return this.cron('*/30 * * * *')
  }

  /** Run once an hour at minute 0 (`0 * * * *`). */
  hourly(): this {
    return this.cron('0 * * * *')
  }

  /** Run once an hour at the given minute (`{min} * * * *`). */
  hourlyAt(minute: number): this {
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
      throw new Error(`Invalid minute "${minute}": must be 0-59`)
    }
    return this.cron(`${minute} * * * *`)
  }

  /** Run once a day at midnight (`0 0 * * *`). */
  daily(): this {
    return this.cron('0 0 * * *')
  }

  /** Run once a day at the given `"HH:MM"` time (`{min} {hour} * * *`). */
  dailyAt(time: string): this {
    const { hour, minute } = parseTime(time)
    return this.cron(`${minute} ${hour} * * *`)
  }

  /** Run once a week at midnight on Sunday (`0 0 * * 0`). */
  weekly(): this {
    return this.cron('0 0 * * 0')
  }

  /** Run once a week on `day` (0-6, Sunday = 0) at the given `"HH:MM"` time. */
  weeklyOn(day: number, time = '0:00'): this {
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new Error(`Invalid day-of-week "${day}": must be 0-6`)
    }
    const { hour, minute } = parseTime(time)
    return this.cron(`${minute} ${hour} * * ${day}`)
  }

  /** Run once a month at midnight on the 1st (`0 0 1 * *`). */
  monthly(): this {
    return this.cron('0 0 1 * *')
  }

  /** Whether this event is due to run at `date`. Delegates to the underlying {@link CronExpression}. */
  isDue(date: Date): boolean {
    return this.cronExpression.isDue(date)
  }

  /** The next {@link Date} at or after `from` this event will run. */
  nextRunDate(from: Date): Date {
    return this.cronExpression.nextRunDate(from)
  }

  /** Invoke the event's callback, awaiting an async result. Returns whatever the callback returns. */
  async run(): Promise<unknown> {
    return await this.callback()
  }
}
