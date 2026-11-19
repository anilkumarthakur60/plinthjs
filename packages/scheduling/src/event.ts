/**
 * A single scheduled task - the Plinth equivalent of a conventional task scheduler. An
 * {@link Event} pairs a {@link CronExpression} (its cadence) with a callback to run and a
 * descriptive name. The fluent cadence helpers (`dailyAt`, `weeklyOn`, `everyFiveMinutes`, …) each
 * *replace* the underlying expression, mirroring the usual `$schedule->command(...)->dailyAt(...)`.
 */

import { CronExpression } from './cron'
import { DefaultLockStore } from './lock'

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
 * async; the {@link Event.filtersPass} check awaits each. Mirrors the usual filter/reject closures.
 */
export type EventCondition = () => boolean | Promise<boolean>

/**
 * An output sink for {@link Event.sendOutputTo} / {@link Event.appendOutputTo}: a dependency-free
 * seam that receives whatever string the event's callback returns. Plinth keeps this a callback
 * (rather than a file path) so output routing stays testable without touching the filesystem - the
 * analogue of the usual `sendOutputTo($path)`, with the sink standing in for the file. May be sync
 * or async; its result is awaited.
 */
export type OutputSink = (output: string) => unknown

/**
 * A ping seam for {@link Event.pingBefore} / {@link Event.thenPing}: a dependency-free callback fired
 * before/after a run. Plinth injects a callback instead of performing a real HTTP request, so health-check pings stay testable and free of deps. May
 * be sync or async; its result is awaited.
 */
export type EventPing = () => unknown

/**
 * A `() => Date` clock seam. The {@link Event} reads "now" through this for its wall-clock gates
 * ({@link Event.between} / {@link Event.unlessBetween}), so those windows can be exercised with a
 * fake clock in tests rather than real timers. Defaults to `() => new Date()`.
 */
export type Clock = () => Date

/** Day-of-week constants for {@link Event.weeklyOn}, mirroring the usual `Schedule::SUNDAY` etc. */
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

const zoneFormatters = new Map<string, Intl.DateTimeFormat>()

/** A cached `Intl.DateTimeFormat` for an IANA zone; throws a RangeError for an unknown name. */
function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zoneFormatters.get(timeZone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
    zoneFormatters.set(timeZone, formatter)
  }
  return formatter
}

/**
 * The wall-clock time in `timeZone` re-expressed as a `Date` whose UTC fields hold that wall time,
 * so the UTC-based cron and window helpers can be reused unchanged. `undefined` means UTC.
 */
function wallClock(instant: Date, timeZone: string | undefined): Date {
  if (timeZone === undefined || timeZone === 'UTC') {
    return instant
  }
  const parts: Record<string, number> = {}
  for (const part of zoneFormatter(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value)
    }
  }
  return new Date(
    Date.UTC(parts['year']!, parts['month']! - 1, parts['day'], parts['hour'], parts['minute']),
  )
}

/** The inverse of {@link wallClock}: the instant at which `timeZone` shows the given wall time. */
function instantFromWallClock(wall: Date, timeZone: string | undefined): Date {
  if (timeZone === undefined || timeZone === 'UTC') {
    return wall
  }
  let guess = wall.getTime()
  // Two passes settle the offset across a DST boundary.
  for (let i = 0; i < 2; i++) {
    guess = wall.getTime() - (wallClock(new Date(guess), timeZone).getTime() - guess)
  }
  return new Date(guess)
}

/** Minutes since UTC midnight for `date` - the comparable unit behind the time-of-day windows. */
function minutesOfDay(date: Date): number {
  return date.getUTCHours() * 60 + date.getUTCMinutes()
}

/** Zero-pad a small non-negative integer to two digits, for the one-server lock's minute stamp. */
function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

let warnedDefaultStore = false
let warningHandler: ((message: string) => void) | undefined

/** Override how the one-time default-lock-store warning is reported (default: `process.emitWarning`). */
export function setSchedulingWarningHandler(
  handler: ((message: string) => void) | undefined,
): void {
  warningHandler = handler
}

