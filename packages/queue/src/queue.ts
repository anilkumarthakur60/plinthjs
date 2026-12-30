/**
 * The queue drivers: the sync driver and the in-memory test array driver. Both share the same
 * retry-then-fail semantics: an attempt is made, and while it throws and attempts remain below the
 * job's {@link Job.tries} the driver tries again; once attempts are exhausted the job's
 * {@link Job.failed} hook runs and the error is either recorded into a {@link FailedJobStore} or
 * rethrown.
 *
 * Time is injected: each driver takes `{ now?: () => number }` returning epoch milliseconds (the same
 * {@link Clock} seam as `@plinthjs/cache`/`@plinthjs/rate-limiter`), so delayed jobs are deterministic in
 * tests. `later(delaySeconds, job)` records an absolute `availableAt` on the {@link QueuedJob}
 * envelope; the {@link ArrayQueue} only releases a job to {@link ArrayQueue.work} once that instant
 * has passed, while the {@link SyncQueue} still runs inline.
 */

import { JobFailed, JobProcessed, JobProcessing, JobQueued, JobReleased } from './events'
import { runThroughMiddleware } from './job'

import type { EventsDispatcher } from './events'
import type { FailedJobStore, Job, QueuedJob } from './job'

/** Epoch-millisecond clock - the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/**
 * The half of a queue that application code dispatches to. Every driver has it, including the
 * durable one, whose other operations are asynchronous.
 */
export interface PushQueue {
  /** Enqueue a job for processing. */
  push(job: Job): Promise<void>
  /** Enqueue a job to become available after a delay in seconds. */
  later(delaySeconds: number, job: Job): Promise<void>
}

/**
 * The queue contract. {@link Queue.push} enqueues
 * a job, {@link Queue.later} enqueues it with a recorded delay, {@link Queue.size} reports the depth,
 * and {@link Queue.pop} removes and returns the next {@link QueuedJob} (FIFO) or `undefined` when empty.
 */
export interface Queue extends PushQueue {
  /** Number of jobs currently waiting in the queue. */
  size(): number
  /** Remove and return the next queued job (FIFO), or `undefined` when empty. */
  pop(): QueuedJob | undefined
}

/** A failed job together with the error that exhausted its attempts - the `failed_jobs` row equivalent. */
export interface FailedJob {
  /** The job whose attempts were exhausted. */
  job: Job
  /** The error thrown by the final attempt. */
  error: unknown
  /** How many attempts were made before giving up. */
  attempts: number
}

/**
 * The default {@link FailedJobStore} - an in-memory `failed_jobs` table, the
 * an array-store equivalent for tests. Records each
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

  /** Forget every recorded failure. */
  flush(): void {
    this.jobs.length = 0
  }
}

/** The outcome of draining an {@link ArrayQueue} - the worker run summary. */
export interface WorkSummary {
  /** Jobs that completed successfully (possibly after one or more retries). */
  processed: number
  /** Jobs that exhausted their attempts and were recorded as failed. */
  failed: number
}

/**
 * The most attempts a job may make before it is failed - the lower of {@link Job.tries} and
 * {@link Job.maxExceptions} (every attempt here throws, so a "distinct exception" is just an attempt),
 * floored at `1` so a job is always tried at least once even if `tries` is mis-set to 0 or below.
 */
export function maxAttemptsFor(job: Job): number {
  const byTries = Math.max(job.tries, 1)
  if (job.maxExceptions === undefined) return byTries
  return Math.max(Math.min(byTries, job.maxExceptions), 1)
}

/**
 * Resolve the backoff (in seconds) to wait before re-attempting a job whose attempt number just
 * failed - the `backoff()` resolution. `attemptJustMade` is 1-based. A scalar backoff applies to every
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

/** The outcome of an inline retry loop run by {@link runWithRetries}. */
type InlineOutcome =
  | { readonly status: 'processed'; readonly attempts: number }
  | { readonly status: 'released'; readonly attempts: number; readonly delaySeconds: number }

