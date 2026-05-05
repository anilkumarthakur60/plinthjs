/**
 * Named rate-limit configuration — the Laravel `Illuminate\Cache\RateLimiting\Limit` equivalent. A
 * {@link Limit} is the immutable value a named limiter resolver returns: how many attempts are
 * allowed (`maxAttempts`) before lockout, and how long the decay window lasts (`decaySeconds`).
 * The static factories ({@link Limit.perMinute}, {@link Limit.perHour}, {@link Limit.perDay},
 * {@link Limit.none}) mirror Laravel's fluent constructors.
 */

/** Seconds in one minute — the base decay window for {@link Limit.perMinute}. */
const SECONDS_PER_MINUTE = 60
/** Seconds in one hour. */
const SECONDS_PER_HOUR = 3600
/** Seconds in one day. */
const SECONDS_PER_DAY = 86_400

/**
 * `Limit` — a single rate-limit rule, the `Illuminate\Cache\RateLimiting\Limit` equivalent. Pairs a
 * maximum attempt count with the decay window (in seconds) it applies over. Construct via the
 * static factories rather than `new` for the Laravel-style fluent reads (`Limit.perMinute(60)`).
 */
export class Limit {
  /**
   * @param maxAttempts  The number of attempts allowed within the window before lockout. A value of
   *                     `Number.POSITIVE_INFINITY` (see {@link Limit.none}) means unlimited.
   * @param decaySeconds The length of the decay window in seconds; once it elapses, attempts reset.
   */
  constructor(
    readonly maxAttempts: number,
    readonly decaySeconds: number = SECONDS_PER_MINUTE,
  ) {}

  /**
   * Allow `maxAttempts` attempts per minute — the `Limit::perMinute` equivalent.
   *
   * @param maxAttempts The number of attempts allowed each minute.
   */
  static perMinute(maxAttempts: number): Limit {
    return new Limit(maxAttempts, SECONDS_PER_MINUTE)
  }

  /**
   * Allow `maxAttempts` attempts per `minutes`-minute window — the `Limit::perMinutes` equivalent.
   *
   * @param minutes     The length of the decay window in minutes.
   * @param maxAttempts The number of attempts allowed within the window.
   */
  static perMinutes(minutes: number, maxAttempts: number): Limit {
    return new Limit(maxAttempts, minutes * SECONDS_PER_MINUTE)
  }

  /**
   * Allow `maxAttempts` attempts per hour — the `Limit::perHour` equivalent.
   *
   * @param maxAttempts The number of attempts allowed each hour.
   * @param hours       The number of hours the window spans (defaults to 1).
   */
  static perHour(maxAttempts: number, hours = 1): Limit {
    return new Limit(maxAttempts, hours * SECONDS_PER_HOUR)
  }

  /**
   * Allow `maxAttempts` attempts per day — the `Limit::perDay` equivalent.
   *
   * @param maxAttempts The number of attempts allowed each day.
   * @param days        The number of days the window spans (defaults to 1).
   */
  static perDay(maxAttempts: number, days = 1): Limit {
    return new Limit(maxAttempts, days * SECONDS_PER_DAY)
  }

  /**
   * An unlimited limit that never locks out — the `Limit::none` equivalent. Backed by an infinite
   * `maxAttempts` so {@link RateLimiter.tooManyAttempts} is always `false`.
   */
  static none(): Limit {
    return new Limit(Number.POSITIVE_INFINITY, SECONDS_PER_MINUTE)
  }
}