/** Re-arm the one-time warning (for tests). */
export function resetSchedulingWarnings(): void {
  warnedDefaultStore = false
}

function warnDefaultLockStore(feature: string): void {
  if (warnedDefaultStore) return
  warnedDefaultStore = true
  const message = `Schedule ${feature} is using the default in-memory lock store, which only coordinates within this process. Pass a shared LockStore (for example one backed by Redis or your cache) to new Schedule(store) so it works across processes and servers.`
  if (warningHandler === undefined) {
    process.emitWarning(message, 'PlinthSchedulingWarning')
  } else {
    warningHandler(message)
  }
}

/** Whether `date` falls on the final calendar day of its (UTC) month, e.g. the 30th in June. */
function isLastDayOfMonth(date: Date): boolean {
  const probe = new Date(date)
  probe.setUTCDate(date.getUTCDate() + 1)
  return probe.getUTCMonth() !== date.getUTCMonth()
}

/** Convert a `"HH:MM"` string to minutes since midnight, for the time-of-day window comparisons. */
function timeToMinutes(time: string): number {
  const { hour, minute } = parseTime(time)
  return hour * 60 + minute
}

/**
 * Whether `minute` (minutes since midnight) lies in the inclusive window `[start, end]`. When
 * `end < start` the window is taken to wrap past midnight, so e.g. 22:00-02:00 includes 23:30.
 */
function inTimeWindow(minute: number, start: number, end: number): boolean {
  return start <= end ? minute >= start && minute <= end : minute >= start || minute <= end
}

