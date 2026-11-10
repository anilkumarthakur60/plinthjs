/**
 * Named job middleware — the `Illuminate\Queue\Middleware` equivalents, expressed as factory
 * functions producing this package's {@link JobMiddleware} shape: {@link withoutOverlapping}
 * (`WithoutOverlapping`), {@link rateLimited} (`RateLimited`), {@link throttlesExceptions}
 * (`ThrottlesExceptions`), {@link skip} (`Skip`) and {@link skipIfBatchCancelled}
 * (`SkipIfBatchCancelled`).
 *
 * External state comes in through structural seams, never package imports: a {@link LockProvider}
 * (any cache lock with `acquire`/`release` satisfies it) and a {@link RateLimiterLike} (the
 * `@plinthjs/rate-limiter` surface this package needs). When no seam is given, {@link rateLimited} (by
 * limiter name) and {@link throttlesExceptions} fall back to a deterministic in-memory limiter over
 * an injectable {@link Clock}. Because a job's `middleware()` usually returns *fresh* factories per
 * call, share state across job instances by creating the middleware once (module scope) or by
 * injecting the seam.
 */

import type { Job, JobMiddleware } from './job'
import type { Clock } from './queue'

/**
 * The lock seam {@link withoutOverlapping} acquires — compatible with a cache lock by shape
 * (`@plinthjs/cache`'s locks satisfy it via a thin adapter), so this package needs no cache import.
 * `acquire` returns whether the lock was obtained; `ttlSeconds` is the auto-expiry requested via
 * `expireAfter` (`0` means hold until released).
 */
export interface LockProvider {
  /** Try to take the named lock for `ttlSeconds` (`0` = no expiry). `true` when obtained. */
  acquire(key: string, ttlSeconds: number): boolean | Promise<boolean>
  /** Release the named lock. */
  release(key: string): void | Promise<void>
}

/** Options for {@link withoutOverlapping}. */
export interface WithoutOverlappingOptions {
  /** The lock seam overlapping is detected through. Required — locks are external state. */
  lock: LockProvider
  /** Seconds an overlapping job is released for before retrying. Defaults to `0` (immediately due). */
  releaseAfter?: number
  /** Auto-expire the lock after this many seconds (crash safety). Defaults to `0` (no expiry). */
  expireAfter?: number
}

/** The middleware {@link withoutOverlapping} returns, with Laravel's fluent modifiers. */
export interface WithoutOverlappingMiddleware {
  /** The {@link JobMiddleware} call surface. */
  (job: Job, next: () => Promise<void>): Promise<void>
  /** Drop an overlapping job instead of releasing it — the `dontRelease()` equivalent. Chainable. */
  dontRelease(): WithoutOverlappingMiddleware
  /** Seconds an overlapping job is released for — the `releaseAfter()` equivalent. Chainable. */
  releaseAfter(seconds: number): WithoutOverlappingMiddleware
  /** Auto-expire the lock after this many seconds — the `expireAfter()` equivalent. Chainable. */
  expireAfter(seconds: number): WithoutOverlappingMiddleware
}

/**
 * Prevent overlapping executions of the same job — the
 * `Illuminate\Queue\Middleware\WithoutOverlapping` equivalent. The lock key combines the job's class
 * name with the optional `key`, so two `SendInvoice` jobs for the same order share a lock while
 * different orders do not. When the lock is held elsewhere the job is released back onto the queue
 * after `releaseAfter` seconds (or dropped entirely after `dontRelease()`); when acquired, the lock
 * is always released again once the job finishes — success or throw.
 */
