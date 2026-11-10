/**
 * Queue lifecycle events — the `Illuminate\Queue\Events` equivalents. Drivers accept an optional
 * {@link EventsDispatcher} seam (`{ dispatch(e) }`, satisfied by `@plinthjs/events`' dispatcher without
 * importing it) and announce each job's journey: {@link JobQueued} when an envelope is stored,
 * {@link JobProcessing} before every attempt, {@link JobProcessed} after a successful one,
 * {@link JobReleased} when a job is put back on the queue (a backoff retry or a middleware
 * `release()`), and {@link JobFailed} once attempts are exhausted. Each event is a plain class so
 * listeners can discriminate with `instanceof`.
 */

import type { Job } from './job'

/**
 * The events seam queue drivers dispatch lifecycle events through — a structural slice of an event
 * dispatcher (`@plinthjs/events`' `dispatch(event)` satisfies it, as does any `{ dispatch }` recorder in
 * tests). Optional everywhere: when omitted, drivers stay silent.
 */
export interface EventsDispatcher {
  /** Deliver one lifecycle event object to listeners. */
  dispatch(event: object): void
}

/** A job's envelope was stored on a queue — the `Illuminate\Queue\Events\JobQueued` equivalent. */
export class JobQueued {
  /** The job that was enqueued. */
  readonly job: Job
  /** The delay in seconds it was enqueued with (`0` when immediately available). */
  readonly delaySeconds: number

  constructor(job: Job, delaySeconds = 0) {
    this.job = job
    this.delaySeconds = delaySeconds
  }
}

/** An attempt is about to run — the `Illuminate\Queue\Events\JobProcessing` equivalent. */
export class JobProcessing {
  /** The job about to be attempted. */
  readonly job: Job
  /** The 1-based attempt number about to run. */
  readonly attempt: number

  constructor(job: Job, attempt: number) {
    this.job = job
    this.attempt = attempt
  }
}

/** An attempt completed successfully — the `Illuminate\Queue\Events\JobProcessed` equivalent. */
export class JobProcessed {
  /** The job that completed. */
  readonly job: Job
  /** The 1-based attempt number that succeeded. */
  readonly attempt: number

  constructor(job: Job, attempt: number) {
    this.job = job
    this.attempt = attempt
  }
}

/**
 * A job was put back on the queue to run again later — fired for a {@link Job.backoff} retry and for
 * a middleware {@link Job.release}. The `Illuminate\Queue\Events\JobReleasedAfterException` analogue.
 */
export class JobReleased {
  /** The job that was re-queued. */
  readonly job: Job
  /** Seconds until the job becomes due again. */
  readonly delaySeconds: number

  constructor(job: Job, delaySeconds: number) {
    this.job = job
    this.delaySeconds = delaySeconds
  }
}

/** A job exhausted its attempts — the `Illuminate\Queue\Events\JobFailed` equivalent. */
export class JobFailed {
  /** The job whose attempts were exhausted. */
  readonly job: Job
  /** The error thrown by the final attempt. */
  readonly error: unknown
  /** How many attempts were made before giving up. */
  readonly attempts: number

  constructor(job: Job, error: unknown, attempts: number) {
    this.job = job
    this.error = error
    this.attempts = attempts
  }
}