/**
 * `Event` - one scheduled task. Construct it with a callback (and optionally a starting cron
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

  /**
   * How long (in seconds) the overlap lock from {@link Event.withoutOverlapping} lives before it is
   * treated as stale, so a crashed run cannot wedge it forever. Mirrors the usual default of 1440
   * minutes (24 h). Only consulted when {@link Event.preventOverlapping} is set.
   */
  private overlapTtlSeconds = 24 * 60 * 60

  /** Whether {@link Event.onOneServer} restricts the event to a single runner. The `->onOneServer`. */
  private runOnOneServer = false

  /**
   * Whether the event is flagged to run detached/in the background, the `->runInBackground()` marker.
   * Plinth exposes the flag (read via {@link Event.runsInBackground}) as a seam; the runner decides
   * what "background" means for its host, exactly as most frameworks hand the decision to its process layer.
   */
  private background = false

  /** The set of environment names this event may run in, or `null` when it runs in any. */
  private allowedEnvironments: ReadonlySet<string> | null = null

  /** The current environment name, consulted by the {@link Event.environments} gate. */
  private currentEnvironment: string | null = null

  /** IANA zone the cadence and wall-clock gates are evaluated in; `undefined` means UTC. */
  private zone: string | undefined

  /** True when no lock store was injected, i.e. overlap/one-server locks are per-process only. */
  private readonly defaultLockStore: boolean

  /** The clock supplying "now" for the wall-clock gates ({@link Event.between} / unlessBetween). */
  private clock: Clock = () => new Date()

  /** Sinks that receive the callback's string output. The `->sendOutputTo`/`->appendOutputTo`. */
  private readonly outputSinks: OutputSink[] = []

  /** Pings fired before the callback runs. The `->pingBefore()` equivalent. */
  private readonly beforePings: EventPing[] = []

  /** Pings fired after the callback completes (success or failure). The `->thenPing()` equivalent. */
  private readonly afterPings: EventPing[] = []

  /** Predicates that must *all* pass for the event to run. */
  private readonly filters: EventCondition[] = []

  /** Predicates that, if *any* passes, stop the event from running. */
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
    private readonly lockStore: LockStore = new DefaultLockStore(),
  ) {
    this.defaultLockStore = lockStore instanceof DefaultLockStore
    this.cronExpression = new CronExpression(expression)
    this.description = null
  }

  /** The current cron expression string driving this event. */
  get expression(): string {
    return this.cronExpression.expression
  }

  /**
   * Evaluate this event's cadence and its {@link Event.between}, {@link Event.unlessBetween} and
   * {@link Event.lastDayOfMonth} gates in an IANA time zone (e.g. `'America/New_York'`) instead of
   * UTC, so `dailyAt('09:00')` means 09:00 there, daylight saving included. The default is UTC.
   *
   * @throws {RangeError} for an unknown zone name.
   */
  timezone(timeZone: string): this {
    zoneFormatter(timeZone)
    this.zone = timeZone
    return this
  }

  /** The configured IANA zone, or `'UTC'` when none was set. */
  getTimezone(): string {
    return this.zone ?? 'UTC'
  }

  /** The event clock's current wall time in the configured zone (UTC fields hold the local time). */
  private wallNow(): Date {
    return wallClock(this.clock(), this.zone)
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

  /** Run every two minutes (`* /2 * * * *`). */
  everyTwoMinutes(): this {
    return this.cron('*/2 * * * *')
  }

  /** Run every five minutes (`* /5 * * * *`). */
  everyFiveMinutes(): this {
    return this.cron('*/5 * * * *')
  }

  /** Run every ten minutes (`* /10 * * * *`). */
  everyTenMinutes(): this {
    return this.cron('*/10 * * * *')
  }

  /** Run every fifteen minutes (`* /15 * * * *`). */
  everyFifteenMinutes(): this {
    return this.cron('*/15 * * * *')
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

  /**
   * Run twice a day, at minute 0 of the two given hours (`0 {first},{second} * * *`). Hours default
   * to `1` and `13`, matching the usual `twiceDaily()` defaults.
   */
  twiceDaily(first = 1, second = 13): this {
    for (const hour of [first, second]) {
      if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
        throw new Error(`Invalid hour "${hour}": must be 0-23`)
      }
    }
    return this.cron(`0 ${first},${second} * * *`)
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

  /** Run once a month on day-of-month `day` (1-31) at the given `"HH:MM"` time. */
  monthlyOn(day: number, time = '0:00'): this {
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      throw new Error(`Invalid day-of-month "${day}": must be 1-31`)
    }
    const { hour, minute } = parseTime(time)
    return this.cron(`${minute} ${hour} ${day} * *`)
  }

  /**
   * Run on the final calendar day of every month at the given `"HH:MM"` time. The cron part matches
   * days 28-31; a wall-clock gate ({@link Event.filtersPass}, read through the event's clock) then
   * keeps only the actual last day, so February and the 30-day months are handled correctly without a
   * cron `L` token. The `->lastDayOfMonth()` equivalent.
   */
  lastDayOfMonth(time = '0:00'): this {
    const { hour, minute } = parseTime(time)
    this.cron(`${minute} ${hour} 28-31 * *`)
    return this.when(() => isLastDayOfMonth(this.wallNow()))
  }

  /** Run once a quarter, at midnight on the 1st of Jan/Apr/Jul/Oct (`0 0 1 1,4,7,10 *`). */
  quarterly(): this {
    return this.cron('0 0 1 1,4,7,10 *')
  }

  /** Run once a year, at midnight on January 1st (`0 0 1 1 *`). */
  yearly(): this {
    return this.cron('0 0 1 1 *')
  }

  /**
   * Replace a single field of the current cron expression in place, leaving the others untouched.
   * The shared primitive behind {@link Event.at}, {@link Event.days}, {@link Event.weekdays} and
   * {@link Event.weekends} - the analogue of the usual `Event::spliceIntoPosition()`.
   *
   * @param position Field index: 0 = minute, 1 = hour, 2 = day-of-month, 3 = month, 4 = day-of-week.
   * @param value    The new value for that field.
   */
  private spliceIntoPosition(position: number, value: string): this {
    const fields = this.expression.split(/\s+/)
    fields[position] = value
    return this.cron(fields.join(' '))
  }

  /**
   * Set the time of day the event runs to `"HH:MM"`, rewriting only the minute and hour fields and
   * preserving the rest of the cadence. The `->at()` / `->dailyAt()`-without-resetting equivalent.
   */
  at(time: string): this {
    const { hour, minute } = parseTime(time)
    this.spliceIntoPosition(0, String(minute))
    return this.spliceIntoPosition(1, String(hour))
  }

  /**
   * Restrict the event to the given day(s) of the week (0-6, Sunday = 0), rewriting only the
   * day-of-week field. Accepts any number of days, e.g. `days(Weekday.Monday, Weekday.Friday)`. The
   * `->days()` equivalent.
   */
  days(...days: number[]): this {
    if (days.length === 0) {
      throw new Error('days() requires at least one day-of-week')
    }
    for (const day of days) {
      if (!Number.isInteger(day) || day < 0 || day > 6) {
        throw new Error(`Invalid day-of-week "${day}": must be 0-6`)
      }
    }
    return this.spliceIntoPosition(4, days.join(','))
  }

  /** Restrict the event to weekdays (Monday-Friday), rewriting only the day-of-week field. */
  weekdays(): this {
    return this.spliceIntoPosition(4, '1-5')
  }

  /** Restrict the event to weekends (Saturday and Sunday), rewriting only the day-of-week field. */
  weekends(): this {
    return this.spliceIntoPosition(4, '0,6')
  }

  /**
   * Guard the event with its {@link LockStore} so it never overlaps itself: a run that starts while a
   * previous one is still in flight is skipped (the lock is released in a `finally`). When
   * `expiresMinutes` is given, the lock is taken with that time-to-live so a crashed run cannot wedge
   * it forever. The `->withoutOverlapping()`.
   */
  withoutOverlapping(expiresMinutes?: number): this {
    this.warnIfDefaultStore('withoutOverlapping()')
    this.preventOverlapping = true
    if (expiresMinutes !== undefined) {
      if (!Number.isFinite(expiresMinutes) || expiresMinutes <= 0) {
        throw new Error(`Invalid expiresMinutes "${expiresMinutes}": must be a positive number`)
      }
      this.overlapTtlSeconds = expiresMinutes * 60
    }
    return this
  }

  /**
   * Restrict the event to a single runner: across machines sharing the {@link LockStore}, only the
   * one that wins the lock executes; the rest skip. The lock is *not* released after the run and
   * carries a TTL keyed to the due minute, so exactly one server runs the task per due window - the
   * `->onOneServer()` equivalent.
   */
  onOneServer(): this {
    this.warnIfDefaultStore('onOneServer()')
    this.runOnOneServer = true
    return this
  }

  /** One-time warning that the default in-memory store cannot coordinate across processes. */
  private warnIfDefaultStore(feature: string): void {
    if (this.defaultLockStore) {
      warnDefaultLockStore(feature)
    }
  }

  /** Flag the event to run detached/in the background; read the flag via {@link Event.runsInBackground}. */
  runInBackground(): this {
    this.background = true
    return this
  }

  /** Whether {@link Event.runInBackground} flagged this event to run detached. */
  runsInBackground(): boolean {
    return this.background
  }

  /**
   * The lock key for this event's overlap mutex. Derived from the description (or, failing that, the
   * cron expression) so the *same logical task* shares one lock across runs. The Plinth analogue of
   * `Event::mutexName()`.
   */
  mutexName(): string {
    return `plinth/schedule-${this.description ?? this.expression}`
  }

  /**
   * The lock key for {@link Event.onOneServer}, derived from {@link Event.mutexName} plus the given
   * minute so each due window has its own single-server claim. The analogue of the `Event::mutexNameWithExpression()` for one-server runs.
   */
  oneServerKey(now: Date): string {
    const stamp = `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}`
    return `${this.mutexName()}-${stamp}`
  }

  /**
   * Register a predicate the event must satisfy to run; all `when` predicates must pass. The
   * `->when()` equivalent.
   */
  when(callback: EventCondition): this {
    this.filters.push(callback)
    return this
  }

  /**
   * Register a predicate that, if it passes, prevents the event from running. The `->skip()`
   * equivalent.
   */
  skip(callback: EventCondition): this {
    this.rejects.push(callback)
    return this
  }

  /**
   * Set the clock seam ({@link Clock}) supplying "now" for the wall-clock windows
   * ({@link Event.between} / {@link Event.unlessBetween}). Inject a fake clock in tests to exercise
   * those windows deterministically. Returns `this`.
   */
  useClock(clock: Clock): this {
    this.clock = clock
    return this
  }

  /**
   * Limit the event to run only when the current wall-clock time falls inside the inclusive
   * `"HH:MM"`-`"HH:MM"` window, evaluated through the event's {@link Clock}. A window whose end is
   * before its start wraps past midnight (e.g. `between('22:00', '02:00')`). Registers a
   * {@link Event.when} gate, so it composes with cron dueness. The `->between()` equivalent.
   */
  between(start: string, end: string): this {
    const startMinutes = timeToMinutes(start)
    const endMinutes = timeToMinutes(end)
    return this.when(() => inTimeWindow(minutesOfDay(this.wallNow()), startMinutes, endMinutes))
  }

  /**
   * The inverse of {@link Event.between}: skip the event whenever the current wall-clock time falls
   * inside the inclusive `"HH:MM"`-`"HH:MM"` window (wrapping past midnight when end < start),
   * evaluated through the event's {@link Clock}. Registers a {@link Event.skip} gate. The
   * `->unlessBetween()` equivalent.
   */
  unlessBetween(start: string, end: string): this {
    const startMinutes = timeToMinutes(start)
    const endMinutes = timeToMinutes(end)
    return this.skip(() => inTimeWindow(minutesOfDay(this.wallNow()), startMinutes, endMinutes))
  }

  /** Set the current environment name, consulted by the {@link Event.environments} gate. Returns `this`. */
  useEnvironment(environment: string): this {
    this.currentEnvironment = environment
    return this
  }

  /**
   * Limit the event to the given environment name(s): it runs only when the current environment (set
   * via {@link Event.useEnvironment}, or by the owning {@link Schedule}) is one of them. With no
   * current environment set, the gate passes. Registers a {@link Event.when} gate. The `->environments()` equivalent.
   */
  environments(...environments: string[]): this {
    this.allowedEnvironments = new Set(environments)
    return this.when(() => {
      const current = this.currentEnvironment
      const allowed = this.allowedEnvironments
      if (current === null || allowed === null) {
        return true
      }
      return allowed.has(current)
    })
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
   * Route the event's output to `sink`, a `(output: string) => void` seam that receives whatever
   * string the callback returns (a non-string result is ignored). Replaces any previously configured
   * sinks. Plinth keeps this a callback rather than a file path so output routing stays testable
   * without the filesystem - the `->sendOutputTo()` equivalent. See {@link Event.appendOutputTo} to
   * add a sink without clearing the others.
   */
  sendOutputTo(sink: OutputSink): this {
    this.outputSinks.length = 0
    this.outputSinks.push(sink)
    return this
  }

  /** Add an output sink without clearing existing ones. The `->appendOutputTo()` equivalent. */
  appendOutputTo(sink: OutputSink): this {
    this.outputSinks.push(sink)
    return this
  }

  /** Register a ping to fire before the callback runs. The `->pingBefore()` equivalent (a seam, not HTTP). */
  pingBefore(ping: EventPing): this {
    this.beforePings.push(ping)
    return this
  }

  /** Register a ping to fire after the callback completes. The `->thenPing()` equivalent (a seam, not HTTP). */
  thenPing(ping: EventPing): this {
    this.afterPings.push(ping)
    return this
  }

  /**
   * Register `ping` to fire before the callback runs, but only when `condition` is true at
   * registration time. The `->pingBeforeIf($value, $url)` equivalent - a false condition registers
   * nothing. Returns `this`.
   */
  pingBeforeIf(condition: boolean, ping: EventPing): this {
    return condition ? this.pingBefore(ping) : this
  }

  /**
   * Register `ping` to fire after the callback completes, but only when `condition` is true at
   * registration time. The `->thenPingIf($value, $url)` equivalent - a false condition registers
   * nothing. Returns `this`.
   */
  thenPingIf(condition: boolean, ping: EventPing): this {
    return condition ? this.thenPing(ping) : this
  }

  /**
   * Register `ping` to fire only when the callback completes without throwing - the
   * `->pingOnSuccess($url)` equivalent, built on {@link Event.onSuccess} exactly as most frameworks build
   * its success ping on the success hooks. Returns `this`.
   */
  pingOnSuccess(ping: EventPing): this {
    return this.onSuccess(ping)
  }

  /**
   * Register `ping` to fire only when the callback throws - the `->pingOnFailure($url)` equivalent,
   * built on {@link Event.onFailure}. Returns `this`.
   */
  pingOnFailure(ping: EventPing): this {
    return this.onFailure(() => ping())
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
    return this.cronExpression.isDue(wallClock(now, this.zone))
  }

  /** The next {@link Date} at or after `from` this event will run. */
  nextRunDate(from: Date): Date {
    if (this.zone === undefined) {
      return this.cronExpression.nextRunDate(from)
    }
    const next = this.cronExpression.nextRunDate(wallClock(from, this.zone))
    return instantFromWallClock(next, this.zone)
  }

  /**
   * The condition-aware entry point: run only when the event is {@link Event.isDue due} at `now`
   * and its {@link Event.when} / {@link Event.skip} / {@link Event.between} / {@link Event.environments}
   * gates pass. This is what a scheduler tick should call. Resolves `{ ran: false }` when skipped
   * (including by a lock) and `{ ran: true, result }` otherwise; errors propagate as in {@link Event.run}.
   */
  async runIfDue(now: Date): Promise<{ ran: boolean; result?: unknown }> {
    if (!this.isDue(now) || !(await this.filtersPass())) {
      return { ran: false }
    }
    const result = await this.run(now)
    return { ran: true, result }
  }

  /**
   * Execute the event's callback with its full lifecycle. **Unconditional:** it ignores the cron
   * expression and every run-time gate; use {@link Event.runIfDue} for the due-and-conditions path.
   * The steps are:
   *
   * 1. Acquire the {@link Event.onOneServer} lock (skipping, returning `undefined`, if another runner
   *    already holds this due window) and then the {@link Event.withoutOverlapping} lock (skipping if
   *    a prior run is still in flight). The one-server lock is keyed to `now`'s minute and is *not*
   *    released, so only one runner claims each window; the overlap lock is released in `finally`.
   * 2. Fire {@link Event.pingBefore} pings, then {@link Event.before} hooks.
   * 3. Await the callback; route a string result to every {@link Event.sendOutputTo} /
   *    {@link Event.appendOutputTo} sink; fire {@link Event.onSuccess} (or {@link Event.onFailure}
   *    with the error and re-throw).
   * 4. Always fire {@link Event.after} hooks and {@link Event.thenPing} pings, and release the overlap
   *    lock, in `finally`.
   *
   * Returns the callback's result. Run-time gates ({@link Event.when} / {@link Event.skip}, and the
   * {@link Event.between} / {@link Event.environments} gates built on them) are *not* checked here.
   *
   * @param now The reference instant for the {@link Event.onOneServer} lock window. Defaults to the
   *            event's {@link Clock}, so the existing zero-argument `run()` call site keeps working.
   */
  async run(now?: Date): Promise<unknown> {
    const reference = now ?? this.clock()

    if (this.runOnOneServer && !this.lockStore.acquire(this.oneServerKey(reference), 60)) {
      return undefined
    }
    if (
      this.preventOverlapping &&
      !this.lockStore.acquire(this.mutexName(), this.overlapTtlSeconds)
    ) {
      return undefined
    }

    try {
      for (const ping of this.beforePings) {
        await ping()
      }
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

      if (typeof result === 'string') {
        for (const sink of this.outputSinks) {
          await sink(result)
        }
      }

      for (const hook of this.successCallbacks) {
        await hook()
      }
      return result
    } finally {
      for (const hook of this.afterCallbacks) {
        await hook()
      }
      for (const ping of this.afterPings) {
        await ping()
      }
      if (this.preventOverlapping) {
        this.lockStore.release(this.mutexName())
      }
    }
  }
}
