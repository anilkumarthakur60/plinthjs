/**
 * Batches — the `Illuminate\Bus\Batch` / `PendingBatch` / `BatchRepository` equivalents. A
 * {@link Batch} groups jobs, runs them while tracking live counters, supports
 * {@link Batch.cancel}/{@link Batch.cancelled} (a failure also cancels unless
 * {@link Batch.allowFailures} was chained), reports {@link Batch.progress}, accepts more work via
 * {@link Batch.add}, and fires `onSuccess`/`onFailure`/`onFinally` callbacks once settled. Batches
 * are persisted through a {@link BatchRepository} seam (the in-memory {@link ArrayBatchRepository}
 * by default) so they can be found by id across dispatcher instances — the `Bus::findBatch`
 * equivalent. Each grouped job is linked back via {@link Job.withBatch}, so `handle()` (and the
 * `skipIfBatchCancelled` middleware) can consult `job.batch()`.
 */

import { runThroughMiddleware } from './job'

import type { Job } from './job'

/** A callback invoked with the finished {@link Batch} once all jobs complete successfully. */
export type BatchThenCallback = (batch: Batch) => void | Promise<void>
/** A callback invoked with the {@link Batch} and the first failure's error when any job fails. */
export type BatchCatchCallback = (batch: Batch, error: unknown) => void | Promise<void>
/** A callback invoked with the finished {@link Batch} after it settles, regardless of outcome. */
export type BatchFinallyCallback = (batch: Batch) => void | Promise<void>

/**
 * Where batches are persisted so they outlive a single dispatcher — the
 * `Illuminate\Bus\BatchRepository` equivalent, kept to the surface Plinth needs. Inject one (shared)
 * instance into every `Dispatcher` that should see the same batches; {@link ArrayBatchRepository} is
 * the in-memory default.
 */
export interface BatchRepository {
  /** Persist a batch under its {@link Batch.id} — the `store` equivalent. */
  store(batch: Batch): void
  /** Retrieve a batch by id, or `undefined` when unknown — the `find` equivalent. */
  find(id: string): Batch | undefined
  /** Remove a batch from the repository — the `delete` equivalent. */
  delete(id: string): void
}

/**
 * The in-memory {@link BatchRepository} — a `Map` keyed by {@link Batch.id}. Share one instance
 * across dispatchers (or tests) so `findBatch` resolves batches dispatched elsewhere.
 */
export class ArrayBatchRepository implements BatchRepository {
  private readonly batches = new Map<string, Batch>()

  /** {@inheritDoc BatchRepository.store} */
  store(batch: Batch): void {
    this.batches.set(batch.id, batch)
  }

  /** {@inheritDoc BatchRepository.find} */
  find(id: string): Batch | undefined {
    return this.batches.get(id)
  }

  /** {@inheritDoc BatchRepository.delete} */
  delete(id: string): void {
    this.batches.delete(id)
  }

  /** Every stored batch, in insertion order — handy for assertions and dashboards. */
  all(): Batch[] {
    return [...this.batches.values()]
  }
}

/** Monotonic source for generated batch ids — deterministic (no UUIDs) like Plinth's other ids. */
let batchSequence = 0

/**
 * `Batch` — the `Illuminate\Bus\Batch`/`PendingBatch` equivalent. Holds a group of jobs and, once
 * {@link Batch.dispatch}ed, runs them while tracking {@link Batch.totalJobs}, {@link Batch.pendingJobs},
 * {@link Batch.processedJobs} and {@link Batch.failedJobs}. Register completion handlers fluently with
 * {@link Batch.onSuccess}, {@link Batch.onFailure} and {@link Batch.onFinally} before dispatching.
 * (Named `onSuccess`/`onFailure`/`onFinally` rather than Laravel's `then`/`catch`/`finally` so the
 * batch is not a thenable, which would otherwise hang any `await batch.dispatch()`.)
 *
 * Semantics mirror Laravel's: every job is attempted (the batch does not stop on the first failure —
 * jobs opt out of a cancelled batch with the `skipIfBatchCancelled` middleware), a failure cancels
 * the batch unless {@link Batch.allowFailures} was chained, `onSuccess` runs only when no job failed,
 * `onFailure` runs once with the first failure's error, and `onFinally` always runs after the batch
 * settles. Each job runs through its own {@link Job.middleware} pipeline, exactly like on a driver,
 * and is linked back to the batch via {@link Job.withBatch} so `job.batch()` resolves.
 */
export class Batch {
  /** Stable identifier the batch is stored under in a {@link BatchRepository} — the `id` property. */
  readonly id: string

  /** Jobs not yet run; counts down as the batch processes — the `pendingJobs` property. */
  pendingJobs: number
  /** Jobs that completed successfully — the `processedJobs()` equivalent. */
  processedJobs = 0
  /** Jobs that threw while running — the `failedJobs` property. */
  failedJobs = 0