/**
 * Run a single job applying retry-up-to-`tries` semantics, with each attempt routed through the job's
 * {@link Job.middleware}. Resolves with a `processed` outcome carrying the attempt count, or a
 * `released` outcome when a middleware asked to {@link Job.release} (a release does not consume an
 * attempt - `attempts` reports only the failed ones); on exhaustion it throws an
 * {@link AttemptsExhausted} carrier pairing the final error with the attempt count. Shared by both
 * drivers so their semantics never drift.
 *
 * @param job The job to run.
 * @param startAttempt Attempts already made on prior (re-queued) envelopes; defaults to `0`.
 * @param events Optional lifecycle events seam; fires `JobProcessing`/`JobProcessed` per attempt.
 * @throws {AttemptsExhausted} Once the job's attempts are exhausted; carries the final error.
 */
async function runWithRetries(
  job: Job,
  startAttempt?: number,
  events?: EventsDispatcher,
): Promise<InlineOutcome> {
  const maxAttempts = maxAttemptsFor(job)
  const middleware = job.middleware()
  let attempt = startAttempt ?? 0
  let lastError: unknown
  while (attempt < maxAttempts) {
    attempt += 1
    events?.dispatch(new JobProcessing(job, attempt))
    try {
      await runThroughMiddleware(job, middleware, async () => {
        await job.handle()
      })
      const releaseDelay = job.pullReleaseDelay()
      if (releaseDelay !== undefined) {
        return { status: 'released', attempts: attempt - 1, delaySeconds: releaseDelay }
      }
      events?.dispatch(new JobProcessed(job, attempt))
      return { status: 'processed', attempts: attempt }
    } catch (error) {
      job.pullReleaseDelay() // discard a release requested by a layer that then threw
      lastError = error
    }
  }
  throw new AttemptsExhausted(lastError, attempt)
}

/** The outcome of a single backoff-aware attempt run by {@link runOnce}. */
type AttemptOutcome =
  | { readonly status: 'processed'; readonly attempt: number }
  | { readonly status: 'released'; readonly attempt: number; readonly delaySeconds: number }
  | {
      readonly status: 'retry'
      readonly attempt: number
      readonly backoffSeconds: number
      readonly error: unknown
    }
  | { readonly status: 'failed'; readonly attempt: number; readonly error: unknown }

/**
 * Run exactly one attempt of a job (through its {@link Job.middleware}), reporting whether it should be
 * re-queued with a backoff delay, was {@link Job.release}d by a middleware (which does not consume an
 * attempt - the outcome's `attempt` stays at `priorAttempts`), has exhausted its attempts, or
 * succeeded - the per-attempt half of the `backoff()` re-queue path. `priorAttempts` is how many
 * attempts earlier envelopes already made. A `retry` outcome carries the seconds to defer the next
 * attempt; the caller re-queues accordingly.
 */
