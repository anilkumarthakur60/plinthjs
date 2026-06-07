/**
 * The job seam — the Laravel `Illuminate\Contracts\Queue\ShouldQueue` + `Illuminate\Bus\Queueable`
 * equivalent. A {@link Job} is the unit of deferred work: subclasses implement {@link Job.handle}
 * (sync or async) and may set {@link Job.tries} to control how many attempts a queue driver makes
 * before treating the job as failed. They may also declare a {@link Job.uniqueId} (the
 * `ShouldBeUnique` equivalent), supply {@link Job.middleware} that wraps `handle()` (the
 * `Illuminate\Bus\Queueable::middleware` concept), and override {@link Job.failed} to react once
 * attempts are exhausted. Everything in this package — sync/array drivers, chains and batches — runs
 * plain {@link Job} instances, so the contract is intentionally tiny.
 */

/**
 * One link in a job's middleware pipeline — the Laravel job-middleware equivalent (an object with a
 * `handle($job, $next)` method, expressed here as a function). Each middleware receives the
 * {@link Job} and a `next` continuation; it composes cross-cutting concerns (rate limiting, logging,
 * "without overlapping") around {@link Job.handle} by deciding whether and when to invoke `next`.
 * Awaiting `next()` runs the rest of the pipeline (and ultimately `handle`); skipping it short-circuits.
 */
export type JobMiddleware = (job: Job, next: () => Promise<void>) => Promise<void> | void

/**
 * The failed-jobs store — the `Illuminate\Queue\Failed\FailedJobProviderInterface` equivalent. A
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
 * `Job` — the abstract base every queued unit of work extends, the `ShouldQueue` + `Queueable`
 * equivalent. Subclasses implement {@link Job.handle}; the {@link Job.tries} field mirrors Laravel's
 * public `$tries` and bounds the number of attempts a driver makes before recording a failure. The
 * optional {@link Job.uniqueId}, {@link Job.middleware} and {@link Job.failed} members mirror
 * `ShouldBeUnique`, the `middleware()` method, and the `failed()` hook respectively.
 */
export abstract class Job {
  /**
   * Maximum number of attempts before the job is treated as failed — the `$tries` equivalent.
   * Defaults to `1` (a single attempt). A driver retries while attempts are below this value.
   */
  tries = 1

  /**
   * Stable identifier used to deduplicate queued jobs — the `ShouldBeUnique::uniqueId` equivalent.
   * When set, a driver refuses to enqueue another job carrying the same id while one is still
   * waiting, so the work happens at most once. `undefined` (the default) opts out of deduplication.
   */
  uniqueId?: string

  /**
   * Run the job's work — the `handle` equivalent. May be synchronous or return a promise; drivers
   * always `await` the result. Throwing signals a failed attempt, which a driver may retry.
   */
  abstract handle(): Promise<void> | void

  /**
   * Return the middleware pipeline that wraps {@link Job.handle} — the `middleware()` equivalent.
   * Each {@link JobMiddleware} runs in array order, outermost first, around the call to `handle`.
   * The base returns an empty pipeline (no middleware); subclasses override to add cross-cutting
   * behaviour. A throw from `handle` (or any middleware) still counts as a failed attempt.
   */
  middleware(): JobMiddleware[] {
    return []
  }

  /**
   * Hook invoked once the job exhausts its {@link Job.tries} — the `failed(Throwable $e)` equivalent.
   * Receives the error from the final attempt. Drivers call this just before handing the job to a
   * {@link FailedJobStore}. The base is a no-op; subclasses override to send a notification, clean up,
   * etc. May be synchronous or async; drivers always `await` it.
   */
  failed(_error: unknown): Promise<void> | void {
    // No-op by default — the Laravel base job has no `failed` handler either.
  }
}

/**
 * A job paired with the metadata a driver tracks while it sits in (or moves through) a queue — the
 * `Illuminate\Queue\Jobs\Job` envelope equivalent. {@link QueuedJob.delaySeconds} records the delay
 * requested via `later()`, and {@link QueuedJob.availableAt} is the absolute epoch-millisecond instant
 * the job becomes workable (computed from the driver's injected clock); a job pushed without delay is
 * available immediately.
 */
export interface QueuedJob {
  /** The underlying unit of work to run. */
  job: Job
  /** Delay in seconds requested at enqueue time, or `0` when pushed without delay. */
  delaySeconds: number
  /** Absolute epoch-ms instant the job becomes available to work — `enqueuedAt + delaySeconds`. */
  availableAt: number
}
