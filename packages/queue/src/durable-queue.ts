/**
 * `DurableQueue` keeps jobs in a {@link QueueStore} (a SQL table or Redis) instead of in memory. Jobs
 * survive a restart, and any number of worker processes can share one queue.
 *
 * Delivery is at least once. A worker reserves a job for {@link DurableQueueOptions.retryAfter}
 * seconds; if it dies, the job is handed out again after that (or recorded as failed, when that was
 * its last attempt). So `retryAfter` must be longer than the slowest job, and a job with more than
 * one attempt should be safe to run twice.
 */

import { setTimeout as delay } from 'node:timers/promises'

import { JobFailed, JobQueued, JobReleased } from './events'
import { maxAttemptsFor, runOnce } from './queue'

import type { EventsDispatcher } from './events'
import type { FailedJobRecorder } from './failed-jobs'
import type { Job } from './job'
import type { JobHistoryRecorder } from './job-history'
import type { Clock, PushQueue, WorkSummary } from './queue'
import type { JobPayload, JobRegistry } from './serializer'
import type { QueueStore, ReservedJob, StoredJob } from './stores'

/** The locks behind {@link Job.uniqueId}. A `@plinthjs/cache` `Repository` satisfies it. */
export interface UniqueLocks {
  /** Store the key only when absent, returning whether it was stored. */
  add(key: string, value: string, ttlSeconds?: number): Promise<boolean>
  forget(key: string): Promise<unknown>
}

/** Options for a {@link DurableQueue}. */
export interface DurableQueueOptions {
  store: QueueStore
  /** The job classes this queue may store and run. */
  registry: JobRegistry
  /** The connection name recorded with failures. Defaults to `default`. */
  connection?: string
  /** The queue used when none is named. Defaults to `default`. */
  queue?: string
  /** Seconds before an unconfirmed job is handed to another worker. Defaults to 90. */
  retryAfter?: number
  /** Records jobs that ran out of attempts. */
  failed?: FailedJobRecorder
  /** Records every attempt once it ends, such as a {@link DatabaseJobHistory}. */
  history?: JobHistoryRecorder
  /** Shared locks, required to push a job that has a `uniqueId`. */
  locks?: UniqueLocks
  events?: EventsDispatcher
  now?: Clock
}

/** A job on the queue. The data it carries is left out, as it may be private. */
export interface QueuedJobInfo {
  /** The name of the job class. */
  job: string
  /** Attempts started so far. */
  attempts: number
  /** When it may run, or when its attempt started if it is running. */
  at: Date
}

/** What happened to one job. */
export type JobOutcome = 'processed' | 'failed' | 'released'

/** What a worker is doing with a job, for {@link WorkOptions.onProgress}. */
export interface JobProgress {
  /** `released` means the job went back on the queue, to run again in `retryIn` seconds. */
  status: 'running' | JobOutcome
  /** The name of the job class. */
  job: string
  queue: string
  /** Which attempt this is, from 1. */
  attempt: number
  /** How long the attempt has taken, in milliseconds. */
  duration: number
  /** Why the attempt failed. Not set for a job that released itself. */
  error?: unknown
  retryIn?: number
}

/** Options for {@link DurableQueue.work}. */
export interface WorkOptions {
  /** The queues to read, in order of priority. Defaults to the queue's default. */
  queues?: readonly string[]
  /** Stop after this many jobs. */
  maxJobs?: number
  /** Stop after the current job once aborted. */
  signal?: AbortSignal
  /** Called when a job starts, and again when it is done, released or failed. */
  onProgress?: (progress: JobProgress) => void
}

/** Options for {@link DurableQueue.listen}. */
export interface ListenOptions extends WorkOptions {
  /** Seconds to wait when no job is available. Defaults to 1. */
  sleep?: number
  /** Called when the store cannot be reached. The worker waits and tries again. */
  onError?: (error: unknown) => void
}

/** How long a unique lock lasts when the job sets no `uniqueFor`, in case it is never released. */
const DEFAULT_UNIQUE_SECONDS = 86_400

export class DurableQueue implements PushQueue {
  private readonly store: QueueStore
  private readonly registry: JobRegistry
  private readonly connection: string
  private readonly defaultQueue: string
  private readonly retryAfterMs: number
  private readonly now: Clock
  /** The last history error shown, so a worker does not repeat it for every job. */
  private historyWarning: string | undefined

  constructor(private readonly options: DurableQueueOptions) {
    this.store = options.store
    this.registry = options.registry
    this.connection = options.connection ?? 'default'
    this.defaultQueue = options.queue ?? 'default'
    this.retryAfterMs = (options.retryAfter ?? 90) * 1000
    this.now = options.now ?? Date.now
  }