export function withoutOverlapping(options: WithoutOverlappingOptions): WithoutOverlappingMiddleware
export function withoutOverlapping(
  key: string,
  options: WithoutOverlappingOptions,
): WithoutOverlappingMiddleware
export function withoutOverlapping(
  keyOrOptions: string | WithoutOverlappingOptions,
  maybeOptions?: WithoutOverlappingOptions,
): WithoutOverlappingMiddleware {
  const key = typeof keyOrOptions === 'string' ? keyOrOptions : undefined
  const options = typeof keyOrOptions === 'string' ? maybeOptions! : keyOrOptions
  const state = {
    dontRelease: false,
    releaseAfter: options.releaseAfter ?? 0,
    expireAfter: options.expireAfter ?? 0,
  }

  const handler = async (job: Job, next: () => Promise<void>): Promise<void> => {
    const lockKey = `plinth-queue-overlap:${job.constructor.name}${key === undefined ? '' : `:${key}`}`
    const acquired = await options.lock.acquire(lockKey, state.expireAfter)
    if (!acquired) {
      if (!state.dontRelease) job.release(state.releaseAfter)
      return
    }
    try {
      await next()
    } finally {
      await options.lock.release(lockKey)
    }
  }

  const middleware: WithoutOverlappingMiddleware = Object.assign(handler, {
    dontRelease(): WithoutOverlappingMiddleware {
      state.dontRelease = true
      return middleware
    },
    releaseAfter(seconds: number): WithoutOverlappingMiddleware {
      state.releaseAfter = seconds
      return middleware
    },
    expireAfter(seconds: number): WithoutOverlappingMiddleware {
      state.expireAfter = seconds
      return middleware
    },
  })
  return middleware
}

/**
 * The rate-limiter seam {@link rateLimited} and {@link throttlesExceptions} consult — the
 * `Illuminate\Cache\RateLimiter` surface this package needs, satisfiable by `@plinthjs/rate-limiter`
 * by shape. `hit` may return anything (Laravel returns the new count); it is awaited so async
 * limiters work too.
 */
export interface RateLimiterLike {
  /** Whether `key` has already been hit `maxAttempts` times within its decay window. */
  tooManyAttempts(key: string, maxAttempts: number): boolean | Promise<boolean>
  /** Record one hit against `key`, expiring after `decaySeconds`. */
  hit(key: string, decaySeconds: number): unknown
  /** Seconds until `key` may be attempted again (`0` when available now). */
  availableIn(key: string): number
  /** Forget every hit against `key` — optional; used to reset state. */
  clear?(key: string): void
}

/**
 * The deterministic in-memory {@link RateLimiterLike} the factories fall back to — hit timestamps
 * pruned against an injectable {@link Clock}, so tests can freeze and advance time.
 */
class InMemoryRateLimiter implements RateLimiterLike {
  /** Hit expiry instants (epoch ms) per key, pruned lazily. */
  private readonly expiries = new Map<string, number[]>()
  private readonly now: Clock

  constructor(now: Clock = Date.now) {
    this.now = now
  }

  /** {@inheritDoc RateLimiterLike.tooManyAttempts} */
  tooManyAttempts(key: string, maxAttempts: number): boolean {
    return this.activeHits(key).length >= maxAttempts
  }

  /** {@inheritDoc RateLimiterLike.hit} */
  hit(key: string, decaySeconds: number): number {
    const hits = this.activeHits(key)
    hits.push(this.now() + decaySeconds * 1000)
    this.expiries.set(key, hits)
    return hits.length
  }

  /** {@inheritDoc RateLimiterLike.availableIn} */
  availableIn(key: string): number {
    const hits = this.activeHits(key)
    if (hits.length === 0) return 0
    return Math.max(Math.ceil((Math.min(...hits) - this.now()) / 1000), 0)
  }

  /** {@inheritDoc RateLimiterLike.clear} */
  clear(key: string): void {
    this.expiries.delete(key)
  }

  /** The unexpired hit instants for `key`, pruning stale ones. */
  private activeHits(key: string): number[] {
    const at = this.now()
    const hits = (this.expiries.get(key) ?? []).filter((expiresAt) => expiresAt > at)
    this.expiries.set(key, hits)
    return hits
  }
}

/**
 * Named in-memory limiters shared across {@link rateLimited} instances — the `RateLimiter::for`
 * registry analogue, so two jobs naming the same limiter share its hit window.
 */
