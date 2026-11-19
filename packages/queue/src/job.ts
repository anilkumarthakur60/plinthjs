/**
 * The job seam. A {@link Job} is the unit of deferred work: subclasses implement {@link Job.handle}
 * (sync or async) and may set {@link Job.tries} to control how many attempts a queue driver makes
 * before treating the job as failed. They may also declare a {@link Job.uniqueId} (the
 * `ShouldBeUnique` equivalent) with an optional {@link Job.uniqueFor} lifetime, request a
 * {@link Job.delay} or a {@link Job.backoff} between attempts, cap retries on distinct exceptions via
 * {@link Job.maxExceptions}, supply {@link Job.middleware} that wraps `handle()` (the
 * concept), and override {@link Job.failed} to react once
 * attempts are exhausted. Everything in this package - sync/array drivers, chains and batches - runs
 * plain {@link Job} instances, so the contract is intentionally tiny.
 */

/**
 * One link in a job's middleware pipeline
 * `handle($job, $next)` method, expressed here as a function). Each middleware receives the
 * {@link Job} and a `next` continuation; it composes cross-cutting concerns (rate limiting, logging,
 * "without overlapping") around {@link Job.handle} by deciding whether and when to invoke `next`.
 * Awaiting `next()` runs the rest of the pipeline (and ultimately `handle`); skipping it short-circuits.
 */
export type JobMiddleware = (job: Job, next: () => Promise<void>) => Promise<void> | void

/**
 * Compose a job's {@link Job.middleware} pipeline around a terminal action - the `Pipeline::send($job)->through($middleware)->then(...)` equivalent. Middleware run outermost-first
 * (array order); each decides whether to `await next()`. Skipping `next` short-circuits the rest of
 * the pipeline and the terminal action. Shared by the queue drivers and {@link Batch} dispatch so
 * pipeline semantics never drift.
 */
export function runThroughMiddleware(
  job: Job,
  middleware: readonly JobMiddleware[],
  terminal: () => Promise<void>,
): Promise<void> {
  const pipeline = middleware.reduceRight<() => Promise<void>>(
    (next, layer) => () => Promise.resolve(layer(job, next)),
    terminal,
  )
  return pipeline()
}

/**
 * The slice of a batch a job can observe and steer. Kept structural (and defined here rather than importing the `Batch` class)
 * so `job.ts` stays dependency-free; the real `Batch` satisfies it. Jobs typically consult
 * {@link JobBatch.cancelled} (the `skipIfBatchCancelled` middleware does), {@link JobBatch.cancel} a
 * failing workflow, report {@link JobBatch.progress}, or {@link JobBatch.add} follow-up jobs.
 */
export interface JobBatch {
  /** Mark the batch as cancelled - the `Batch::cancel()` equivalent. */
  cancel(): void
  /** Whether the batch has been cancelled - the `Batch::cancelled()` equivalent. */
  cancelled(): boolean
  /** Percentage of jobs that have finished, `0` to `100` - the `Batch::progress()` equivalent. */
  progress(): number
  /** Append more jobs to the batch - the `Batch::add()` equivalent. */
  add(jobs: Job | readonly Job[]): unknown
  /**
   * Driver seam: a queue driver calls this once the job finished successfully, so the batch can
   * count it and fire its callbacks when the last job is done. Optional so structural batches
   * written by hand keep compiling.
   */
  recordSuccess?(job: Job): Promise<void>
  /** Driver seam: called once the job exhausted its attempts (after its `failed()` hook). */
  recordFailure?(job: Job, error: unknown): Promise<void>
}

/**
 * Live progress of a chain started with `Dispatcher.dispatchChain`. The object is shared by every
 * job in the chain and updated by the queue worker as each job finishes, so with an asynchronous
 * driver it keeps changing after `dispatchChain` has returned.
 */
export interface ChainResult {
  /** Whether every job in the chain completed successfully. */
  completed: boolean
  /** Number of jobs that ran successfully so far. */
  ran: number
  /** The error that stopped the chain, or `undefined` while it is running or when it completed. */
  error?: unknown
  /** Called once with the failing job's final error when the chain stops. */
  onFailure?: (error: unknown) => void | Promise<void>
}

/** The remainder of a chain carried on a job's envelope. */
export interface ChainLink {
  /** The jobs still to run after this one, in order. */
  rest: readonly Job[]
  /** The progress object shared by the whole chain. */
  state: ChainResult
}

