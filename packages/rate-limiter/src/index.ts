/**
 * @plinthjs/rate-limiter.
 *
 * An in-memory {@link RateLimiter} keyed by string: `hit` increments attempts within a decay
 * window, `tooManyAttempts`/`remaining` report lockout, and `attempt` runs work only while under
 * the limit. Windows expire against an injected `now` clock, so resets are deterministic in tests -
 * nothing here reads the wall clock by surprise. {@link Limit} carries named-limiter config
 * (`Limit.perMinute`/`perHour`/`perDay`) registered through {@link RateLimiter.for}.
 */

/** The Plinth version this build of `rate-limiter` ships with. */
export const VERSION = '0.1.0'

export { GlobalLimit, Limit, type ResponseCallback } from './limit'
export {
  type Clock,
  type LimiterResolver,
  type LimitsResolver,
  RateLimiter,
  type RateLimiterOptions,
  type ResolvedLimit,
  type ThrottleOutcome,
} from './rate-limiter'
export { throttleUsing } from './throttle'
