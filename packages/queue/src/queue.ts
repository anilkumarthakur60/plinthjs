/**
 * The queue drivers — the Laravel `Illuminate\Queue\SyncQueue` and the in-memory test
 * `Illuminate\Support\Testing\Fakes\QueueFake`/array driver equivalents. Both share the same
 * retry-then-fail semantics: an attempt is made, and while it throws and attempts remain below the
 * job's {@link Job.tries} the driver tries again; once attempts are exhausted the error is either
 * recorded into a failed list or rethrown.
 *
 * Nothing here touches real time. `later(delaySeconds, job)` merely records the requested delay on
 * the {@link QueuedJob} envelope — the {@link SyncQueue} still runs immediately, the
 * {@link ArrayQueue} still enqueues immediately — so the drivers stay fully deterministic in tests.
 */

import type { Job, QueuedJob } from './job'

/**
 * The queue contract — the `Illuminate\Contracts\Queue\Queue` equivalent. {@link Queue.push} enqueues
 * a job, {@link Queue.later} enqueues it with a recorded delay, {@link Queue.size} reports the depth,
 * and {@link Queue.pop} removes and returns the next {@link QueuedJob} (FIFO) or `undefined` when empty.
 */
export interface Queue {
  /** Enqueue a job for processing — the `push` equivalent. */
  push(job: Job): Promise<void>
  /** Enqueue a job with a recorded delay in seconds — the `later` equivalent (never sleeps here). */
  later(delaySeconds: number, job: Job): Promise<void>
  /** Number of jobs currently waiting in the queue — the `size` equivalent. */
  size(): number
  /** Remove and return the next queued job (FIFO), or `undefined` when empty — the `pop` equivalent. */
  pop(): QueuedJob | undefined
}

/** A failed job together with the error that exhausted its attempts — the `failed_jobs` row equivalent. */
export interface FailedJob {
  /** The job whose attempts were exhausted. */
  job: Job
  /** The error thrown by the final attempt. */
  error: unknown
  /** How many attempts were made before giving up. */
  attempts: number
}

/** The outcome of draining an {@link ArrayQueue} — the worker run summary. */
export interface WorkSummary {
  /** Jobs that completed successfully (possibly after one or more retries). */
  processed: number
  /** Jobs that exhausted their attempts and were recorded as failed. */
  failed: number
}

/**
 * Run a single job applying retry-up-to-`tries` semantics. Resolves with the number of attempts made
 * on success; on exhaustion it throws an {@link AttemptsExhausted} carrier pairing the final error
 * with the attempt count. Shared by both drivers so their semantics never drift.
 *
 * @returns The number of attempts it took to succeed.
 * @throws {AttemptsExhausted} Once the job's attempts are exhausted; carries the final error.
 */
async function runWithRetries(job: Job): Promise<number> {
  // A job must always be attempted at least once, even if `tries` is mis-set to 0 or below.
  const maxAttempts = job.tries >= 1 ? job.tries : 1
  let attempt = 0
  let lastError: unknown
  while (attempt < maxAttempts) {
    attempt += 1
    try {
      await job.handle()
      return attempt
    } catch (error) {
      lastError = error
    }
  }
  throw new AttemptsExhausted(lastError, attempt)
}

/**
 * Internal carrier thrown by {@link runWithRetries} once a job's attempts are exhausted, pairing the
 * underlying error with the attempt count so the driver can record an accurate {@link FailedJob}.
 */
class AttemptsExhausted extends Error {
  /** The error thrown by the final attempt (kept separate from {@link Error.cause} on purpose). */
  readonly finalError: unknown
  /** How many attempts were made before giving up. */
  readonly attempts: number

  constructor(finalError: unknown, attempts: number) {
    super('Job attempts exhausted')
    this.name = 'AttemptsExhausted'
    this.finalError = finalError
    this.attempts = attempts
  }
}

/** Options for a {@link SyncQueue}. */
export interface SyncQueueOptions {
  /**
   * When `true`, a job that exhausts its attempts rethrows from {@link SyncQueue.push}/`later`
   * instead of being recorded into {@link SyncQueue.failed}. Mirrors Laravel's sync driver, which
   * surfaces the exception to the caller. Defaults to `false` (record, do not throw).
   */
  rethrow?: boolean
}

/**
 * `SyncQueue` — the `Illuminate\Queue\SyncQueue` equivalent. Runs {@link Job.handle} immediately on
 * {@link SyncQueue.push} (awaiting it), applying retries up to {@link Job.tries}. On final failure it
 * either records a {@link FailedJob} into {@link SyncQueue.failed} or rethrows when constructed with
 * `{ rethrow: true }`. {@link SyncQueue.size} is always `0` and {@link SyncQueue.pop} always returns
 * `undefined`, since nothing is ever stored.
 */
