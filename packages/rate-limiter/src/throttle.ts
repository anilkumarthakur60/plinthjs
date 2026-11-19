import type { RateLimiter, ThrottleOutcome } from './rate-limiter'

/**
 * Bind a named limiter to a plain function a middleware can call with the request. This package
 * knows nothing about HTTP: the function takes any payload (the request) and returns a
 * {@link ThrottleOutcome}, so an HTTP layer only needs this structural shape:
 *
 * ```ts
 * const check = throttleUsing(limiter, 'api')
 * const outcome = check(req)
 * if (!outcome.allowed) return outcome.response ?? tooManyRequests(outcome.retryAfter)
 * ```
 *
 * The named limiter's resolver receives the same payload, so `Limit.by(req.ip())` scopes per client.
 */
export function throttleUsing(
  limiter: RateLimiter,
  name: string,
): (payload?: unknown) => ThrottleOutcome {
  return (payload?: unknown): ThrottleOutcome => limiter.consume(name, payload)
}
