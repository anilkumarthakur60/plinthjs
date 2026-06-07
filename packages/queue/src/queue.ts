/**
 * The queue drivers — the Laravel `Illuminate\Queue\SyncQueue` and the in-memory test
 * `Illuminate\Support\Testing\Fakes\QueueFake`/array driver equivalents. Both share the same
 * retry-then-fail semantics: an attempt is made, and while it throws and attempts remain below the
 * job's {@link Job.tries} the driver tries again; once attempts are exhausted the job's
 * {@link Job.failed} hook runs and the error is either recorded into a {@link FailedJobStore} or
 * rethrown.
 *
 * Time is injected: each driver takes `{ now?: () => number }` returning epoch milliseconds (the same
 * {@link Clock} seam as `@mason/cache`/`@mason/rate-limiter`), so delayed jobs are deterministic in
 * tests. `later(delaySeconds, job)` records an absolute `availableAt` on the {@link QueuedJob}
 * envelope; the {@link ArrayQueue} only releases a job to {@link ArrayQueue.work} once that instant
 * has passed, while the {@link SyncQueue} still runs inline (matching Laravel's sync connection).
 */

import type { FailedJobStore, Job, JobMiddleware, QueuedJob } from './job'

/** Epoch-millisecond clock — the seam Mason injects everywhere time is observed. */
export type Clock = () => number

/**
 * The queue contract — the `Illuminate\Contracts\Queue\Queue` equivalent. {@link Queue.push} enqueues
 * a job, {@link Queue.later} enqueues it with a recorded delay, {@link Queue.size} reports the depth,
 * and {@link Queue.pop} removes and returns the next {@link QueuedJob} (FIFO) or `undefined` when empty.
 */
export interface Queue {
  /** Enqueue a job for processing — the `push` equivalent. */
  push(job: Job): Promise<void>
  /** Enqueue a job to become available after a delay in seconds — the `later` equivalent. */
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

/**
 * The default {@link FailedJobStore} — an in-memory `failed_jobs` table, the
 * `Illuminate\Queue\Failed\NullFailedJobProvider` plus array-store equivalent for tests. Records each
 * exhausted job into {@link ArrayFailedJobStore.jobs} so callers (and assertions) can inspect them.
 * A driver always tracks attempt counts itself, so {@link FailedJobStore.log} here only needs the job
 * and error; the attempt count is filled in by the driver before it pushes onto its own `failed` list.
 */
export class ArrayFailedJobStore implements FailedJobStore {
  /** Every job handed to {@link ArrayFailedJobStore.log}, oldest first. */
  readonly jobs: { job: Job; error: unknown }[] = []

  /** {@inheritDoc FailedJobStore.log} */
  log(job: Job, error: unknown): void {
    this.jobs.push({ job, error })
  }

