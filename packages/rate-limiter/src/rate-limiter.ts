/**
 * In-memory rate limiter. Tracks attempt
 * counts per string key inside a decay window: {@link RateLimiter.hit} increments the count and
 * (re)opens the window, {@link RateLimiter.tooManyAttempts} reports lockout, and the window expires
 * against the injected clock so attempts reset once it passes.
 *
 * Time is injected: the constructor takes `{ now?: () => number }` returning epoch milliseconds, so
 * window expiry is deterministic in tests. The default reads the system clock. A named-limiter
 * registry ({@link RateLimiter.for} / {@link RateLimiter.limiter}) mirrors `RateLimiter::for`.
 */

import type { Limit } from './limit'

/** Epoch-millisecond clock - the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/** Number of milliseconds in one second - the unit gap between the clock (ms) and decay (seconds). */
const MILLISECONDS_PER_SECOND = 1000

/** Options for a {@link RateLimiter} - injects the clock so window expiry is testable. */
export interface RateLimiterOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
}

/**
 * A named-limiter resolver - the callback registered with {@link RateLimiter.for}. Given the request
 * payload, it returns the {@link Limit} that
 * applies, mirroring `RateLimiter::for('login', fn ($request) => Limit::perMinute(5))`.
 */
export type LimiterResolver<TPayload = unknown> = (payload?: TPayload) => Limit

/**
 * A named-limiter resolver that may return several {@link Limit}s - the full `RateLimiter::for`
 * shape, where a limiter can layer rules (e.g. per-minute *and* per-day) by returning an array. A
 * plain {@link LimiterResolver} (single {@link Limit}) is assignable here.
 */
export type LimitsResolver<TPayload = unknown> = (payload?: TPayload) => Limit | Limit[]

/** A counter bucket for one key: the attempt count plus the absolute epoch-ms instant it expires. */
interface Bucket {
  /** The number of {@link RateLimiter.hit} calls recorded in the current window. */
  attempts: number
  /** Absolute epoch-ms instant the window resets at; reads/hits past it start a fresh window. */
  expiresAt: number
  /** The window length the bucket was opened with, so a conflicting later `hit` is detectable. */
  decaySeconds: number
}

/** A {@link Limit} paired with the store key it is counted under, from {@link RateLimiter.resolve}. */
export interface ResolvedLimit {
  limit: Limit
  /** The counter key: `name`, the limit's position, and its {@link Limit.key}. */
  key: string
}

/** The result of {@link RateLimiter.consume}: whether the request may proceed and why not. */
export interface ThrottleOutcome {
  /** `true` when every limit had room and a hit was recorded against each. */
  allowed: boolean
  /** Seconds until the blocking window resets (`0` when allowed). */
  retryAfter: number
  /** The ceiling of the blocking limit, or of the tightest limit when allowed. */
  maxAttempts: number
  /** Attempts left under the tightest limit after this request (`0` when blocked). */
  remaining: number
  /** The blocking limit's {@link Limit.response} result, when it set one and the request was blocked. */
  response?: unknown
}