/**
 * The failed-jobs store. A
 * driver calls {@link FailedJobStore.log} once a job exhausts its {@link Job.tries}, handing over the
 * job and the error that finally killed it so they can be persisted (a `failed_jobs` row) and later
 * inspected or retried. Kept to a single method so an in-memory array, a database, or a log file can
 * all satisfy it.
 */
export interface FailedJobStore {
  /** Record a job whose attempts were exhausted, together with its final error. The `log` equivalent. */
  log(job: Job, error: unknown): void
}

/**
 * `Job` - the abstract base every queued unit of work extends, the `ShouldQueue` + `Queueable`
 * equivalent. Subclasses implement {@link Job.handle}; the {@link Job.tries} field mirrors the usual
 * public `$tries` and bounds the number of attempts a driver makes before recording a failure. The
 * optional {@link Job.uniqueId}, {@link Job.middleware} and {@link Job.failed} members mirror
 * `ShouldBeUnique`, the `middleware()` method, and the `failed()` hook respectively.
 */
export abstract class Job {
  /**
   * Stable identifier used to deduplicate queued jobs - the `ShouldBeUnique::uniqueId` equivalent.
   * When set, a driver refuses to enqueue another job carrying the same id while one is still
   * waiting (or until {@link Job.uniqueFor} elapses), so the work happens at most once. `undefined`
   * (the default) opts out of deduplication.
   */
  uniqueId?: string

  /**
   * How long, in seconds, a {@link Job.uniqueId} lock is held - the `ShouldBeUnique::uniqueFor`
   * equivalent. When set, a driver keeps the id reserved for this many seconds even after the job
   * completes, so a duplicate enqueued within the window is still refused. `undefined` (the default)
   * releases the lock as soon as the job finishes (success or final failure).
   */
  uniqueFor?: number

  /**
   * Seconds to defer this job when it is pushed without an explicit `later()` delay - the `$delay`/`Bus::dispatch()->delay()` convention. A driver that defers (the {@link QueuedJob}
   * envelope) treats `push(job)` like `later(job.delay, job)`. `undefined` (the default) means run as
   * soon as the job is due. Ignored by the always-inline sync driver.
   */
  delay?: number

  /**
   * Maximum number of attempts before the job is treated as failed - the `$tries` equivalent.
   * Defaults to `1` (a single attempt). A driver retries while attempts are below this value.
   */
  tries = 1

  /**
   * Defer enqueueing until the surrounding database transaction commits - the
   * `ShouldQueueAfterCommit` / `$afterCommit` equivalent. Honoured by {@link Dispatcher.dispatch}
   * when the dispatcher is constructed with a {@link TransactionsAware} seam: while
   * `inTransaction()` reports `true`, the push is registered via `addAfterCommitCallback` instead of
   * happening immediately. `undefined`/`false` (the default) enqueues right away.
   */
  afterCommit?: boolean

  /** The pending re-queue delay requested via {@link Job.release}, or `undefined` when not released. */
  private releaseDelaySeconds: number | undefined

  /** The batch this job belongs to, attached by `Batch` when the job is grouped - the Batchable link. */
  private attachedBatch: JobBatch | undefined

  /**
   * Cap on how many distinct exceptions may be thrown before the job is failed early - the
   * `$maxExceptions` equivalent. When set below {@link Job.tries}, a driver stops retrying (and fails
   * the job) once this many attempts have thrown, even if attempts remain. `undefined` (the default)
   * lets {@link Job.tries} alone bound retries.
   */
  maxExceptions?: number

  /**
   * Run the job's work - the `handle` equivalent. May be synchronous or return a promise; drivers
   * always `await` the result. Throwing signals a failed attempt, which a driver may retry.
   */
  abstract handle(): Promise<void> | void

  /**
   * Seconds a driver should wait before retrying this job after a failed attempt - the
   * `$backoff`/`backoff()` equivalent. Return a single number to wait that many seconds before every
   * retry, or an array to use per-attempt backoffs (the last entry repeats once exhausted). The base
   * returns `undefined`, meaning no backoff: a driver retries inline within a single drain rather than
   * re-queuing the job with a delay. A positive backoff makes the driver re-queue the job to become
   * due later instead. May be synchronous or async; drivers always `await` it.
   */
  backoff(): Promise<number | number[] | undefined> | number | number[] | undefined {
    return undefined
  }