export class SyncQueue implements Queue {
  /** Jobs that exhausted their attempts (when not configured to rethrow). The `failed_jobs` log. */
  readonly failed: FailedJob[] = []

  private readonly rethrow: boolean

  constructor(options: SyncQueueOptions = {}) {
    this.rethrow = options.rethrow ?? false
  }

  /** Run the job right now, awaiting it and applying retry/failed semantics. The `push` equivalent. */
  async push(job: Job): Promise<void> {
    await this.run(job)
  }

  /**
   * Run the job right now — the recorded `delaySeconds` is ignored because the sync driver never
   * defers. Provided for contract parity. The `later` equivalent.
   */
  async later(_delaySeconds: number, job: Job): Promise<void> {
    await this.run(job)
  }

  /** Always `0`: the sync driver never stores jobs. The `size` equivalent. */
  size(): number {
    return 0
  }

  /** Always `undefined`: the sync driver never stores jobs. The `pop` equivalent. */
  pop(): QueuedJob | undefined {
    return undefined
  }

  private async run(job: Job): Promise<void> {
    try {
      await runWithRetries(job)
    } catch (error) {
      const cause = error instanceof AttemptsExhausted ? error.finalError : error
      const attempts = error instanceof AttemptsExhausted ? error.attempts : job.tries
      if (this.rethrow) throw cause
      this.failed.push({ job, error: cause, attempts })
    }
  }
}

/** Options for an {@link ArrayQueue}. */
export interface ArrayQueueOptions {
  /**
   * When `true`, {@link ArrayQueue.work} stops and rethrows on the first job that exhausts its
   * attempts instead of recording it and continuing. Defaults to `false` (record and keep draining).
   */
  rethrow?: boolean
}

/**
 * `ArrayQueue` — the in-memory array driver, the `Illuminate\Queue` array/test driver equivalent.
 * {@link ArrayQueue.push} and {@link ArrayQueue.later} store jobs in memory (FIFO); {@link ArrayQueue.work}
 * (alias {@link ArrayQueue.process}) drains them in order, applying the same retry-then-failed
 * semantics as {@link SyncQueue} and returning a {@link WorkSummary}.
 */
export class ArrayQueue implements Queue {
  /** Jobs that exhausted their attempts during the last/ongoing drain. The `failed_jobs` log. */
  readonly failed: FailedJob[] = []

  private readonly jobs: QueuedJob[] = []
  private readonly rethrow: boolean

  constructor(options: ArrayQueueOptions = {}) {
    this.rethrow = options.rethrow ?? false
  }

  /** Enqueue a job (no delay) at the tail. The `push` equivalent. */
  async push(job: Job): Promise<void> {
    this.jobs.push({ job, delaySeconds: 0 })
  }

  /**
   * Enqueue a job recording its requested delay. The queue never sleeps; the delay is stored on the
   * {@link QueuedJob} envelope for inspection only. The `later` equivalent.
   */
  async later(delaySeconds: number, job: Job): Promise<void> {
    this.jobs.push({ job, delaySeconds })
  }

  /** Number of jobs waiting to be worked. The `size` equivalent. */
  size(): number {
    return this.jobs.length
  }

  /** Remove and return the next queued job (FIFO), or `undefined` when empty. The `pop` equivalent. */
  pop(): QueuedJob | undefined {
    return this.jobs.shift()
  }

  /**
   * Drain every queued job FIFO, running each with retry-up-to-`tries` semantics — the `queue:work`
   * equivalent. Successes increment {@link WorkSummary.processed}; jobs whose attempts are exhausted
   * are recorded into {@link ArrayQueue.failed} (or rethrow when constructed with `{ rethrow: true }`).
   * Jobs added during the drain are also processed, since it works until the queue empties.
   */
  async work(): Promise<WorkSummary> {
    let processed = 0
    let failed = 0
    let next = this.pop()
    while (next !== undefined) {
      try {
        await runWithRetries(next.job)
        processed += 1
      } catch (error) {
        const cause = error instanceof AttemptsExhausted ? error.finalError : error
        const attempts = error instanceof AttemptsExhausted ? error.attempts : next.job.tries
        if (this.rethrow) throw cause
        this.failed.push({ job: next.job, error: cause, attempts })
        failed += 1
      }
      next = this.pop()
    }
    return { processed, failed }
  }

  /** Alias for {@link ArrayQueue.work} — the `process` naming some call sites prefer. */
  process(): Promise<WorkSummary> {
    return this.work()
  }
}
