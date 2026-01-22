/**
 * The job seam — the Laravel `Illuminate\Contracts\Queue\ShouldQueue` + `Illuminate\Bus\Queueable`
 * equivalent. A {@link Job} is the unit of deferred work: subclasses implement {@link Job.handle}
 * (sync or async) and may set {@link Job.tries} to control how many attempts a queue driver makes
 * before treating the job as failed. Everything in this package — sync/array drivers, chains and
 * batches — runs plain {@link Job} instances, so the contract is intentionally tiny.
 */

/**
 * `Job` — the abstract base every queued unit of work extends, the `ShouldQueue` + `Queueable`
 * equivalent. Subclasses implement {@link Job.handle}; the {@link Job.tries} field mirrors Laravel's
 * public `$tries` and bounds the number of attempts a driver makes before recording a failure.
 */
export abstract class Job {
  /**
   * Maximum number of attempts before the job is treated as failed — the `$tries` equivalent.
   * Defaults to `1` (a single attempt). A driver retries while attempts are below this value.
   */
  tries = 1

  /**
   * Run the job's work — the `handle` equivalent. May be synchronous or return a promise; drivers
   * always `await` the result. Throwing signals a failed attempt, which a driver may retry.
   */
  abstract handle(): Promise<void> | void
}

/**
 * A job paired with the metadata a driver tracks while it sits in (or moves through) a queue — the
 * `Illuminate\Queue\Jobs\Job` envelope equivalent. {@link QueuedJob.delaySeconds} records the delay
 * requested via `later()`; it is informational only, since this package never sleeps.
 */
export interface QueuedJob {
  /** The underlying unit of work to run. */
  job: Job
  /** Delay in seconds requested at enqueue time, or `0` when pushed without delay. */
  delaySeconds: number
}
