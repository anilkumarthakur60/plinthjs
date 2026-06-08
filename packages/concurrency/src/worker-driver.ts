/**
 * The {@link WorkerDriver} — a {@link ConcurrencyDriver} that runs each task on its own
 * `node:worker_threads` worker for *true* parallelism, the CPU-bound counterpart to the
 * {@link AsyncDriver}. Loosely the `Illuminate\Concurrency` "process" driver, but using threads
 * rather than forked PHP CLI processes.
 *
 * ## Hard limitation: tasks must be self-contained
 *
 * A worker runs in a separate JS realm with no access to the caller's scope, so a normal closure
 * *cannot* cross the boundary — its captured variables would be lost. A worker task is therefore a
 * {@link WorkerTask}: a plain function (no closed-over variables, no `this`) whose source is captured
 * with `Function.prototype.toString`, shipped to the worker, and re-evaluated there. It receives one
 * **structured-cloneable** argument (the `payload`) and must return a structured-cloneable value
 * (anything `postMessage` can clone — primitives, plain objects/arrays, `Map`/`Set`, etc.; not
 * functions, class instances, or DOM/Node handles).
 *
 * Everything the task needs must arrive via `payload` or be created inside the function body (it may
 * `require`/`import` modules itself). Capturing an outer variable will throw a `ReferenceError`
 * *inside the worker*, surfaced as a rejected `run`.
 *
 * The shape contract matches the other drivers: an array batch resolves to an array (same order), a
 * record batch to a record (same keys); the first failing task rejects `run`. `defer` runs the batch
 * fire-and-forget and swallows errors.
 */

import { Worker } from 'node:worker_threads'

import { isArrayBatch } from './driver'

import type { Batch, BatchResult, ConcurrencyDriver, DeferHandle } from './driver'

/**
 * A task for the {@link WorkerDriver}: a self-contained function evaluated inside a worker. It must
 * not capture outer scope (see the module docs) and is called with a single structured-cloneable
 * `payload`; its return value (or the value it resolves to) is structured-clone-copied back.
 *
 * @typeParam P Type of the structured-cloneable payload passed in.
 * @typeParam R Type of the structured-cloneable result returned.
 */
export type WorkerTask<P, R> = (payload: P) => R | Promise<R>

/** A {@link WorkerTask} paired with the `payload` it should be invoked with inside the worker. */
export interface WorkerJob<P, R> {
  /** The self-contained function to evaluate and run in the worker. */
  readonly task: WorkerTask<P, R>
  /** The structured-cloneable argument passed to {@link WorkerJob.task} inside the worker. */
  readonly payload: P
}

/** Options for a {@link WorkerDriver}. */
export interface WorkerDriverOptions {
  /**
   * Milliseconds before a worker is force-terminated and its job rejected. Omit (or pass a
   * non-positive value) to wait indefinitely. Guards against a task that never settles.
   */
  timeoutMs?: number
}

/** Convenience constructor for a {@link WorkerJob} (keeps `P`/`R` inferred at the call site). */
export function workerJob<P, R>(task: WorkerTask<P, R>, payload: P): WorkerJob<P, R> {
  return { task, payload }
}

/**
 * The worker bootstrap: a self-contained CJS script passed inline as the worker's `eval: true`
 * source. It receives `{ source, payload }` through `workerData`, reconstructs the task function from
 * its source, invokes it with the payload, and posts back `{ ok, value }` or `{ ok: false, error }`.
 *
 * Reconstruction uses `(0, eval)(...)` on the captured source — unavoidable for re-hydrating a
 * function across the thread boundary, and confined here to the worker realm.
 */
const WORKER_BOOTSTRAP = `
const { parentPort, workerData } = require('node:worker_threads')
;(async () => {
  try {
    const fn = (0, eval)('(' + workerData.source + ')')
    const value = await fn(workerData.payload)
    parentPort.postMessage({ ok: true, value })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const stack = error instanceof Error ? error.stack : undefined
    parentPort.postMessage({ ok: false, message, stack })
  }
})()
`

/** The message a worker posts back: a success carrying `value`, or a failure carrying error details. */
type WorkerMessage = { ok: true; value: unknown } | { ok: false; message: string; stack?: string }

/**
 * Run a single {@link WorkerJob} on a fresh worker and resolve to its result. The worker is always
 * terminated (success, failure, error event, or timeout) before the promise settles, so no thread
 * leaks. A worker-side throw is rehydrated into an `Error` (preserving the original message/stack).
 */
