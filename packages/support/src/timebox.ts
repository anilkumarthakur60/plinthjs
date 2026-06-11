/**
 * `Timebox` — guarantee a callback takes *at least* a fixed duration, mirroring Laravel's
 * `Illuminate\Support\Timebox`. Useful for making code constant-time-ish (e.g. padding
 * authentication failures so timing side-channels don't leak whether a user exists).
 *
 * The padding goes through {@link Sleep}, so `Sleep.fake()` makes Timebox fully deterministic in
 * tests.
 */
import { Sleep } from './sleep'

export class Timebox {
  /** Whether the timebox is allowed to return before the minimum duration has elapsed. */
  private earlyReturn = false

  /**
   * Invoke `callback` and pad the total duration to at least `microseconds`. Exceptions thrown by
   * the callback are re-thrown — but only after the padding, so failures take just as long as
   * successes (Laravel's `Timebox::call`).
   */
  async call<T>(callback: (timebox: Timebox) => T | Promise<T>, microseconds: number): Promise<T> {
    const start = performance.now()

    let result: T | undefined
    let caught: unknown
    let failed = false
    try {
      result = await callback(this)
    } catch (error) {
      caught = error
      failed = true
    }

    const elapsedMicroseconds = (performance.now() - start) * 1000
    const remainder = microseconds - elapsedMicroseconds

    if (!this.earlyReturn && remainder > 0) {
      await Sleep.usleep(remainder)
    }

    if (failed) throw caught
    return result as T
  }

  /** Allow the timebox to return as soon as the callback finishes (skip the padding). */
  returnEarly(): this {
    this.earlyReturn = true
    return this
  }

  /** Require the full minimum duration again (the default). */
  dontReturnEarly(): this {
    this.earlyReturn = false
    return this
  }
}