const namedLimiters = new Map<string, InMemoryRateLimiter>()

/** Options for {@link rateLimited}. */
export interface RateLimitedOptions {
  /** The hit key. Defaults to the limiter name (string form) or the job's class name (seam form). */
  key?: string
  /** Hits allowed per decay window. Defaults to `60`. */
  maxAttempts?: number
  /** Seconds a hit stays counted. Defaults to `60`. */
  decaySeconds?: number
  /** Clock for the in-memory limiter the string form falls back to. Defaults to `Date.now`. */
  now?: Clock
}

/** The middleware {@link rateLimited} returns, with Laravel's fluent modifier. */
export interface RateLimitedMiddleware {
  /** The {@link JobMiddleware} call surface. */
  (job: Job, next: () => Promise<void>): Promise<void>
  /** Drop a rate-limited job instead of releasing it — the `dontRelease()` equivalent. Chainable. */
  dontRelease(): RateLimitedMiddleware
}

/**
 * Rate limit how often the job runs — the `Illuminate\Queue\Middleware\RateLimited` equivalent.
 * Pass a limiter *name* to use a shared in-memory limiter under that name (the `RateLimited('backups')`
 * style), or inject any {@link RateLimiterLike} seam (`@plinthjs/rate-limiter` fits by shape). While
 * `tooManyAttempts` reports the window is full, the job is released back onto the queue for
 * `availableIn(key)` seconds — Laravel's release-with-delay behaviour — or dropped after
 * `dontRelease()`. Otherwise the window is `hit` and the job runs.
 */
export function rateLimited(
  limiter: string | RateLimiterLike,
  options: RateLimitedOptions = {},
): RateLimitedMiddleware {
  const resolved: RateLimiterLike =
    typeof limiter === 'string' ? resolveNamedLimiter(limiter, options.now) : limiter
  const maxAttempts = options.maxAttempts ?? 60
  const decaySeconds = options.decaySeconds ?? 60
  const state = { dontRelease: false }

  const handler = async (job: Job, next: () => Promise<void>): Promise<void> => {
    const key = `plinth-queue-rate:${options.key ?? (typeof limiter === 'string' ? limiter : job.constructor.name)}`
    if (await resolved.tooManyAttempts(key, maxAttempts)) {
      if (!state.dontRelease) job.release(resolved.availableIn(key))
      return
    }
    await resolved.hit(key, decaySeconds)
    await next()
  }

  const middleware: RateLimitedMiddleware = Object.assign(handler, {
    dontRelease(): RateLimitedMiddleware {
      state.dontRelease = true
      return middleware
    },
  })
  return middleware
}

/** Resolve (building on first use) the shared in-memory limiter registered under `name`. */
function resolveNamedLimiter(name: string, now?: Clock): InMemoryRateLimiter {
  const existing = namedLimiters.get(name)
  if (existing !== undefined) return existing
  const limiter = new InMemoryRateLimiter(now ?? Date.now)
  namedLimiters.set(name, limiter)
  return limiter
}

/** Options for {@link throttlesExceptions}. */
export interface ThrottlesExceptionsOptions {
  /** The throttle key. Defaults to the job's class name (one circuit per job class). */
  key?: string
  /**
   * Shared-state seam tracking exceptions across jobs and processes. Defaults to a private
   * in-memory {@link RateLimiterLike} over `now` — share the *middleware instance* (or inject one
   * seam everywhere) so the circuit spans all jobs it should.
   */
  state?: RateLimiterLike
  /** Clock for the default in-memory state. Defaults to `Date.now`. */
  now?: Clock
}

