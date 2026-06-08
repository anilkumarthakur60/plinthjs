/**
 * The {@link AsyncDriver} — the default {@link ConcurrencyDriver}, the `Illuminate\Concurrency`
 * "process"/sync-style driver re-imagined for Node's event loop.
 *
 * Node already interleaves awaited work cooperatively, so `run` simply fires every task at once and
 * collects them with `Promise.all` (positional batch) or a keyed gather (record batch); two tasks
 * that each `await` independent I/O genuinely overlap, so a batch finishes in about the time of its
 * slowest task rather than the sum. There is no thread boundary, so this driver carries full closure
 * scope and is the right default for I/O-bound fan-out. For CPU-bound parallelism use the
 * {@link WorkerDriver}, which runs each task on its own thread.
 */

import { isArrayBatch } from './driver'

import type { Batch, BatchResult, ConcurrencyDriver, DeferHandle } from './driver'

/**
 * Schedules a callback to run after the current tick. Injectable so tests can drive deferral
 * deterministically; defaults to `queueMicrotask`, which runs the work at the end of the current
 * microtask checkpoint (after the synchronous caller returns, before timers).
 */
export type Scheduler = (callback: () => void) => void

/** Options for an {@link AsyncDriver}. */
export interface AsyncDriverOptions {
  /** How deferred work is scheduled. Defaults to `queueMicrotask`. Injected for deterministic tests. */
  schedule?: Scheduler
}

/** The default {@link Scheduler}: run deferred work at the next microtask checkpoint. */
function defaultSchedule(callback: () => void): void {
  queueMicrotask(callback)
}

/** Run every task concurrently, gathering results in the input batch's shape (array or record). */
async function gather<B extends Batch<unknown>>(tasks: B): Promise<BatchResult<B>> {
  if (isArrayBatch(tasks)) {
    const thunks = tasks as (() => unknown)[]
    const results = await Promise.all(thunks.map((task) => task()))
    return results as BatchResult<B>
  }
  const entries = Object.entries(tasks) as [string, () => unknown][]
  const values = await Promise.all(entries.map(([, task]) => task()))
  const result: Record<string, unknown> = {}
  for (const [index, [key]] of entries.entries()) {
    result[key] = values[index]
  }
  return result as BatchResult<B>
}

/**
 * The async {@link ConcurrencyDriver}. `run` overlaps tasks on the event loop and preserves the
 * batch shape; `defer` schedules a fire-and-forget run whose errors are swallowed.
 */
export class AsyncDriver implements ConcurrencyDriver {
  private readonly schedule: Scheduler

  /** @param options Optionally injects the deferral {@link Scheduler} (defaults to `queueMicrotask`). */
  constructor(options: AsyncDriverOptions = {}) {
    this.schedule = options.schedule ?? defaultSchedule
  }

  /**
   * Run every task in `tasks` concurrently via `Promise.all`, resolving to results in the same shape
   * as the input. Rejects with the first rejection if any task throws — the `Concurrency::run`
   * equivalent.
   */
  run<B extends Batch<unknown>>(tasks: B): Promise<BatchResult<B>> {
    return gather(tasks)
  }

  /**
   * Schedule `tasks` to run after the current tick, fire-and-forget. Returns a {@link DeferHandle}
   * whose `invoke()` forces the run early and awaits it; deferred errors are swallowed so they never
   * crash the process — the `Concurrency::defer` equivalent.
   */
  defer(tasks: Batch<unknown>): DeferHandle {
    return new AsyncDeferHandle(() => gather(tasks), this.schedule)
  }
}

/**
 * The {@link DeferHandle} for the async driver. Auto-fires the deferred run once at the next tick and
 * exposes `invoke()` to force/await it now. The underlying promise is built lazily and shared via
 * `??=`, so the batch runs exactly once regardless of whether the scheduler or an explicit `invoke()`
 * wins the race; all settlement (including rejection) is swallowed into a resolved `void`.
 */
class AsyncDeferHandle implements DeferHandle {
  private settled: Promise<void> | undefined

  /**
   * @param task     Runs the deferred batch (its result is discarded).
   * @param schedule Schedules the auto-fire after the current tick.
   */
  constructor(
    private readonly task: () => Promise<unknown>,
    schedule: Scheduler,
  ) {
    schedule(() => {
      void this.invoke()
    })
  }

  /** Force the deferred run (once) and resolve when it settles. Never rejects; idempotent. */
  invoke(): Promise<void> {
    this.settled ??= this.fire()
    return this.settled
  }

  /** Run the batch a single time, swallowing any rejection into a resolved `void`. */
  private async fire(): Promise<void> {
    try {
      await this.task()
    } catch {
      // Deferred work is fire-and-forget: a failing task must not crash the process.
    }
  }
}