  private readonly jobs: Job[]
  private thenCallback?: BatchThenCallback
  private catchCallback?: BatchCatchCallback
  private finallyCallback?: BatchFinallyCallback
  private firstError: unknown
  private dispatched = false
  private finishedFlag = false
  private cancelledFlag = false
  private allowsFailuresFlag = false

  /**
   * @param jobs The jobs to group; each is linked back to this batch via {@link Job.withBatch}.
   * @param id   Optional explicit id; a deterministic `batch-N` id is generated when omitted.
   */
  constructor(jobs: readonly Job[], id?: string) {
    this.jobs = [...jobs]
    this.pendingJobs = this.jobs.length
    if (id === undefined) {
      batchSequence += 1
      this.id = `batch-${batchSequence}`
    } else {
      this.id = id
    }
    for (const job of this.jobs) job.withBatch(this)
  }

  /** Total number of jobs in the batch (grows with {@link Batch.add}) — the `totalJobs` property. */
  get totalJobs(): number {
    return this.jobs.length
  }

  /** Whether the batch finished with no failed jobs — the `finished()`-with-no-failures check. */
  get successful(): boolean {
    return this.dispatched && this.failedJobs === 0
  }

  /** Whether the batch may keep going after failures — set by {@link Batch.allowFailures}. */
  get allowsFailures(): boolean {
    return this.allowsFailuresFlag
  }

  /**
   * Mark the batch as cancelled — the `Batch::cancel()` equivalent. Cancelling does not abort jobs
   * already running and does not by itself skip the rest: jobs opt in by carrying the
   * `skipIfBatchCancelled` middleware (or by checking `job.batch()?.cancelled()` themselves),
   * matching Laravel.
   */
  cancel(): void {
    this.cancelledFlag = true
  }

  /**
   * Whether the batch has been cancelled — the `Batch::cancelled()` equivalent. True after an
   * explicit {@link Batch.cancel}, or once any job has failed when the batch does not
   * {@link Batch.allowFailures} (Laravel cancels such batches on first failure).
   */
  cancelled(): boolean {
    return this.cancelledFlag || (!this.allowsFailuresFlag && this.failedJobs > 0)
  }

  /**
   * Percentage of jobs that have finished (success or failure), `0`–`100` — the `progress()`
   * equivalent. An empty batch reports `0`, matching Laravel's guard against dividing by zero.
   */
  progress(): number {
    if (this.totalJobs === 0) return 0
    return Math.round(((this.totalJobs - this.pendingJobs) / this.totalJobs) * 100)
  }

  /** Whether {@link Batch.dispatch} has run every job to completion — the `finished()` equivalent. */
  finished(): boolean {
    return this.finishedFlag
  }

  /**
   * Let the batch keep its `cancelled()` state clean when jobs fail — the
   * `Bus::batch()->allowFailures()` equivalent. Failures still count in {@link Batch.failedJobs}
   * (and still fire {@link Batch.onFailure}), but no longer cancel the batch. Chainable.
   */
  allowFailures(): this {
    this.allowsFailuresFlag = true
    return this
  }

  /**
   * Append more jobs to the batch — the `Batch::add()` equivalent. Works before dispatch and even
   * mid-dispatch (a running job may `job.batch()?.add(...)` follow-up work, which the ongoing drain
   * picks up). Each added job is linked back via {@link Job.withBatch}; counters grow accordingly.
   * Chainable.
   */
  add(jobs: Job | readonly Job[]): this {
    const added: readonly Job[] = Array.isArray(jobs) ? jobs : [jobs]
    for (const job of added) {
      this.jobs.push(job)
      this.pendingJobs += 1
      job.withBatch(this)
    }
    return this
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
   * final counters. Jobs run in order, each through its own {@link Job.middleware} pipeline; a
   * failure does not stop later jobs, matching Laravel — pair jobs with `skipIfBatchCancelled` to
   * skip the remainder of a cancelled batch. Jobs {@link Batch.add}ed mid-dispatch are picked up by
   * the same drain. A middleware `release()` cannot defer inside an inline batch and counts the job
   * as completed, like the sync driver.
   */
  async dispatch(): Promise<this> {
    this.dispatched = true
    // A live for-of: the array iterator re-checks length each step, so jobs add()ed mid-dispatch
    // are visited by this same drain.
    for (const job of this.jobs) {
      try {
        await runThroughMiddleware(job, job.middleware(), async () => {
          await job.handle()
        })
        job.pullReleaseDelay() // an inline batch cannot defer; a requested release is discarded
        this.processedJobs += 1
      } catch (error) {
        job.pullReleaseDelay()
        this.failedJobs += 1
        if (this.failedJobs === 1) this.firstError = error
      } finally {
        this.pendingJobs -= 1
      }
    }
    this.finishedFlag = true

    if (this.failedJobs === 0) {
      if (this.thenCallback) await this.thenCallback(this)
    } else if (this.catchCallback) {
      await this.catchCallback(this, this.firstError)
    }
    if (this.finallyCallback) await this.finallyCallback(this)
    return this
  }
}