/** The middleware {@link throttlesExceptions} returns, with Laravel's fluent modifiers. */
export interface ThrottlesExceptionsMiddleware {
  /** The {@link JobMiddleware} call surface. */
  (job: Job, next: () => Promise<void>): Promise<void>
  /** Only count exceptions the filter matches; others rethrow — the `when()` equivalent. Chainable. */
  when(filter: (error: unknown) => boolean): ThrottlesExceptionsMiddleware
  /** Report each counted exception to the callback — the `report()` equivalent. Chainable. */
  report(reporter: (error: unknown) => void): ThrottlesExceptionsMiddleware
  /** Seconds a throwing job is released for before retrying — the `backoff()` equivalent. Chainable. */
  backoff(seconds: number): ThrottlesExceptionsMiddleware
  /** Override the throttle key — the `by()` equivalent. Chainable. */
  by(key: string): ThrottlesExceptionsMiddleware
}

/**
 * Circuit-break a job that keeps throwing — the `Illuminate\Queue\Middleware\ThrottlesExceptions`
 * equivalent. Each counted exception `hit`s the shared window; once `maxAttempts` exceptions land
 * within `decaySeconds`, further jobs are released for the remainder of the window without running.
 * A counted exception does not fail the job: it is released to retry after `backoff()` seconds
 * (`0` by default) without consuming an attempt, mirroring Laravel. Use `when()` to throttle only
 * matching exceptions (others propagate and fail the job normally) and `report()` to observe them.
 */
export function throttlesExceptions(
  maxAttempts = 10,
  decaySeconds = 600,
  options: ThrottlesExceptionsOptions = {},
): ThrottlesExceptionsMiddleware {
  const limiter = options.state ?? new InMemoryRateLimiter(options.now ?? Date.now)
  const state: {
    key: string | undefined
    backoffSeconds: number
    when: ((error: unknown) => boolean) | undefined
    report: ((error: unknown) => void) | undefined
  } = { key: options.key, backoffSeconds: 0, when: undefined, report: undefined }

  const handler = async (job: Job, next: () => Promise<void>): Promise<void> => {
    const key = `plinth-queue-throttle:${state.key ?? job.constructor.name}`
    if (await limiter.tooManyAttempts(key, maxAttempts)) {
      job.release(limiter.availableIn(key))
      return
    }
    try {
      await next()
    } catch (error) {
      if (state.when !== undefined && !state.when(error)) throw error
      await limiter.hit(key, decaySeconds)
      state.report?.(error)
      job.release(state.backoffSeconds)
    }
  }

  const middleware: ThrottlesExceptionsMiddleware = Object.assign(handler, {
    when(filter: (error: unknown) => boolean): ThrottlesExceptionsMiddleware {
      state.when = filter
      return middleware
    },
    report(reporter: (error: unknown) => void): ThrottlesExceptionsMiddleware {
      state.report = reporter
      return middleware
    },
    backoff(seconds: number): ThrottlesExceptionsMiddleware {
      state.backoffSeconds = seconds
      return middleware
    },
    by(key: string): ThrottlesExceptionsMiddleware {
      state.key = key
      return middleware
    },
  })
  return middleware
}

/**
 * Delete the job without executing it when the condition holds — the
 * `Illuminate\Queue\Middleware\Skip::when()` equivalent. Accepts a boolean or a (possibly async)
 * callback receiving the job. A skipped job completes successfully (it is "deleted", never run);
 * when the condition is false the pipeline continues normally.
 */
export function skip(
  condition: boolean | ((job: Job) => boolean | Promise<boolean>),
): JobMiddleware {
  return async (job, next) => {
    const shouldSkip = typeof condition === 'function' ? await condition(job) : condition
    if (shouldSkip) return
    await next()
  }
}

/**
 * Delete the job without executing it when its batch has been cancelled — the
 * `Illuminate\Queue\Middleware\SkipIfBatchCancelled` equivalent. Consults {@link Job.batch}; a job
 * outside any batch always runs.
 */
export function skipIfBatchCancelled(): JobMiddleware {
  return skipIfBatchCancelledHandler
}

/** The single stateless handler every {@link skipIfBatchCancelled} call shares. */
const skipIfBatchCancelledHandler: JobMiddleware = async (job, next) => {
  if (job.batch()?.cancelled() === true) return
  await next()
}
