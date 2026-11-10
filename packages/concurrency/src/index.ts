/**
 * @plinthjs/concurrency — the Laravel `Illuminate\Concurrency` equivalent, dependency-free (Node
 * built-ins only).
 *
 * Run a batch of tasks concurrently and collect their results in the same shape ({@link Concurrency}
 * `run`), or schedule them after the response, fire-and-forget (`defer`). Two drivers ship:
 * {@link AsyncDriver} (the default — cooperative overlap on the event loop, ideal for I/O fan-out)
 * and {@link WorkerDriver} (true parallelism via `node:worker_threads`, for CPU-bound work; its tasks
 * must be self-contained — see the worker-driver docs). The {@link ConcurrencyManager} resolves named
 * drivers with a configurable default, mirroring the repo's other managers.
 *
 * `Concurrency` is a process-wide default manager for quick use (`Concurrency.run([...])`); construct
 * your own {@link ConcurrencyManager} when you need a non-default driver or custom configuration.
 */

import { ConcurrencyManager } from './manager'

/** The Plinth version this build of `concurrency` ships with. */
export const VERSION = '0.1.0'

/**
 * Process-wide default {@link ConcurrencyManager} — the `Concurrency` facade equivalent. Uses the
 * `async` driver by default; call `Concurrency.driver('worker')` for thread parallelism, or build a
 * dedicated {@link ConcurrencyManager} for custom configuration.
 */
export const Concurrency: ConcurrencyManager = new ConcurrencyManager()

export { AsyncDriver, type AsyncDriverOptions, type Scheduler } from './async-driver'
export {
  type Batch,
  type BatchResult,
  type ConcurrencyDriver,
  type DeferHandle,
  type ElementResult,
  isArrayBatch,
  type Task,
} from './driver'
export { ConcurrencyManager, type ConcurrencyManagerOptions, type DriverFactory } from './manager'
export {
  WorkerDriver,
  type WorkerDriverOptions,
  type WorkerJob,
  workerJob,
  type WorkerTask,
} from './worker-driver'