  /** Store a job, available at once unless it sets {@link Job.delay}. */
  async push(job: Job): Promise<void> {
    await this.enqueue(this.defaultQueue, job, job.delay ?? 0)
  }

  /** Store a job that becomes available after `delaySeconds`. */
  async later(delaySeconds: number, job: Job): Promise<void> {
    await this.enqueue(this.defaultQueue, job, delaySeconds)
  }

  /** The same connection, pushing to another named queue. */
  on(queue: string): PushQueue {
    return {
      push: (job) => this.enqueue(queue, job, job.delay ?? 0),
      later: (delaySeconds, job) => this.enqueue(queue, job, delaySeconds),
    }
  }

  /** Store an already serialized job, such as one from the failed jobs table. */
  async pushRaw(payload: string, queue: string = this.defaultQueue): Promise<void> {
    await this.store.push(queue, payload, this.now())
  }

  /** How many jobs are stored: waiting, delayed and reserved. */
  size(queue: string = this.defaultQueue): Promise<number> {
    return this.store.size(queue)
  }

  /** The jobs that are running now, and the next `limit` waiting ones. */
  async list(
    queue: string = this.defaultQueue,
    limit = 50,
  ): Promise<{ running: QueuedJobInfo[]; waiting: QueuedJobInfo[] }> {
    const { running, waiting } = await this.store.list(queue, this.now(), limit)
    const describe = (stored: StoredJob, at: number): QueuedJobInfo => ({
      job: jobName(stored.payload),
      attempts: stored.attempts,
      at: new Date(at),
    })
    return {
      running: running.map((stored) => describe(stored, stored.until - this.retryAfterMs)),
      waiting: waiting.map((stored) => describe(stored, stored.until)),
    }
  }

  /** Remove every job from a queue. */
  clear(queue: string = this.defaultQueue): Promise<void> {
    return this.store.clear(queue)
  }

  /** Run jobs until none is available, then report. */
  async work(options: WorkOptions = {}): Promise<WorkSummary> {
    const summary = { processed: 0, failed: 0 }
    const max = options.maxJobs ?? Number.POSITIVE_INFINITY
    for (let ran = 0; ran < max && options.signal?.aborted !== true; ran += 1) {
      const outcome = await this.workNext(options.queues, options.onProgress)
      if (outcome === undefined) break
      if (outcome !== 'released') summary[outcome] += 1
    }
    return summary
  }

  /** Run jobs as they arrive, until `signal` aborts or `maxJobs` have run. Resolves to how many jobs it ran. */
  async listen(options: ListenOptions = {}): Promise<number> {
    const { signal, onError } = options
    const max = options.maxJobs ?? Number.POSITIVE_INFINITY
    let ran = 0
    while (ran < max && signal?.aborted !== true) {
      let outcome: JobOutcome | undefined
      try {
        outcome = await this.workNext(options.queues, options.onProgress)
      } catch (error) {
        if (onError === undefined) throw error
        onError(error)
      }
      if (outcome === undefined) await pause((options.sleep ?? 1) * 1000, signal)
      else ran += 1
    }
    return ran
  }

  /** Run the next available job, or return `undefined` when there is none. */
  async workNext(
    queues: readonly string[] = [this.defaultQueue],
    onProgress?: WorkOptions['onProgress'],
  ): Promise<JobOutcome | undefined> {
    for (const queue of queues) {
      const now = this.now()
      const reserved = await this.store.reserve(queue, now, now + this.retryAfterMs)
      if (reserved !== undefined) return this.run(queue, reserved, onProgress)
    }
    return undefined
  }

  private async enqueue(queue: string, job: Job, delaySeconds: number): Promise<void> {
    if (job.batch() !== undefined) {
      throw new Error(
        'A batch keeps its progress in memory, so its jobs cannot go on a durable queue. Dispatch it on the sync or array driver.',
      )
    }
    const link = job.pullChain()
    if (link?.state.onFailure !== undefined) {
      throw new Error(
        "A chain's onFailure callback cannot be stored on a durable queue. Override failed() on the jobs instead.",
      )
    }
    const payload = JSON.stringify(this.registry.serialize(job, link?.rest))
    if (!(await this.lock(job))) return
    try {
      await this.store.push(queue, payload, this.now() + Math.max(delaySeconds, 0) * 1000)
    } catch (error) {
      await this.unlock(job, true)
      throw error
    }
    this.options.events?.dispatch(new JobQueued(job, delaySeconds))
  }