function runJob<P, R>(job: WorkerJob<P, R>, timeoutMs: number): Promise<R> {
  return new Promise<R>((resolve, reject) => {
    const worker = new Worker(WORKER_BOOTSTRAP, {
      eval: true,
      workerData: { source: job.task.toString(), payload: job.payload },
    })

    let timer: NodeJS.Timeout | undefined
    let done = false
    const finish = (settle: () => void): void => {
      if (done) return
      done = true
      if (timer !== undefined) clearTimeout(timer)
      void worker.terminate().finally(settle)
    }

    worker.on('message', (message: WorkerMessage) => {
      if (message.ok) {
        finish(() => {
          resolve(message.value as R)
        })
      } else {
        const error = new Error(message.message)
        if (message.stack !== undefined) error.stack = message.stack
        finish(() => {
          reject(error)
        })
      }
    })
    worker.on('error', (error) => {
      finish(() => {
        reject(error)
      })
    })
    worker.on('exit', (code) => {
      if (code !== 0) {
        finish(() => {
          reject(new Error(`Worker stopped with exit code ${code}.`))
        })
      }
    })

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        finish(() => {
          reject(new Error(`Worker task timed out after ${timeoutMs}ms.`))
        })
      }, timeoutMs)
    }
  })
}

/** Run every job in the batch on parallel workers, gathering results in the batch's shape. */
async function gatherJobs<B extends Batch<unknown>>(
  tasks: B,
  timeoutMs: number,
): Promise<BatchResult<B>> {
  if (isArrayBatch(tasks)) {
    const jobs = tasks as WorkerJob<unknown, unknown>[]
    const results = await Promise.all(jobs.map((job) => runJob(job, timeoutMs)))
    return results as BatchResult<B>
  }
  const entries = Object.entries(tasks) as [string, WorkerJob<unknown, unknown>][]
  const values = await Promise.all(entries.map(([, job]) => runJob(job, timeoutMs)))
  const result: Record<string, unknown> = {}
  for (const [index, [key]] of entries.entries()) {
    result[key] = values[index]
  }
  return result as BatchResult<B>
}

/**
 * The worker-thread {@link ConcurrencyDriver}. Each task runs on its own worker for genuine
 * parallelism. Unlike {@link AsyncDriver}, tasks must be self-contained {@link WorkerJob}s (see the
 * module docs): closures cannot cross the thread boundary.
 *
 * The `B`/`BatchResult<B>` typings are shared with the other drivers so the manager can treat all
 * drivers uniformly; at the worker boundary each task element is a {@link WorkerJob} rather than a
 * bare thunk.
 */
export class WorkerDriver implements ConcurrencyDriver {
  private readonly timeoutMs: number

  /** @param options Optional per-job timeout (`timeoutMs`); without it, jobs wait indefinitely. */
  constructor(options: WorkerDriverOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 0
  }

  /**
   * Run every {@link WorkerJob} in `tasks` on parallel workers and resolve to results in the input's
   * shape (array → array in order, record → record by key). Rejects with the first job's error if
   * any worker throws/times out. Every worker is terminated before the promise settles.
   */
  run<B extends Batch<unknown>>(tasks: B): Promise<BatchResult<B>> {
    return gatherJobs(tasks, this.timeoutMs)
  }

  /**
   * Schedule `tasks` to run on workers after the current tick, fire-and-forget. Returns a
   * {@link DeferHandle} whose `invoke()` forces the run early and awaits it; errors are swallowed so
   * a failing worker never crashes the process.
   */
  defer(tasks: Batch<unknown>): DeferHandle {
    return new WorkerDeferHandle(() => gatherJobs(tasks, this.timeoutMs))
  }
}

/**
 * The {@link DeferHandle} for the worker driver. Auto-fires the deferred batch once at the next
 * macrotask (`setImmediate`, giving spawned workers room before the process may exit) and exposes
 * `invoke()` to force/await it now. The shared promise swallows any rejection into a resolved `void`.
 */
class WorkerDeferHandle implements DeferHandle {
  private settled: Promise<void> | undefined

  /** @param task Runs the deferred worker batch (its result is discarded). */
  constructor(private readonly task: () => Promise<unknown>) {
    setImmediate(() => {
      void this.invoke()
    })
  }

  /** Force the deferred worker run (once) and resolve when it settles. Never rejects; idempotent. */
  invoke(): Promise<void> {
    this.settled ??= this.fire()
    return this.settled
  }

  /** Run the worker batch a single time, swallowing any rejection into a resolved `void`. */
  private async fire(): Promise<void> {
    try {
      await this.task()
    } catch {
      // Deferred work is fire-and-forget: a failing worker must not crash the process.
    }
  }
}
