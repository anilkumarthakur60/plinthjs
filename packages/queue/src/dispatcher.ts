/**
 * The dispatcher, chains and batches — the Laravel `Illuminate\Bus\Dispatcher`,
 * `Illuminate\Bus\PendingChain` and `Illuminate\Bus\Batch`/`PendingBatch` equivalents.
 *
 * {@link Dispatcher.dispatch} hands a single job to a queue (defaulting to a {@link SyncQueue} so
 * dispatch runs inline). {@link Dispatcher.dispatchChain} runs an ordered list of jobs sequentially,
 * stopping at the first failure — the chain equivalent. {@link Dispatcher.batch} builds a
 * {@link Batch} that runs a group of jobs, tracks per-job counters, and fires `then`/`catch`/`finally`
 * callbacks on completion — the bus batch equivalent. Everything stays deterministic: no timers, the
 * default queue runs jobs inline, and counters are plain integers.
 */

import { SyncQueue } from './queue'

import type { Job } from './job'
import type { Queue } from './queue'

/**
 * Run a job once, awaiting it. Resolves on success, rejects with the thrown error. Chains and batches
 * use this directly (rather than the queue's retry loop) so a job's own `tries` still governs retries
 * only when dispatched through a driver, while chain/batch sequencing stays explicit.
 */
async function runJob(job: Job): Promise<void> {
  await job.handle()
}

/** The result of running a {@link Dispatcher.dispatchChain} — how far the chain got. */
export interface ChainResult {
  /** Whether every job in the chain completed successfully. */
  completed: boolean
  /** Number of jobs that ran successfully before the chain stopped (or finished). */
  ran: number
  /** The error that stopped the chain, or `undefined` when it completed. */
  error?: unknown
}

/**
 * `Dispatcher` — the `Illuminate\Bus\Dispatcher`/`Illuminate\Contracts\Bus\Dispatcher` equivalent.
 * Routes jobs to a {@link Queue}, runs chains, and builds batches. Constructed with a default queue
 * (a {@link SyncQueue}, so dispatch runs inline like Laravel's sync connection in tests).
 */
export class Dispatcher {
  private readonly defaultQueue: Queue

  /**
   * @param defaultQueue The queue {@link Dispatcher.dispatch} targets when none is passed. Defaults
   *                     to a fresh {@link SyncQueue}, which runs each job immediately.
   */
  constructor(defaultQueue: Queue = new SyncQueue()) {
    this.defaultQueue = defaultQueue
  }

  /**
   * Dispatch a single job onto a queue — the `dispatch` equivalent. Uses {@link Dispatcher}'s default
   * queue unless an explicit `queue` is supplied. Returns once the queue has accepted (or, for the
   * sync driver, run) the job.
   */
  async dispatch(job: Job, queue: Queue = this.defaultQueue): Promise<void> {
    await queue.push(job)
  }

  /**
   * Run an ordered list of jobs sequentially, stopping at the first failure — the
   * `Bus::chain([...])->dispatch()` equivalent. Each job is awaited before the next starts; a throw
   * halts the chain and the remaining jobs are not run. The thrown error is surfaced on the returned
   * {@link ChainResult} rather than rethrown, so callers can inspect how far the chain progressed.
   */
  async dispatchChain(jobs: readonly Job[]): Promise<ChainResult> {
    let ran = 0
    for (const job of jobs) {
      try {
        await runJob(job)
        ran += 1
      } catch (error) {
        return { completed: false, ran, error }
      }
    }
    return { completed: true, ran }
  }

  /**
   * Build a {@link Batch} over `jobs` — the `Bus::batch([...])` equivalent. The batch is not run until
   * {@link Batch.dispatch} is called; chain {@link Batch.onSuccess}/{@link Batch.onFailure}/
   * {@link Batch.onFinally} first to register completion callbacks.
   */
  batch(jobs: readonly Job[]): Batch {
    return new Batch(jobs)
  }
}