  private async run(
    queue: string,
    reserved: ReservedJob,
    onProgress: WorkOptions['onProgress'],
  ): Promise<JobOutcome> {
    const started = performance.now()
    const report = async (
      status: JobProgress['status'],
      details: Pick<JobProgress, 'error' | 'retryIn'> = {},
    ): Promise<void> => {
      const progress: JobProgress = {
        status,
        job: jobName(reserved.payload),
        queue,
        attempt: reserved.attempts,
        duration: performance.now() - started,
        ...details,
      }
      onProgress?.(progress)
      if (status === 'running') return
      try {
        await this.options.history?.record(progress)
      } catch (error) {
        // The job itself is settled, so a history that cannot be written must not change that.
        const message = error instanceof Error ? error.message : String(error)
        if (this.historyWarning !== message) process.emitWarning(`Job history: ${message}`)
        this.historyWarning = message
      }
    }
    let payload: JobPayload
    let job: Job
    try {
      payload = JSON.parse(reserved.payload) as JobPayload
      job = this.registry.deserialize(payload)
    } catch (error) {
      await this.record(queue, reserved, error)
      await report('failed', { error })
      return 'failed'
    }

    if (reserved.attempts > maxAttemptsFor(job)) {
      // Every allowed attempt was started and none was confirmed: the workers running it died.
      const error = new Error(
        `Job [${payload.job}] was attempted too many times without finishing.`,
      )
      await this.fail(queue, reserved, job, error, reserved.attempts - 1)
      await report('failed', { error })
      return 'failed'
    }

    await report('running')
    const outcome = await runOnce(job, reserved.attempts - 1, this.options.events)
    switch (outcome.status) {
      case 'processed': {
        const [next, ...rest] = payload.chain ?? []
        if (next !== undefined) {
          const chained = { ...next, ...(rest.length === 0 ? {} : { chain: rest }) }
          const wait = typeof next.data['delay'] === 'number' ? next.data['delay'] : 0
          await this.store.push(queue, JSON.stringify(chained), this.now() + wait * 1000)
        }
        await this.store.delete(queue, reserved)
        await this.unlock(job)
        await report('processed')
        return 'processed'
      }
      case 'failed': {
        await this.fail(queue, reserved, job, outcome.error, outcome.attempt)
        await report('failed', { error: outcome.error })
        return 'failed'
      }
      case 'released': {
        // At least a second, so a job that keeps releasing itself cannot spin the worker.
        const seconds = Math.max(outcome.delaySeconds, 1)
        await this.release(queue, reserved, job, seconds, outcome.attempt)
        await report('released', { retryIn: seconds })
        return 'released'
      }
      case 'retry': {
        await this.release(queue, reserved, job, outcome.backoffSeconds, outcome.attempt)
        await report('released', { error: outcome.error, retryIn: outcome.backoffSeconds })
        return 'released'
      }
    }
  }

  private async release(
    queue: string,
    reserved: ReservedJob,
    job: Job,
    seconds: number,
    attempts: number,
  ): Promise<void> {
    await this.store.release(queue, reserved, this.now() + seconds * 1000, attempts)
    this.options.events?.dispatch(new JobReleased(job, seconds))
  }

  private async fail(
    queue: string,
    reserved: ReservedJob,
    job: Job,
    error: unknown,
    attempts: number,
  ): Promise<void> {
    try {
      await job.failed(error)
    } finally {
      // Whatever the hook does, the job is finished: record it and take it off the queue.
      await this.record(queue, reserved, error)
      await this.unlock(job)
    }
    this.options.events?.dispatch(new JobFailed(job, error, attempts))
  }

  private async record(queue: string, reserved: ReservedJob, error: unknown): Promise<void> {
    await this.options.failed?.record({
      connection: this.connection,
      queue,
      payload: reserved.payload,
      error,
    })
    await this.store.delete(queue, reserved)
  }

  private async lock(job: Job): Promise<boolean> {
    if (job.uniqueId === undefined) return true
    if (this.options.locks === undefined) {
      throw new Error('A job with a uniqueId needs the `locks` option on a durable queue.')
    }
    return this.options.locks.add(lockKey(job), '1', job.uniqueFor ?? DEFAULT_UNIQUE_SECONDS)
  }

  /** Free a finished job's lock, unless `uniqueFor` asks to hold it (or `force` overrides that). */
  private async unlock(job: Job, force = false): Promise<void> {
    if (job.uniqueId === undefined || (job.uniqueFor !== undefined && !force)) return
    await this.options.locks?.forget(lockKey(job))
  }
}

/** The class name in a stored job, for messages. */
export function jobName(payload: string): string {
  try {
    return (JSON.parse(payload) as { job?: string }).job ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

function lockKey(job: Job): string {
  return `queue:unique:${String(job.uniqueId)}`
}

/** Wait, returning early (without throwing) when `signal` aborts. */
async function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  try {
    await delay(ms, undefined, signal === undefined ? {} : { signal })
  } catch {
    // Aborted: the caller checks the signal.
  }
}
