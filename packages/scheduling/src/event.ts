/**
 * A single scheduled task — the Mason equivalent of `Illuminate\Console\Scheduling\Event`. An
 * {@link Event} pairs a {@link CronExpression} (its cadence) with a callback to run and a
 * descriptive name. The fluent cadence helpers (`dailyAt`, `weeklyOn`, `everyFiveMinutes`, …) each
 * *replace* the underlying expression, mirroring Laravel's `$schedule->command(...)->dailyAt(...)`.
 */

import { CronExpression } from './cron'
import { InMemoryLockStore } from './lock'

import type { LockStore } from './lock'

/** The callback an {@link Event} runs when it fires. May be sync or async; its result is awaited. */
export type EventCallback = () => unknown

/**
 * A lifecycle hook fired around an {@link Event}'s execution ({@link Event.before},
 * {@link Event.after}, {@link Event.onSuccess}). May be sync or async; its result is awaited.
 */
export type EventHook = () => unknown

/** A failure hook ({@link Event.onFailure}); receives the thrown error. May be sync or async. */
export type EventFailureHook = (error: unknown) => unknown

/**
 * A run-time gate ({@link Event.when} / {@link Event.skip}). Returns a truthy/falsy verdict, sync or
 * async; the {@link Event.filtersPass} check awaits each. Mirrors Laravel's filter/reject closures.
 */
export type EventCondition = () => boolean | Promise<boolean>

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

  /** Whether {@link Event.withoutOverlapping} guards this event with a lock. The `->withoutOverlapping`. */
  private preventOverlapping = false

  /** Predicates that must *all* pass for the event to run. The Laravel `filters` array. */
  private readonly filters: EventCondition[] = []

  /** Predicates that, if *any* passes, stop the event from running. The Laravel `rejects` array. */
  private readonly rejects: EventCondition[] = []

  /** Hooks run before the callback. The `Event::callBeforeCallbacks` source. */
  private readonly beforeCallbacks: EventHook[] = []

  /** Hooks run after the callback, in a `finally` (success or failure). The `Event::callAfterCallbacks`. */
  private readonly afterCallbacks: EventHook[] = []

  /** Hooks run only when the callback completes without throwing. The `->onSuccess` source. */
  private readonly successCallbacks: EventHook[] = []

  /** Hooks run only when the callback throws, receiving the error. The `->onFailure` source. */
  private readonly failureCallbacks: EventFailureHook[] = []

  /**
   * @param callback   The work to perform when the event fires.
   * @param expression The starting cron expression. Defaults to `"* * * * *"` (every minute).
   * @param lockStore  The mutex backing {@link Event.withoutOverlapping}. Defaults to a private,
   *                   single-process {@link InMemoryLockStore}; a {@link Schedule} injects a shared
   *                   one so its events coordinate overlap through the same store.
   */
  constructor(
    public readonly callback: EventCallback,
    expression = '* * * * *',
    private readonly lockStore: LockStore = new InMemoryLockStore(),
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

  /**
   * Guard the event with its {@link LockStore} so it never overlaps itself: a run that starts while a
   * previous one is still in flight is skipped (the lock is released in a `finally`). The
   * `->withoutOverlapping()` equivalent.
   */
  withoutOverlapping(): this {
    this.preventOverlapping = true
    return this
  }

  /**
   * The lock key for this event's overlap mutex. Derived from the description (or, failing that, the
   * cron expression) so the *same logical task* shares one lock across runs. The Mason analogue of
   * `Event::mutexName()`.
   */
  mutexName(): string {
    return `mason/schedule-${this.description ?? this.expression}`
  }

  /**
   * Register a predicate the event must satisfy to run; all `when` predicates must pass. The
   * `->when()` equivalent (Laravel's `filters`).
   */
  when(callback: EventCondition): this {
    this.filters.push(callback)
    return this
  }

  /**
   * Register a predicate that, if it passes, prevents the event from running. The `->skip()`
   * equivalent (Laravel's `rejects`).
   */
  skip(callback: EventCondition): this {
    this.rejects.push(callback)
    return this
  }

  /** Register a hook to run before the callback. The `->before()` equivalent. */
  before(callback: EventHook): this {
    this.beforeCallbacks.push(callback)
    return this
  }

  /** Register a hook to run after the callback, on success or failure. The `->after()` equivalent. */
  after(callback: EventHook): this {
    this.afterCallbacks.push(callback)
    return this
  }

  /** Register a hook to run only when the callback completes without throwing. The `->onSuccess()`. */
  onSuccess(callback: EventHook): this {
    this.successCallbacks.push(callback)
    return this
  }

  /** Register a hook to run only when the callback throws, receiving the error. The `->onFailure()`. */
  onFailure(callback: EventFailureHook): this {
    this.failureCallbacks.push(callback)
    return this
  }

  /**
   * Whether the run-time gates allow this event to run: every {@link Event.when} predicate passes and
   * no {@link Event.skip} predicate does. Cron due-ness is *not* re-checked here. The
   * `Event::filtersPass()` equivalent.
   */
  async filtersPass(): Promise<boolean> {
    for (const filter of this.filters) {
      if (!(await filter())) {
        return false
      }
    }
    for (const reject of this.rejects) {
      if (await reject()) {
        return false
      }
    }
    return true
  }

  /** Whether this event is due to run at `now`. Delegates to the underlying {@link CronExpression}. */
  isDue(now: Date): boolean {
    return this.cronExpression.isDue(now)
  }

  /** The next {@link Date} at or after `from` this event will run. */
  nextRunDate(from: Date): Date {
    return this.cronExpression.nextRunDate(from)
  }

  /**
   * Execute the event's callback with its full lifecycle: acquire the overlap lock (skipping the run
   * and returning `undefined` if it is held), fire {@link Event.before} hooks, await the callback,
   * then fire {@link Event.onSuccess} (or {@link Event.onFailure} with the error and re-throw),
   * always firing {@link Event.after} hooks and releasing the lock in a `finally`. Returns the
   * callback's result. Run-time gates ({@link Event.when} / {@link Event.skip}) are *not* checked
   * here — callers gate with {@link Event.filtersPass}, mirroring Laravel's scheduler. The
   * `Event::run()` / `CallbackEvent::run()` equivalent.
   */
  async run(): Promise<unknown> {
    if (this.preventOverlapping && !this.lockStore.acquire(this.mutexName())) {
      return undefined
    }

    try {
      for (const hook of this.beforeCallbacks) {
        await hook()
      }

      let result: unknown
      try {
        result = await this.callback()
      } catch (error) {
        for (const hook of this.failureCallbacks) {
          await hook(error)
        }
        throw error
      }

      for (const hook of this.successCallbacks) {
        await hook()
      }
      return result
    } finally {
      for (const hook of this.afterCallbacks) {
        await hook()
      }
      if (this.preventOverlapping) {
        this.lockStore.release(this.mutexName())
      }
    }
  }
}