/**
 * `RateLimiter` - an in-memory rate limiter. Each key owns a {@link Bucket}
 * holding its attempt count and the absolute instant its decay window resets. Reads prune an
 * elapsed window first, so a stale key reports zero attempts and is available immediately.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>()
  private readonly registeredLimiters = new Map<string, LimitsResolver>()
  private readonly now: Clock

  /**
   * @param options Injects the clock; defaults to `Date.now` so production reads the wall clock
   *                while tests pass a controllable fake for deterministic window expiry.
   */
  constructor(options: RateLimiterOptions = {}) {
    this.now = options.now ?? Date.now
  }

  /**
   * Increment the attempt count for `key`, opening (or extending past an elapsed) decay window of
   * `decaySeconds`, and return the new count - the `RateLimiter::hit` equivalent. An existing live
   * window keeps its expiry; a missing or elapsed window starts fresh at `decaySeconds` from now.
   *
   * @param key          The throttle key (e.g. `login|127.0.0.1`).
   * @param decaySeconds How long the window lasts when (re)opened. Defaults to 60.
   * @throws {RangeError} when the key already has a live window opened with a different
   *         `decaySeconds`. A window keeps the length it was opened with, so silently ignoring the
   *         new value would hide a misconfiguration; call {@link RateLimiter.resetAttempts} first to
   *         deliberately switch windows.
   */
  hit(key: string, decaySeconds = 60): number {
    const live = this.liveBucket(key)
    if (live === undefined) {
      const bucket: Bucket = {
        attempts: 1,
        expiresAt: this.now() + decaySeconds * MILLISECONDS_PER_SECOND,
        decaySeconds,
      }
      this.buckets.set(key, bucket)
      return bucket.attempts
    }
    if (live.decaySeconds !== decaySeconds) {
      throw new RangeError(
        `Rate limit key "${key}" already has a ${String(live.decaySeconds)}s window; refusing to hit it with decaySeconds=${String(decaySeconds)}. Reset the key first to change the window.`,
      )
    }
    live.attempts += 1
    return live.attempts
  }

  /**
   * The number of attempts recorded for `key` in the current window, or `0` once it has elapsed -
   * the `RateLimiter::attempts` equivalent.
   *
   * @param key The throttle key.
   */
  attempts(key: string): number {
    return this.liveBucket(key)?.attempts ?? 0
  }

  /**
   * Whether `key` has reached or exceeded `maxAttempts` within the current window - the
   * `RateLimiter::tooManyAttempts` equivalent. Always `false` once the window has elapsed.
   *
   * @param key         The throttle key.
   * @param maxAttempts The attempt ceiling before lockout.
   */
  tooManyAttempts(key: string, maxAttempts: number): boolean {
    return this.attempts(key) >= maxAttempts
  }

  /**
   * How many attempts remain for `key` before hitting `maxAttempts` - the `RateLimiter::remaining`
   * / `retriesLeft` equivalent. Never negative; the full allowance once the window has elapsed.
   *
   * @param key         The throttle key.
   * @param maxAttempts The attempt ceiling.
   */
  remaining(key: string, maxAttempts: number): number {
    return Math.max(0, maxAttempts - this.attempts(key))
  }

  /**
   * How many attempts remain for `key` - an alias of {@link RateLimiter.remaining}, mirroring
   * the usual `RateLimiter::retriesLeft`.
   *
   * @param key         The throttle key.
   * @param maxAttempts The attempt ceiling.
   */
  retriesLeft(key: string, maxAttempts: number): number {
    return this.remaining(key, maxAttempts)
  }

  /**
   * Clear the attempt count for `key`, removing its window entirely - the
   * `RateLimiter::resetAttempts` equivalent. Subsequent reads report zero attempts.
   *
   * @param key The throttle key.
   */
  resetAttempts(key: string): void {
    this.buckets.delete(key)
  }

  /**
   * Clear both the attempts and any lockout window for `key` - the `RateLimiter::clear` equivalent.
   * Equivalent to {@link RateLimiter.resetAttempts} for this in-memory store.
   *
   * @param key The throttle key.
   */
  clear(key: string): void {
    this.resetAttempts(key)
  }

  /**
   * The number of whole seconds until `key`'s window resets, or `0` when there is no live window -
   * the `RateLimiter::availableIn` equivalent. Rounds up so a partial second still counts as one.
   *
   * @param key The throttle key.
   */
  availableIn(key: string): number {
    const bucket = this.liveBucket(key)
    if (bucket === undefined) return 0
    return Math.max(0, Math.ceil((bucket.expiresAt - this.now()) / MILLISECONDS_PER_SECOND))
  }

  /**
   * The absolute epoch-ms instant `key`'s window resets at, or the current time when there is no
   * live window - the timestamp companion to {@link RateLimiter.availableIn}.
   *
   * @param key The throttle key.
   */
  availableAt(key: string): number
  /**
   * The absolute epoch-ms instant reached `delaySeconds` from now - the `InteractsWithTime::availableAt`
   * equivalent. With no argument (or `0`) this is simply "now", the instant a freshly opened
   * window would reset against. Selected over the key form by passing a `number`.
   *
   * @param delaySeconds Seconds to add to the current time. Defaults to `0`.
   */
  availableAt(delaySeconds?: number): number
  availableAt(keyOrDelay?: string | number): number {
    if (typeof keyOrDelay === 'string') {
      return this.liveBucket(keyOrDelay)?.expiresAt ?? this.now()
    }
    return this.now() + (keyOrDelay ?? 0) * MILLISECONDS_PER_SECOND
  }

  /**
   * Run `callback` only when `key` is under `maxAttempts` - the `RateLimiter::attempt` equivalent.
   * When allowed, records a {@link RateLimiter.hit} and resolves the callback's result; when already
   * over the limit, resolves `false` without running the callback or recording an attempt.
   *
   * @param key          The throttle key.
   * @param maxAttempts  The attempt ceiling before lockout.
   * @param callback     The work to run while under the limit.
   * @param decaySeconds The window length passed to {@link RateLimiter.hit}. Defaults to 60.
   */
  async attempt<T>(
    key: string,
    maxAttempts: number,
    callback: () => T | Promise<T>,
    decaySeconds = 60,
  ): Promise<T | false> {
    if (this.tooManyAttempts(key, maxAttempts)) return false
    this.hit(key, decaySeconds)
    return callback()
  }

  /**
   * Register a named limiter resolver - the `RateLimiter::for` equivalent. The resolver returns the
   * {@link Limit} (or an array of {@link Limit}s, to layer rules) that applies for a request,
   * retrievable later via {@link RateLimiter.limiter} / {@link RateLimiter.limiters}. Returns `this`
   * for chaining.
   *
   * @param name     The limiter name (e.g. `login`).
   * @param resolver A callback returning the applicable {@link Limit} or array of {@link Limit}s.
   */
  for<TPayload = unknown>(name: string, resolver: LimitsResolver<TPayload>): this {
    this.registeredLimiters.set(name, resolver as LimitsResolver)
    return this
  }

  /**
   * Resolve a registered named limiter to its {@link Limit}, or `undefined` when none is registered
   * under `name` - the `RateLimiter::limiter` equivalent. When the resolver yields several limits, the first is
   * returned; use {@link RateLimiter.limiters} for the full set.
   *
   * @param name    The limiter name passed to {@link RateLimiter.for}.
   * @param payload The optional request payload forwarded to the resolver.
   */
  limiter(name: string, payload?: unknown): Limit | undefined {
    return this.limiters(name, payload)[0]
  }

  /**
   * Resolve a registered named limiter to the full list of {@link Limit}s it applies - the array
   * form of {@link RateLimiter.limiter} that mirrors the usual folding a `Limit`-or-`Limit[]` resolver
   * into an array. An unregistered `name` yields an empty array; a single-{@link Limit} resolver
   * yields a one-element array.
   *
   * @param name    The limiter name passed to {@link RateLimiter.for}.
   * @param payload The optional request payload forwarded to the resolver.
   */
  limiters(name: string, payload?: unknown): Limit[] {
    const resolved = this.registeredLimiters.get(name)?.(payload)
    if (resolved === undefined) return []
    return Array.isArray(resolved) ? resolved : [resolved]
  }

  /**
   * Resolve a named limiter (see {@link RateLimiter.for}) for a request `payload` into its limits
   * paired with their counter keys. An unregistered name yields an empty array. The key combines
   * the name, the limit's position (so layered limits count separately) and {@link Limit.key}.
   */
  resolve(name: string, payload?: unknown): ResolvedLimit[] {
    return this.limiters(name, payload).map((limit, index) => ({
      limit,
      key: `${name}:${String(index)}:${limit.key}`,
    }))
  }

  /**
   * Enforce a named limiter for one request: when any resolved limit is exhausted nothing is
   * recorded and the outcome is blocked (with that limit's {@link Limit.response} result, if any);
   * otherwise one hit is recorded against every limit. An unregistered name allows the request.
   */
  consume(name: string, payload?: unknown): ThrottleOutcome {
    const resolved = this.resolve(name, payload)
    for (const { limit, key } of resolved) {
      if (this.tooManyAttempts(key, limit.maxAttempts)) {
        const retryAfter = this.availableIn(key)
        const outcome: ThrottleOutcome = {
          allowed: false,
          retryAfter,
          maxAttempts: limit.maxAttempts,
          remaining: 0,
        }
        if (limit.responseCallback !== undefined) {
          outcome.response = limit.responseCallback(payload, retryAfter)
        }
        return outcome
      }
    }
    let maxAttempts = Number.POSITIVE_INFINITY
    let remaining = Number.POSITIVE_INFINITY
    for (const { limit, key } of resolved) {
      this.hit(key, limit.decaySeconds)
      const left = this.remaining(key, limit.maxAttempts)
      if (left < remaining) {
        remaining = left
        maxAttempts = limit.maxAttempts
      }
    }
    return { allowed: true, retryAfter: 0, maxAttempts, remaining }
  }

  /**
   * The live bucket for `key`, or `undefined` when missing or its window has elapsed. Prunes an
   * elapsed bucket on access so the next read/hit starts a fresh window.
   */
  private liveBucket(key: string): Bucket | undefined {
    const bucket = this.buckets.get(key)
    if (bucket === undefined) return undefined
    if (bucket.expiresAt <= this.now()) {
      this.buckets.delete(key)
      return undefined
    }
    return bucket
  }
}
