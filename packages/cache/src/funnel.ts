/**
 * `ConcurrencyLimiter` - the `Cache::funnel` builder: at most `limit` callers run a section at the
 * same time, the others wait for a free slot. Each slot is a cache lock, so the limit holds across
 * processes when the store is shared.
 */

import type { ArrayLockOptions, Lock } from './lock'

/** Thrown by {@link ConcurrencyLimiter.run} when no slot freed up within the wait and no failure callback was given. */
export class LimiterTimeoutError extends Error {
  constructor(name: string, seconds: number) {
    super(`Timed out after ${String(seconds)}s waiting for a free slot in funnel [${name}].`)
    this.name = 'LimiterTimeoutError'
  }
}

export class ConcurrencyLimiter {
  private maxSlots = 1
  private releaseSeconds = 60
  private waitSeconds = 3
  private readonly now: () => number
  private readonly retryAfterMs: number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    private readonly makeLock: (slot: string, seconds: number) => Lock,
    private readonly name: string,
    options: ArrayLockOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.retryAfterMs = options.retryAfterMs ?? 250
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /** How many callers may be inside at once. */
  limit(slots: number): this {
    if (!Number.isInteger(slots) || slots < 1)
      throw new RangeError('A funnel limit must be a positive whole number.')
    this.maxSlots = slots
    return this
  }

  /** Seconds after which a held slot frees itself, so a crashed holder cannot block it for good. */
  releaseAfter(seconds: number): this {
    this.releaseSeconds = seconds
    return this
  }

  /** Seconds to wait for a free slot before giving up. */
  block(seconds: number): this {
    this.waitSeconds = seconds
    return this
  }

  /**
   * Run `callback` once a slot is free. When none frees up within the wait, runs `failure` instead
   * (returning its result) or, without one, throws {@link LimiterTimeoutError}.
   */
  async run<T, F = never>(
    callback: () => T | Promise<T>,
    failure?: () => F | Promise<F>,
  ): Promise<T | F> {
    const deadline = this.now() + this.waitSeconds * 1000
    for (;;) {
      for (let index = 0; index < this.maxSlots; index += 1) {
        const lock = this.makeLock(`funnel:${this.name}:${String(index)}`, this.releaseSeconds)
        if (await lock.acquire()) {
          try {
            return await callback()
          } finally {
            await lock.release()
          }
        }
      }
      if (this.now() >= deadline) {
        if (failure !== undefined) return failure()
        throw new LimiterTimeoutError(this.name, this.waitSeconds)
      }
      await this.sleep(this.retryAfterMs)
    }
  }
}