/** A callback invoked with the finished {@link Batch} once all jobs complete successfully. */
export type BatchThenCallback = (batch: Batch) => void | Promise<void>
/** A callback invoked with the {@link Batch} and the first failure's error when any job fails. */
export type BatchCatchCallback = (batch: Batch, error: unknown) => void | Promise<void>
/** A callback invoked with the finished {@link Batch} after it settles, regardless of outcome. */
export type BatchFinallyCallback = (batch: Batch) => void | Promise<void>

/**
 * `Batch` — the `Illuminate\Bus\Batch`/`PendingBatch` equivalent. Holds a group of jobs and, once
 * {@link Batch.dispatch}ed, runs them while tracking {@link Batch.totalJobs}, {@link Batch.pendingJobs},
 * {@link Batch.processedJobs} and {@link Batch.failedJobs}. Register completion handlers fluently with
 * {@link Batch.onSuccess}, {@link Batch.onFailure} and {@link Batch.onFinally} before dispatching.
 * (Named `onSuccess`/`onFailure`/`onFinally` rather than Laravel's `then`/`catch`/`finally` so the
 * batch is not a thenable, which would otherwise hang any `await batch.dispatch()`.)
 *
 * Semantics mirror Laravel's: every job is attempted (the batch does not stop on the first failure),
 * `onSuccess` runs only when no job failed, `onFailure` runs once with the first failure's error, and
 * `onFinally` always runs after the batch settles.
 */
export class Batch {
  /** Total number of jobs in the batch — the `totalJobs` property. */
  readonly totalJobs: number
  /** Jobs not yet run; counts down as the batch processes — the `pendingJobs` property. */
  pendingJobs: number
  /** Jobs that completed successfully — the `processedJobs()` equivalent. */
  processedJobs = 0
  /** Jobs that threw while running — the `failedJobs` property. */
  failedJobs = 0

  private readonly jobs: readonly Job[]
  private thenCallback?: BatchThenCallback
  private catchCallback?: BatchCatchCallback
  private finallyCallback?: BatchFinallyCallback
  private firstError: unknown
  private dispatched = false

  constructor(jobs: readonly Job[]) {
    this.jobs = jobs
    this.totalJobs = jobs.length
    this.pendingJobs = jobs.length
  }

  /** Whether the batch finished with no failed jobs — the `finished()`-with-no-failures check. */
  get successful(): boolean {
    return this.dispatched && this.failedJobs === 0
  }

  /** Whether any job in the batch failed — the `hasFailures()` equivalent. */
  get cancelled(): boolean {
    return this.failedJobs > 0
  }

  /**
   * Register the success callback (runs only if no job fails) — the `Bus::batch()->then()`
   * equivalent. Named `onSuccess` rather than `then` so the {@link Batch} is not a thenable, which
   * would otherwise hang any `await batch.dispatch()`. Chainable.
   */
  onSuccess(callback: BatchThenCallback): this {
    this.thenCallback = callback
    return this
  }

  /**
   * Register the failure callback (runs once, with the first error) — the
   * `Bus::batch()->catch()` equivalent. Chainable.
   */
  onFailure(callback: BatchCatchCallback): this {
    this.catchCallback = callback
    return this
  }

  /**
   * Register the always-runs callback — the `Bus::batch()->finally()` equivalent. Chainable.
   */
  onFinally(callback: BatchFinallyCallback): this {
    this.finallyCallback = callback
    return this
  }

  /**
   * Run every job in the batch, updating the counters and firing the registered callbacks — the
   * `PendingBatch::dispatch()` equivalent. Resolves with this {@link Batch} so callers can read the
   * final counters. Jobs run in order; a failure does not stop later jobs, matching Laravel.
   */
  async dispatch(): Promise<this> {
    this.dispatched = true
    for (const job of this.jobs) {
      try {
        await runJob(job)
        this.processedJobs += 1
      } catch (error) {
        this.failedJobs += 1
        if (this.failedJobs === 1) this.firstError = error
      } finally {
        this.pendingJobs -= 1
      }
    }

    if (this.failedJobs === 0) {
      if (this.thenCallback) await this.thenCallback(this)
    } else if (this.catchCallback) {
      await this.catchCallback(this, this.firstError)
    }
    if (this.finallyCallback) await this.finallyCallback(this)
    return this
  }
}
