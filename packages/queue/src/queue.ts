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
 * The most attempts a job may make before it is failed — the lower of {@link Job.tries} and
 * {@link Job.maxExceptions} (every attempt here throws, so a "distinct exception" is just an attempt),
 * floored at `1` so a job is always tried at least once even if `tries` is mis-set to 0 or below.
 */
function maxAttemptsFor(job: Job): number {
  const byTries = Math.max(job.tries, 1)
  if (job.maxExceptions === undefined) return byTries
  return Math.max(Math.min(byTries, job.maxExceptions), 1)
}

/**
 * Resolve the backoff (in seconds) to wait before re-attempting a job whose attempt number just
 * failed — the `backoff()` resolution. `attemptJustMade` is 1-based. A scalar backoff applies to every
 * retry; an array indexes per-attempt (the last entry repeating once exhausted). Returns `0` when the
 * job declares no backoff (or a non-positive one), signalling the driver to retry inline rather than
 * re-queue with a delay.
 */
async function backoffFor(job: Job, attemptJustMade: number): Promise<number> {
  const backoff = await job.backoff()
  if (backoff === undefined) return 0
  const seconds = Array.isArray(backoff)
    ? (backoff[Math.min(attemptJustMade - 1, backoff.length - 1)] ?? 0)
    : backoff
  return Math.max(seconds, 0)
}

/**
 * Run a single job applying retry-up-to-`tries` semantics, with each attempt routed through the job's
 * {@link Job.middleware}. Resolves with the number of attempts made on success; on exhaustion it
 * throws an {@link AttemptsExhausted} carrier pairing the final error with the attempt count. Shared
 * by both drivers so their semantics never drift.
 *
 * @param job The job to run.
 * @param startAttempt Attempts already made on prior (re-queued) envelopes; defaults to `0`.
 * @returns The number of attempts it took to succeed.
 * @throws {AttemptsExhausted} Once the job's attempts are exhausted; carries the final error.
 */