export async function runOnce(
  job: Job,
  priorAttempts: number,
  events?: EventsDispatcher,
): Promise<AttemptOutcome> {
  const attempt = priorAttempts + 1
  const middleware = job.middleware()
  events?.dispatch(new JobProcessing(job, attempt))
  try {
    await runThroughMiddleware(job, middleware, async () => {
      await job.handle()
    })
    const releaseDelay = job.pullReleaseDelay()
    if (releaseDelay !== undefined) {
      return { status: 'released', attempt: priorAttempts, delaySeconds: releaseDelay }
    }
    events?.dispatch(new JobProcessed(job, attempt))
    return { status: 'processed', attempt }
  } catch (error) {
    job.pullReleaseDelay() // discard a release requested by a layer that then threw
    if (attempt >= maxAttemptsFor(job)) return { status: 'failed', attempt, error }
    return { status: 'retry', attempt, backoffSeconds: await backoffFor(job, attempt), error }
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
  events: EventsDispatcher | undefined,
): Promise<void> {
  await job.failed(cause)
  failed.push({ job, error: cause, attempts })
  store?.log(job, cause)
  events?.dispatch(new JobFailed(job, cause, attempts))
  await settleFailure(job, cause)
}

/**
 * Bookkeeping after a job finished successfully: count it in its batch (which fires the batch
 * callbacks when it was the last one) and push the next job of its chain onto the same driver, so
 * every chained job runs through the normal worker path (retries, middleware, failure handling).
 */
async function settleSuccess(job: Job, queue: Queue): Promise<void> {
  await job.batch()?.recordSuccess?.(job)
  const link = job.pullChain()
  if (link === undefined) return
  link.state.ran += 1
  const [next, ...rest] = link.rest
  if (next === undefined) {
    link.state.completed = true
    return
  }
  next.withChain({ rest, state: link.state })
  await queue.push(next)
}

/** Bookkeeping after a job exhausted its attempts: stop its chain and count it in its batch. */
async function settleFailure(job: Job, cause: unknown): Promise<void> {
  const link = job.pullChain()
  if (link !== undefined) {
    link.state.error = cause
    await link.state.onFailure?.(cause)
  }
  await job.batch()?.recordFailure?.(job, cause)
}

/** Options shared by both drivers - injects the clock and an optional failed-jobs store. */
interface DriverOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
  /**
   * Where to record jobs that exhaust their attempts - the `failed_jobs` provider. When omitted, a
   * fresh {@link ArrayFailedJobStore} is created so failures are always inspectable.
   */
  failer?: FailedJobStore
  /**
   * Lifecycle events seam - when set, the driver dispatches `JobQueued`/`JobProcessing`/
   * `JobProcessed`/`JobReleased`/`JobFailed` event objects as jobs move through it. Omit for silence.
   */
  events?: EventsDispatcher
}

/** Options for a {@link SyncQueue}. */
export interface SyncQueueOptions extends DriverOptions {
  /**
   * When `true`, a job that exhausts its attempts rethrows from {@link SyncQueue.push}/`later`
   * instead of being recorded into {@link SyncQueue.failed}. Mirrors the usual sync driver, which
   * surfaces the exception to the caller. Defaults to `false` (record, do not throw). The job's
   * {@link Job.failed} hook still fires before the rethrow.
   */
  rethrow?: boolean
}

/**
 * `SyncQueue`. Runs {@link Job.handle} immediately on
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
  private readonly events: EventsDispatcher | undefined

  constructor(options: SyncQueueOptions = {}) {
    this.rethrow = options.rethrow ?? false
    this.failer = options.failer ?? new ArrayFailedJobStore()
    this.events = options.events
  }

  /** Run the job right now, awaiting it and applying retry/failed semantics. */
  async push(job: Job): Promise<void> {
    await this.run(job)
  }

  /**
   * Run the job right now - the recorded delay is ignored because the sync driver never defers.
   * Provided for contract parity.
   */
  async later(_delaySeconds: number, job: Job): Promise<void> {
    await this.run(job)
  }

  /** This queue itself: it runs every job, whatever queue it is meant for. */
  on(_queue: string): PushQueue {
    return this
  }

  /** Always `0`: the sync driver never stores jobs. */
  size(): number {
    return 0
  }

  /** Always `undefined`: the sync driver never stores jobs. */
  pop(): QueuedJob | undefined {
    return undefined
  }

  private async run(job: Job): Promise<void> {
    try {
      // A `released` outcome is ignored: the sync driver cannot defer, matching the usual sync
      // connection where `release()` is a no-op and the job simply ends.
      await runWithRetries(job, 0, this.events)
    } catch (error) {
      const cause = error instanceof AttemptsExhausted ? error.finalError : error
      const attempts = error instanceof AttemptsExhausted ? error.attempts : job.tries
      if (this.rethrow) {
        await job.failed(cause)
        this.events?.dispatch(new JobFailed(job, cause, attempts))
        await settleFailure(job, cause)
        throw cause
      }
      await recordFailure(job, cause, attempts, this.failed, this.failer, this.events)
      return
    }
    await settleSuccess(job, this)
  }
}