  /** Forget every recorded failure — the `flush` equivalent. */
  flush(): void {
    this.jobs.length = 0
  }
}

/** The outcome of draining an {@link ArrayQueue} — the worker run summary. */
export interface WorkSummary {
  /** Jobs that completed successfully (possibly after one or more retries). */
  processed: number
  /** Jobs that exhausted their attempts and were recorded as failed. */
  failed: number
}

/**
 * Compose a job's {@link Job.middleware} pipeline around a terminal action — the Laravel
 * `Pipeline::send($job)->through($middleware)->then(...)` equivalent. Middleware run outermost-first
 * (array order); each decides whether to `await next()`. Skipping `next` short-circuits the rest of
 * the pipeline and the terminal action.
 */
function throughMiddleware(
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
 * Run a single job applying retry-up-to-`tries` semantics, with each attempt routed through the job's
 * {@link Job.middleware}. Resolves with the number of attempts made on success; on exhaustion it
 * throws an {@link AttemptsExhausted} carrier pairing the final error with the attempt count. Shared
 * by both drivers so their semantics never drift.
 *
 * @returns The number of attempts it took to succeed.
 * @throws {AttemptsExhausted} Once the job's attempts are exhausted; carries the final error.
 */
async function runWithRetries(job: Job): Promise<number> {
  // A job must always be attempted at least once, even if `tries` is mis-set to 0 or below.
  const maxAttempts = Math.max(job.tries, 1)
  const middleware = job.middleware()
  let attempt = 0
  let lastError: unknown
  while (attempt < maxAttempts) {
    attempt += 1
    try {
      await throughMiddleware(job, middleware, async () => {
        await job.handle()
      })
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

/**
 * Record a job that exhausted its attempts: fire its {@link Job.failed} hook, push a {@link FailedJob}
 * onto the driver's own `failed` list, and forward the job + error to the {@link FailedJobStore} when
 * one is configured. Shared by both drivers so failure handling never drifts.
 */
async function recordFailure(
  job: Job,
  cause: unknown,
  attempts: number,
  failed: FailedJob[],
  store: FailedJobStore | undefined,
): Promise<void> {
  await job.failed(cause)
  failed.push({ job, error: cause, attempts })
  store?.log(job, cause)
}

/** Options shared by both drivers — injects the clock and an optional failed-jobs store. */
interface DriverOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
  /**
   * Where to record jobs that exhaust their attempts — the `failed_jobs` provider. When omitted, a
   * fresh {@link ArrayFailedJobStore} is created so failures are always inspectable.
   */
  failer?: FailedJobStore
}

/** Options for a {@link SyncQueue}. */
export interface SyncQueueOptions extends DriverOptions {
  /**
   * When `true`, a job that exhausts its attempts rethrows from {@link SyncQueue.push}/`later`
   * instead of being recorded into {@link SyncQueue.failed}. Mirrors Laravel's sync driver, which
   * surfaces the exception to the caller. Defaults to `false` (record, do not throw). The job's
   * {@link Job.failed} hook still fires before the rethrow, matching Laravel.
   */
  rethrow?: boolean
}

/**
 * `SyncQueue` — the `Illuminate\Queue\SyncQueue` equivalent. Runs {@link Job.handle} immediately on
 * {@link SyncQueue.push} (awaiting it), applying retries up to {@link Job.tries} and routing each
 * attempt through the job's {@link Job.middleware}. On final failure it fires {@link Job.failed} and
 * either records a {@link FailedJob} into {@link SyncQueue.failed} (and the {@link FailedJobStore}) or
 * rethrows when constructed with `{ rethrow: true }`. {@link SyncQueue.size} is always `0` and
 * {@link SyncQueue.pop} always returns `undefined`, since nothing is ever stored.
 */
export class SyncQueue implements Queue {
  /** Jobs that exhausted their attempts (when not configured to rethrow). The `failed_jobs` log. */
  readonly failed: FailedJob[] = []

  /** The configured failed-jobs store every exhausted job is also forwarded to. */
  readonly failer: FailedJobStore

  private readonly rethrow: boolean

  constructor(options: SyncQueueOptions = {}) {
    this.rethrow = options.rethrow ?? false
    this.failer = options.failer ?? new ArrayFailedJobStore()
  }

  /** Run the job right now, awaiting it and applying retry/failed semantics. The `push` equivalent. */
  async push(job: Job): Promise<void> {
    await this.run(job)
  }

  /**
   * Run the job right now — the recorded delay is ignored because the sync driver never defers.
   * Provided for contract parity. The `later` equivalent.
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
      if (this.rethrow) {
        await job.failed(cause)
        throw cause
      }
      await recordFailure(job, cause, attempts, this.failed, this.failer)
    }
  }
}

/** Options for an {@link ArrayQueue}. */
export interface ArrayQueueOptions extends DriverOptions {
  /**
   * When `true`, {@link ArrayQueue.work} stops and rethrows on the first job that exhausts its
   * attempts instead of recording it and continuing. Defaults to `false` (record and keep draining).
   * The job's {@link Job.failed} hook still fires before the rethrow, matching Laravel.
   */
  rethrow?: boolean
}

/**
 * `ArrayQueue` — the in-memory array driver, the `Illuminate\Queue` array/test driver equivalent.
 * {@link ArrayQueue.push} stores a job immediately and {@link ArrayQueue.later} stores it with an
 * absolute `availableAt` computed from the injected {@link Clock}. {@link ArrayQueue.work} (alias
 * {@link ArrayQueue.process}) drains the *due* jobs FIFO — a delayed job stays put until the clock
 * reaches its `availableAt` — applying the same retry-then-failed semantics as {@link SyncQueue}.
 *
 * Jobs carrying a {@link Job.uniqueId} are deduplicated: enqueuing one whose id matches a job still
 * waiting is a no-op, mirroring `ShouldBeUnique`.
 */
export class ArrayQueue implements Queue {
  /** Jobs that exhausted their attempts during the last/ongoing drain. The `failed_jobs` log. */
  readonly failed: FailedJob[] = []

  /** The configured failed-jobs store every exhausted job is also forwarded to. */
  readonly failer: FailedJobStore

  private readonly jobs: QueuedJob[] = []
  private readonly rethrow: boolean
  private readonly now: Clock

  /**
   * @param options Injects the clock (defaults to `Date.now`), the failed-jobs store, and the
   *                rethrow flag. Tests pass a controllable clock to make delayed jobs deterministic.
   */
  constructor(options: ArrayQueueOptions = {}) {
    this.rethrow = options.rethrow ?? false
    this.now = options.now ?? Date.now
    this.failer = options.failer ?? new ArrayFailedJobStore()
  }

  /** Enqueue a job available immediately, deduplicating by {@link Job.uniqueId}. The `push` equivalent. */
  async push(job: Job): Promise<void> {
    this.enqueue(job, 0)
  }

  /**
   * Enqueue a job to become available `delaySeconds` from now, recording the absolute instant on the
   * {@link QueuedJob} envelope and deduplicating by {@link Job.uniqueId}. The job is withheld from
   * {@link ArrayQueue.work} until the injected clock reaches that instant. The `later` equivalent.
   */
  async later(delaySeconds: number, job: Job): Promise<void> {
    this.enqueue(job, delaySeconds)
  }

  /** Number of jobs waiting to be worked (due or not yet due). The `size` equivalent. */
  size(): number {
    return this.jobs.length
  }

  /** Remove and return the next queued job (FIFO), or `undefined` when empty. The `pop` equivalent. */
  pop(): QueuedJob | undefined {
    return this.jobs.shift()
  }

  /**
   * Drain every *due* queued job FIFO, running each with retry-up-to-`tries` semantics and through its
   * {@link Job.middleware} — the `queue:work` equivalent. A job is due once the injected clock has
   * reached its `availableAt`; not-yet-due (delayed) jobs are left in place and reported by
   * {@link ArrayQueue.size}. Successes increment {@link WorkSummary.processed}; exhausted jobs fire
   * {@link Job.failed} and are recorded into {@link ArrayQueue.failed} and the {@link FailedJobStore}
   * (or rethrow when constructed with `{ rethrow: true }`). Jobs added during the drain are worked too
   * if they become due before it ends.
   */
  async work(): Promise<WorkSummary> {
    let processed = 0
    let failed = 0
    let next = this.popDue()
    while (next !== undefined) {
      try {
        await runWithRetries(next.job)
        processed += 1
      } catch (error) {
        const cause = error instanceof AttemptsExhausted ? error.finalError : error
        const attempts = error instanceof AttemptsExhausted ? error.attempts : next.job.tries
        if (this.rethrow) {
          await next.job.failed(cause)
          throw cause
        }
        await recordFailure(next.job, cause, attempts, this.failed, this.failer)
        failed += 1
      }
      next = this.popDue()
    }
    return { processed, failed }
  }

  /** Alias for {@link ArrayQueue.work} — the `process` naming some call sites prefer. */
  process(): Promise<WorkSummary> {
    return this.work()
  }

  /** Store a job (computing its `availableAt`), unless an identical {@link Job.uniqueId} is queued. */
  private enqueue(job: Job, delaySeconds: number): void {
    if (job.uniqueId !== undefined && this.hasQueued(job.uniqueId)) return
    this.jobs.push({ job, delaySeconds, availableAt: this.now() + delaySeconds * 1000 })
  }

  /** Whether a waiting job already carries the given {@link Job.uniqueId}. */
  private hasQueued(uniqueId: string): boolean {
    return this.jobs.some((queued) => queued.job.uniqueId === uniqueId)
  }

  /** Remove and return the first job whose `availableAt` has passed (FIFO), or `undefined`. */
  private popDue(): QueuedJob | undefined {
    const at = this.now()
    const index = this.jobs.findIndex((queued) => queued.availableAt <= at)
    if (index === -1) return undefined
    return this.jobs.splice(index, 1)[0]
  }
}