  /**
   * Return the middleware pipeline that wraps {@link Job.handle} - the `middleware()` equivalent.
   * Each {@link JobMiddleware} runs in array order, outermost first, around the call to `handle`.
   * The base returns an empty pipeline (no middleware); subclasses override to add cross-cutting
   * behaviour. A throw from `handle` (or any middleware) still counts as a failed attempt.
   */
  middleware(): JobMiddleware[] {
    return []
  }

  /**
   * Hook invoked once the job exhausts its {@link Job.tries} - the `failed(Throwable $e)` equivalent.
   * Receives the error from the final attempt. Drivers call this just before handing the job to a
   * {@link FailedJobStore}. The base is a no-op; subclasses override to send a notification, clean up,
   * etc. May be synchronous or async; drivers always `await` it.
   */
  failed(_error: unknown): Promise<void> | void {
    // No-op by default - the base job has no `failed` handler either.
  }

  /**
   * Ask the driver to put this job back on the queue, to be retried after `delaySeconds` - the
   * `InteractsWithQueue::release()` equivalent. Meaningful while the job is being processed
   * (middleware such as `withoutOverlapping`/`rateLimited`/`throttlesExceptions` call it instead of
   * running `handle()`): the {@link ArrayQueue} re-queues the envelope with the delay (the release
   * does **not** consume an attempt), while the {@link SyncQueue} - which cannot defer - ignores it,
   * matching the usual sync connection. Drivers consume the request via {@link Job.pullReleaseDelay}.
   */
  release(delaySeconds = 0): void {
    this.releaseDelaySeconds = Math.max(delaySeconds, 0)
  }

  /**
   * Consume a pending {@link Job.release} request: returns the delay in seconds when `release()` was
   * called during the current attempt (clearing the flag), or `undefined` otherwise. A driver seam -
   * application code never calls this.
   */
  pullReleaseDelay(): number | undefined {
    const delay = this.releaseDelaySeconds
    this.releaseDelaySeconds = undefined
    return delay
  }

  /** The remaining chain carried with this job, set by `Dispatcher.dispatchChain`. */
  private chainLink: ChainLink | undefined

  /**
   * Carry the rest of a chain with this job: when a driver finishes it successfully it pushes the
   * next job onto the same queue, and when it fails for good the chain stops. A driver seam.
   */
  withChain(link: ChainLink): this {
    this.chainLink = link
    return this
  }

  /** Take (and clear) the chain carried with this job. A driver seam. */
  pullChain(): ChainLink | undefined {
    const link = this.chainLink
    this.chainLink = undefined
    return link
  }

  /**
   * The batch this job belongs to, or `undefined` when it was not dispatched as part of one - the
   * `Batchable::batch()` equivalent. Attached automatically when the job is grouped into a `Batch`,
   * so `handle()` (and middleware such as `skipIfBatchCancelled`) can consult or cancel it.
   */
  batch(): JobBatch | undefined {
    return this.attachedBatch
  }

  /** Attach the owning batch - called by `Batch` when the job is grouped. The `withBatchId` analogue. */
  withBatch(batch: JobBatch): this {
    this.attachedBatch = batch
    return this
  }
}

/**
 * A job paired with the metadata a driver tracks while it sits in (or moves through) a queue - the
 * an envelope equivalent. {@link QueuedJob.delaySeconds} records the delay
 * requested via `later()`, and {@link QueuedJob.availableAt} is the absolute epoch-millisecond instant
 * the job becomes workable (computed from the driver's injected clock); a job pushed without delay is
 * available immediately. {@link QueuedJob.attempts} carries how many times the job has already been
 * attempted across re-queues - the `attempts()` equivalent - so a driver that re-queues a failed job
 * with a {@link Job.backoff} keeps an accurate attempt count.
 */
export interface QueuedJob {
  /** The underlying unit of work to run. */
  job: Job
  /** Delay in seconds requested at enqueue time, or `0` when pushed without delay. */
  delaySeconds: number
  /** Absolute epoch-ms instant the job becomes available to work - `enqueuedAt + delaySeconds`. */
  availableAt: number
  /**
   * Attempts already made before this envelope was (re-)queued - the `attempts()` equivalent. `0` (or
   * omitted) for a freshly pushed job; a driver increments it each time it re-queues the job after a
   * failed attempt with a {@link Job.backoff}.
   */
  attempts?: number
}