/** Options for an {@link ArrayQueue}. */
export interface ArrayQueueOptions extends DriverOptions {
  /**
   * When `true`, {@link ArrayQueue.work} stops and rethrows on the first job that exhausts its
   * attempts instead of recording it and continuing. Defaults to `false` (record and keep draining).
   * The job's {@link Job.failed} hook still fires before the rethrow.
   */
  rethrow?: boolean
}

/**
 * `ArrayQueue` - the in-memory array driver for tests.
 * {@link ArrayQueue.push} stores a job immediately (honouring a job-level {@link Job.delay}) and
 * {@link ArrayQueue.later} stores it with an absolute `availableAt` computed from the injected
 * {@link Clock}. {@link ArrayQueue.work} (alias {@link ArrayQueue.process}) drains the *due* jobs FIFO
 * - a delayed job stays put until the clock reaches its `availableAt`.
 *
 * Retries: a job with no {@link Job.backoff} is retried inline up to {@link Job.tries} within a single
 * drain (the original behaviour). A job that declares a positive backoff is instead **re-queued** with
 * that delay after a failed attempt - it becomes due later, its attempt count carried on the
 * {@link QueuedJob} envelope - until it succeeds or its attempts (bounded by {@link Job.tries} and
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
  /** The instant the drain in progress started, or `undefined` when none is running. */
  private drainStartedAt: number | undefined
  private readonly rethrow: boolean
  private readonly now: Clock
  private readonly events: EventsDispatcher | undefined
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
    this.events = options.events
  }

  /**
   * Enqueue a job, deduplicating by {@link Job.uniqueId}. Available immediately unless the job sets a
   * {@link Job.delay}, in which case it is deferred by that many seconds.
   */
  async push(job: Job): Promise<void> {
    this.enqueue(job, job.delay ?? 0, 0)
  }

  /**
   * Enqueue a job to become available `delaySeconds` from now, recording the absolute instant on the
   * {@link QueuedJob} envelope and deduplicating by {@link Job.uniqueId}. The job is withheld from
   * {@link ArrayQueue.work} until the injected clock reaches that instant.
   */
  async later(delaySeconds: number, job: Job): Promise<void> {
    this.enqueue(job, delaySeconds, 0)
  }

  /** This queue itself: it runs every job, whatever queue it is meant for. */
  on(_queue: string): PushQueue {
    return this
  }

  /** Number of jobs waiting to be worked (due or not yet due). */
  size(): number {
    return this.jobs.length
  }

  /** Remove and return the next queued job (FIFO), or `undefined` when empty. */
  pop(): QueuedJob | undefined {
    return this.jobs.shift()
  }

  /**
   * Drain every *due* queued job FIFO, running each through its {@link Job.middleware}. A job is due once the injected clock has reached its `availableAt`;
   * not-yet-due (delayed) and backoff-re-queued jobs are left in place and reported by
   * {@link ArrayQueue.size}. Successes increment {@link WorkSummary.processed}; jobs that exhaust their
   * attempts fire {@link Job.failed} and are recorded into {@link ArrayQueue.failed} and the
   * {@link FailedJobStore} (or rethrow when constructed with `{ rethrow: true }`). A job with a
   * positive {@link Job.backoff} that fails but has attempts left is re-queued (not failed) and worked
   * again once its backoff elapses. Due-ness is measured against the instant the drain *started*.
   * A new job pushed with no delay while the drain runs (a chained job, a batch member) counts as
   * due at that instant, so it is worked in the same drain on any clock. A job that is released or
   * backed off is only worked again once the clock has reached its new `availableAt`, so a job that
   * re-releases itself forever - say an overlap lock held by another worker - cannot spin the
   * drain indefinitely.
   */
  async work(): Promise<WorkSummary> {
    let processed = 0
    let failed = 0
    const startedAt = this.now()
    const outerDrainStartedAt = this.drainStartedAt
    this.drainStartedAt = startedAt
    try {
      let next = this.popDue(startedAt)
      while (next !== undefined) {
        const outcome = await this.runQueued(next)
        if (outcome === 'processed') processed += 1
        else if (outcome === 'failed') failed += 1
        // 'retry' re-queued the job (already back on `this.jobs`); it counts as neither here.
        next = this.popDue(startedAt)
      }
    } finally {
      this.drainStartedAt = outerDrainStartedAt
    }
    return { processed, failed }
  }

  /** Alias for {@link ArrayQueue.work} - the `process` naming some call sites prefer. */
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
  private async runInline(queued: QueuedJob): Promise<'processed' | 'failed' | 'retry'> {
    try {
      const outcome = await runWithRetries(queued.job, queued.attempts ?? 0, this.events)
      if (outcome.status === 'released') {
        return this.requeueReleased(queued.job, outcome.delaySeconds, outcome.attempts)
      }
      this.releaseUnique(queued.job)
      await settleSuccess(queued.job, this)
      return 'processed'
    } catch (error) {
      const cause = error instanceof AttemptsExhausted ? error.finalError : error
      const attempts = error instanceof AttemptsExhausted ? error.attempts : queued.job.tries
      return this.fail(queued.job, cause, attempts)
    }
  }

  /** The backoff path: one attempt, then re-queue with the backoff delay or record on exhaustion. */
  private async runWithBackoff(queued: QueuedJob): Promise<'processed' | 'failed' | 'retry'> {
    const outcome = await runOnce(queued.job, queued.attempts ?? 0, this.events)
    if (outcome.status === 'processed') {
      this.releaseUnique(queued.job)
      await settleSuccess(queued.job, this)
      return 'processed'
    }
    if (outcome.status === 'released') {
      return this.requeueReleased(queued.job, outcome.delaySeconds, outcome.attempt)
    }
    if (outcome.status === 'retry') {
      // Bypass dedup: the job's unique lock is still held, so it would re-dedup against itself.
      this.store(queued.job, outcome.backoffSeconds, outcome.attempt)
      this.events?.dispatch(new JobReleased(queued.job, outcome.backoffSeconds))
      return 'retry'
    }
    return this.fail(queued.job, outcome.error, outcome.attempt)
  }

  /**
   * Re-queue a job a middleware {@link Job.release}d, keeping its attempt count (a release does not
   * consume an attempt) and bypassing dedup - the envelope's unique lock is still held.
   */
  private requeueReleased(job: Job, delaySeconds: number, attempts: number): 'retry' {
    this.store(job, delaySeconds, attempts)
    this.events?.dispatch(new JobReleased(job, delaySeconds))
    return 'retry'
  }

  /** Fire {@link Job.failed}, release the unique lock, then rethrow or record per the rethrow flag. */
  private async fail(job: Job, cause: unknown, attempts: number): Promise<'failed'> {
    this.releaseUnique(job)
    if (this.rethrow) {
      await job.failed(cause)
      this.events?.dispatch(new JobFailed(job, cause, attempts))
      await settleFailure(job, cause)
      throw cause
    }
    await recordFailure(job, cause, attempts, this.failed, this.failer, this.events)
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
    this.store(job, delaySeconds, attempts, true)
    this.events?.dispatch(new JobQueued(job, delaySeconds))
  }

  /** Push an envelope onto the queue without any uniqueness check (used for fresh + re-queued jobs). */
  private store(job: Job, delaySeconds: number, attempts: number, fresh = false): void {
    let availableAt = this.now() + delaySeconds * 1000
    // A brand-new job with no delay that is pushed while a drain is running (a chained job, a batch
    // member) is due in that same drain, whatever the clock reads by now. Releases and backoff
    // re-queues keep the drain-start rule, so a job that re-releases itself forever cannot spin.
    if (fresh && delaySeconds === 0 && this.drainStartedAt !== undefined) {
      availableAt = Math.min(availableAt, this.drainStartedAt)
    }
    this.jobs.push({ job, delaySeconds, availableAt, attempts })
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

  /** Remove and return the first job whose `availableAt` had passed at `at` (FIFO), or `undefined`. */
  private popDue(at: number): QueuedJob | undefined {
    const index = this.jobs.findIndex((queued) => queued.availableAt <= at)
    if (index === -1) return undefined
    return this.jobs.splice(index, 1)[0]
  }
}
