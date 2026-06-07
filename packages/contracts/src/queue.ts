/**
 * Queue contracts — the Laravel `Illuminate\Contracts\Queue` + `Illuminate\Bus\Queueable`
 * interfaces. {@link ShouldQueue} is the marker that opts work into the queue; {@link QueueJob} is
 * the unit of deferred work whose `handle()` a driver runs; {@link JobMiddleware} wraps that call
 * with cross-cutting concerns. {@link Queueable} is the alias used where a queueable job is expected.
 */

/**
 * Marker that a class should be dispatched onto a queue rather than run inline — the
 * `Illuminate\Contracts\Queue\ShouldQueue` equivalent. Intentionally empty: it tags intent only.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- ShouldQueue is a pure marker interface, like Laravel's
export interface ShouldQueue {}

/**
 * The unit of deferred work — the `ShouldQueue` + `Illuminate\Bus\Queueable` equivalent. A driver
 * `await`s {@link QueueJob.handle}; an optional {@link QueueJob.tries} bounds attempts before the
 * job is treated as failed, and {@link QueueJob.middleware} wraps the call to `handle`.
 */
export interface QueueJob {
  /** Run the job's work. The `handle()` equivalent — may be sync or async; drivers always await it. */
  handle(): Promise<void> | void
  /** Maximum number of attempts before the job is treated as failed — the `$tries` equivalent. */
  tries?: number
  /** Return the middleware pipeline that wraps {@link QueueJob.handle}. The `middleware()` equivalent. */
  middleware?(): JobMiddleware[]
}

/** Alias of {@link QueueJob} — used where a queueable job is expected (the `Queueable` concept). */
export type Queueable = QueueJob

/**
 * One link in a job's middleware pipeline — the Laravel job-middleware (`handle($job, $next)`)
 * equivalent, expressed as a function. Awaiting `next()` runs the rest of the pipeline (and
 * ultimately `handle`); skipping it short-circuits the job.
 */
export type JobMiddleware = (job: QueueJob, next: () => Promise<void>) => Promise<void> | void