async function runWithRetries(job: Job, startAttempt?: number): Promise<number> {
  const maxAttempts = maxAttemptsFor(job)
  const middleware = job.middleware()
  let attempt = startAttempt ?? 0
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

/** The outcome of a single backoff-aware attempt run by {@link runOnce}. */
type AttemptOutcome =
  | { readonly status: 'processed'; readonly attempt: number }
  | { readonly status: 'retry'; readonly attempt: number; readonly backoffSeconds: number }
  | { readonly status: 'failed'; readonly attempt: number; readonly error: unknown }

/**
 * Run exactly one attempt of a job (through its {@link Job.middleware}), reporting whether it should be
 * re-queued with a backoff delay, has exhausted its attempts, or succeeded — the per-attempt half of
 * the `backoff()` re-queue path. `priorAttempts` is how many attempts earlier envelopes already made.
 * A `retry` outcome carries the seconds to defer the next attempt; the caller re-queues accordingly.
 */
async function runOnce(job: Job, priorAttempts: number): Promise<AttemptOutcome> {
  const attempt = priorAttempts + 1
  const middleware = job.middleware()
  try {
    await throughMiddleware(job, middleware, async () => {
      await job.handle()
    })
    return { status: 'processed', attempt }
  } catch (error) {
    if (attempt >= maxAttemptsFor(job)) return { status: 'failed', attempt, error }
    return { status: 'retry', attempt, backoffSeconds: await backoffFor(job, attempt) }
  }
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
 * {@link ArrayQueue.push} stores a job immediately (honouring a job-level {@link Job.delay}) and
 * {@link ArrayQueue.later} stores it with an absolute `availableAt` computed from the injected
 * {@link Clock}. {@link ArrayQueue.work} (alias {@link ArrayQueue.process}) drains the *due* jobs FIFO
 * — a delayed job stays put until the clock reaches its `availableAt`.
 *
 * Retries: a job with no {@link Job.backoff} is retried inline up to {@link Job.tries} within a single
 * drain (the original behaviour). A job that declares a positive backoff is instead **re-queued** with
 * that delay after a failed attempt — it becomes due later, its attempt count carried on the
 * {@link QueuedJob} envelope — until it succeeds or its attempts (bounded by {@link Job.tries} and
 * {@link Job.maxExceptions}) are exhausted, at which point it fires {@link Job.failed} and is recorded.
 *
 * Jobs carrying a {@link Job.uniqueId} are deduplicated: enqueuing one whose id is still active (a
 * matching job is queued or in flight, or its {@link Job.uniqueFor} window has not elapsed) is a no-op,
 * mirroring `ShouldBeUnique`. The lock releases when the job finishes (unless `uniqueFor` holds it).
 */
export class ArrayQueue implements Queue {
  /** Jobs that exhausted their attempts during the last/ongoing drain. The `failed_jobs` log. */
  readonly failed: FailedJob[] = []

  /** The configured failed-jobs store every exhausted job is also forwarded to. */
  readonly failer: FailedJobStore

  private readonly jobs: QueuedJob[] = []
  private readonly rethrow: boolean
  private readonly now: Clock
  /** Active {@link Job.uniqueId} locks → the epoch-ms instant each releases (`Infinity` until done). */
  private readonly uniqueLocks = new Map<string, number>()

  /**
   * @param options Injects the clock (defaults to `Date.now`), the failed-jobs store, and the
   *                rethrow flag. Tests pass a controllable clock to make delayed jobs deterministic.
   */
  constructor(options: ArrayQueueOptions = {}) {
    this.rethrow = options.rethrow ?? false
    this.now = options.now ?? Date.now
    this.failer = options.failer ?? new ArrayFailedJobStore()
  }

  /**
   * Enqueue a job, deduplicating by {@link Job.uniqueId}. Available immediately unless the job sets a
   * {@link Job.delay}, in which case it is deferred by that many seconds. The `push` equivalent.
   */
  async push(job: Job): Promise<void> {
    this.enqueue(job, job.delay ?? 0, 0)
  }

  /**
   * Enqueue a job to become available `delaySeconds` from now, recording the absolute instant on the
   * {@link QueuedJob} envelope and deduplicating by {@link Job.uniqueId}. The job is withheld from
   * {@link ArrayQueue.work} until the injected clock reaches that instant. The `later` equivalent.
   */
  async later(delaySeconds: number, job: Job): Promise<void> {
    this.enqueue(job, delaySeconds, 0)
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
   * Drain every *due* queued job FIFO, running each through its {@link Job.middleware} — the
   * `queue:work` equivalent. A job is due once the injected clock has reached its `availableAt`;
   * not-yet-due (delayed) and backoff-re-queued jobs are left in place and reported by
   * {@link ArrayQueue.size}. Successes increment {@link WorkSummary.processed}; jobs that exhaust their
   * attempts fire {@link Job.failed} and are recorded into {@link ArrayQueue.failed} and the
   * {@link FailedJobStore} (or rethrow when constructed with `{ rethrow: true }`). A job with a
   * positive {@link Job.backoff} that fails but has attempts left is re-queued (not failed) and worked
   * again once its backoff elapses. Jobs added during the drain are worked too if they become due.
   */
  async work(): Promise<WorkSummary> {
    let processed = 0
    let failed = 0
    let next = this.popDue()
    while (next !== undefined) {
      const outcome = await this.runQueued(next)
      if (outcome === 'processed') processed += 1
      else if (outcome === 'failed') failed += 1
      // 'retry' re-queued the job (already back on `this.jobs`); it counts as neither here.
      next = this.popDue()
    }
    return { processed, failed }
  }

  /** Alias for {@link ArrayQueue.work} — the `process` naming some call sites prefer. */
  process(): Promise<WorkSummary> {
    return this.work()
  }

  /**
   * Run a single popped envelope, returning how the drain should account for it. A job with no
   * {@link Job.backoff} uses the inline retry-up-to-`tries` loop; one with a positive backoff makes a
   * single attempt and is re-queued (status `'retry'`) when it fails with attempts to spare.
   */
  private async runQueued(queued: QueuedJob): Promise<'processed' | 'failed' | 'retry'> {
    return (await queued.job.backoff()) === undefined
      ? this.runInline(queued)
      : this.runWithBackoff(queued)
  }

  /** The original inline path: retry up to `tries` within this drain, then record/rethrow on failure. */
  private async runInline(queued: QueuedJob): Promise<'processed' | 'failed'> {
    try {
      await runWithRetries(queued.job, queued.attempts ?? 0)
      this.releaseUnique(queued.job)
      return 'processed'
    } catch (error) {
      const cause = error instanceof AttemptsExhausted ? error.finalError : error
      const attempts = error instanceof AttemptsExhausted ? error.attempts : queued.job.tries
      return this.fail(queued.job, cause, attempts)
    }
  }

  /** The backoff path: one attempt, then re-queue with the backoff delay or record on exhaustion. */
  private async runWithBackoff(queued: QueuedJob): Promise<'processed' | 'failed' | 'retry'> {
    const outcome = await runOnce(queued.job, queued.attempts ?? 0)
    if (outcome.status === 'processed') {
      this.releaseUnique(queued.job)
      return 'processed'
    }
    if (outcome.status === 'retry') {
      // Bypass dedup: the job's unique lock is still held, so it would re-dedup against itself.
      this.store(queued.job, outcome.backoffSeconds, outcome.attempt)
      return 'retry'
    }
    return this.fail(queued.job, outcome.error, outcome.attempt)
  }

  /** Fire {@link Job.failed}, release the unique lock, then rethrow or record per the rethrow flag. */
  private async fail(job: Job, cause: unknown, attempts: number): Promise<'failed'> {
    this.releaseUnique(job)
    if (this.rethrow) {
      await job.failed(cause)
      throw cause
    }
    await recordFailure(job, cause, attempts, this.failed, this.failer)
    return 'failed'
  }

  /** Store a fresh job (computing its `availableAt`), unless an identical {@link Job.uniqueId} is active. */
  private enqueue(job: Job, delaySeconds: number, attempts: number): void {
    if (job.uniqueId !== undefined) {
      if (this.uniqueActive(job.uniqueId)) return
      this.uniqueLocks.set(
        job.uniqueId,
        job.uniqueFor === undefined ? Number.POSITIVE_INFINITY : this.now() + job.uniqueFor * 1000,
      )
    }
    this.store(job, delaySeconds, attempts)
  }

  /** Push an envelope onto the queue without any uniqueness check (used for fresh + re-queued jobs). */
  private store(job: Job, delaySeconds: number, attempts: number): void {
    this.jobs.push({ job, delaySeconds, availableAt: this.now() + delaySeconds * 1000, attempts })
  }

  /** Whether a {@link Job.uniqueId} lock is currently held (purging it lazily once its window passes). */
  private uniqueActive(uniqueId: string): boolean {
    const releaseAt = this.uniqueLocks.get(uniqueId)
    if (releaseAt === undefined) return false
    if (releaseAt <= this.now()) {
      this.uniqueLocks.delete(uniqueId)
      return false
    }
    return true
  }

  /** Release a finished job's {@link Job.uniqueId} lock, unless {@link Job.uniqueFor} still holds it. */
  private releaseUnique(job: Job): void {
    if (job.uniqueId === undefined || job.uniqueFor !== undefined) return
    this.uniqueLocks.delete(job.uniqueId)
  }

  /** Remove and return the first job whose `availableAt` has passed (FIFO), or `undefined`. */
  private popDue(): QueuedJob | undefined {
    const at = this.now()
    const index = this.jobs.findIndex((queued) => queued.availableAt <= at)
    if (index === -1) return undefined
    return this.jobs.splice(index, 1)[0]
  }
}
