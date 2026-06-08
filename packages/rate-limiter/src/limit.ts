/**
 * Named rate-limit configuration — the Laravel `Illuminate\Cache\RateLimiting\Limit` equivalent. A
 * {@link Limit} is the immutable value a named limiter resolver returns: how many attempts are
 * allowed (`maxAttempts`) before lockout, and how long the decay window lasts (`decaySeconds`).
 * The static factories ({@link Limit.perMinute}, {@link Limit.perHour}, {@link Limit.perDay},
 * {@link Limit.none}) mirror Laravel's fluent constructors. Past the count/window, a {@link Limit}
 * also carries the throttle {@link Limit.key} ({@link Limit.by}) it applies to and an optional
 * rejection {@link Limit.responseCallback} ({@link Limit.response}), matching Laravel's fluent reads.
 */

/** Seconds in one minute — the base decay window for {@link Limit.perMinute}. */
const SECONDS_PER_MINUTE = 60
/** Seconds in one hour. */
const SECONDS_PER_HOUR = 3600
/** Seconds in one day. */
const SECONDS_PER_DAY = 86_400

/**
 * A rejection-response builder — the callback passed to {@link Limit.response}. Laravel hands it the
 * request plus the `Retry-After` header bag and returns the HTTP response to send when the limit is
 * hit; here it is generic so the HTTP layer decides the shapes. The return is whatever response
 * value the caller's framework uses.
 *
 * @param payload    The request-like payload that tripped the limit (Laravel passes the request).
 * @param retryAfter The number of seconds until the window resets, for a `Retry-After` header.
 */
export type ResponseCallback<TPayload = unknown, TResponse = unknown> = (
  payload: TPayload | undefined,
  retryAfter: number,
) => TResponse

/**
 * `Limit` — a single rate-limit rule, the `Illuminate\Cache\RateLimiting\Limit` equivalent. Pairs a
 * maximum attempt count with the decay window (in seconds) it applies over. Construct via the
 * static factories rather than `new` for the Laravel-style fluent reads (`Limit.perMinute(60)`).
 */
export class Limit {
  /**
   * The throttle key this limit applies to (e.g. a user id or IP), or `''` for an unkeyed limit —
   * the `Limit::$key` equivalent. Set fluently via {@link Limit.by}; the {@link RateLimiter} folds
   * it into the per-request cache key. Defaults to `''` (unkeyed, like a fresh Laravel `Limit`).
   */
  key = ''

  /**
   * The custom rejection-response builder set via {@link Limit.response}, or `undefined` to use the
   * caller's default 429 — the `Limit::$responseCallback` equivalent. The HTTP layer invokes it when
   * the limit is hit; this package only stores the seam.
   */
  responseCallback: ResponseCallback | undefined = undefined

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
    return new GlobalLimit(Number.POSITIVE_INFINITY, SECONDS_PER_MINUTE)
  }

  /**
   * Set the throttle {@link Limit.key} this limit applies to and return `this` for chaining — the
   * `Limit::by` equivalent. Laravel uses the key to scope a named limiter per user/IP
   * (`Limit::perMinute(5)->by($request->ip())`).
   *
   * @param key The throttle key (e.g. the request IP or authenticated user id).
   */
  by(key: string): this {
    this.key = key
    return this
  }

  /**
   * Register a custom rejection {@link Limit.responseCallback} and return `this` for chaining — the
   * `Limit::response` equivalent. The HTTP layer calls it (with the request and seconds-until-reset)
   * to build the response sent when the limit is hit, instead of the default 429.
   *
   * @param callback Builds the rejection response from the payload and retry-after seconds.
   */
  response(callback: ResponseCallback): this {
    this.responseCallback = callback
    return this
  }
}

/**
 * `GlobalLimit` — a {@link Limit} with no throttle key, the `Illuminate\Cache\RateLimiting\GlobalLimit`
 * equivalent. Laravel returns one from `Limit::none()` and uses it for limiters that apply globally
 * rather than per user/IP; its {@link Limit.key} stays `''` so every request shares one window.
 */
export class GlobalLimit extends Limit {
  /**
   * @param maxAttempts  The number of attempts allowed within the window before lockout.
   * @param decaySeconds The length of the decay window in seconds. Defaults to one minute.
   */
  constructor(maxAttempts: number, decaySeconds: number = SECONDS_PER_MINUTE) {
    super(maxAttempts, decaySeconds)
  }
}
