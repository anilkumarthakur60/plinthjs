/**
 * The dispatcher and chains — the Laravel `Illuminate\Bus\Dispatcher` and
 * `Illuminate\Bus\PendingChain` equivalents (batches live in `batch.ts`).
 *
 * {@link Dispatcher.dispatch} hands a single job to a queue (defaulting to a {@link SyncQueue} so
 * dispatch runs inline), honouring {@link Job.afterCommit} when a {@link TransactionsAware} seam is
 * injected. {@link Dispatcher.dispatchChain} runs an ordered list of jobs sequentially, stopping at
 * the first failure — the chain equivalent. {@link Dispatcher.batch} builds a {@link Batch} (stored
 * in the configured {@link BatchRepository} so {@link Dispatcher.findBatch} resolves it later — even
 * from another dispatcher sharing the repository). Everything stays deterministic: no timers, the
 * default queue runs jobs inline, and counters are plain integers.
 */

import { Batch } from './batch'
import { SyncQueue } from './queue'

import type { BatchRepository } from './batch'
import type { Job } from './job'
import type { Queue } from './queue'

/**
 * Run a job once, awaiting it. Resolves on success, rejects with the thrown error. Chains use this
 * directly (rather than the queue's retry loop) so a job's own `tries` still governs retries only
 * when dispatched through a driver, while chain sequencing stays explicit.
 */
async function runJob(job: Job): Promise<void> {
  await job.handle()
}

/** The result of running a {@link Dispatcher.dispatchChain} — how far the chain got. */
export interface ChainResult {
  /** Whether every job in the chain completed successfully. */
  completed: boolean
  /** Number of jobs that ran successfully before the chain stopped (or finished). */
  ran: number
  /** The error that stopped the chain, or `undefined` when it completed. */
  error?: unknown
}

/**
 * The database-transactions seam {@link Dispatcher.dispatch} consults for {@link Job.afterCommit}
 * jobs — the `Illuminate\Database\DatabaseTransactionsManager` surface reduced to what queueing
 * needs. Structural on purpose: `@plinthjs/database`'s `Connection` exposes `afterCommit(cb)` and
 * transaction tracking, so an app adapter wires the two by shape without this package importing it:
 *
 * @example
 * ```ts
 * // app wiring — adapt a @plinthjs/database Connection to the seam:
 * const transactions: TransactionsAware = {
 *   inTransaction: () => connection.transactionLevel() > 0,
 *   addAfterCommitCallback: (cb) => connection.afterCommit(cb),
 * }
 * const dispatcher = new Dispatcher(queue, { transactions })
 * ```
 */
export interface TransactionsAware {
  /** Register a callback to run once the current transaction commits. */
  addAfterCommitCallback(callback: () => void | Promise<void>): void
  /** Whether a database transaction is currently open. */
  inTransaction(): boolean
}

/** Options for a {@link Dispatcher} — the transactions and batch-persistence seams. */
export interface DispatcherOptions {
  /**
   * The transactions seam consulted for {@link Job.afterCommit} jobs. When omitted, `afterCommit`
   * is ignored and every dispatch enqueues immediately.
   */
  transactions?: TransactionsAware
  /**
   * Where {@link Dispatcher.batch} stores the batches it builds (and where
   * {@link Dispatcher.findBatch} looks them up). Share one repository across dispatchers so batches
   * survive instance boundaries. When omitted, batches are returned but not persisted.
   */
  batches?: BatchRepository
}

/**
 * `Dispatcher` — the `Illuminate\Bus\Dispatcher`/`Illuminate\Contracts\Bus\Dispatcher` equivalent.
 * Routes jobs to a {@link Queue}, runs chains, and builds batches. Constructed with a default queue
 * (a {@link SyncQueue}, so dispatch runs inline like Laravel's sync connection in tests).
 */
export class Dispatcher {
  private readonly defaultQueue: Queue
  private readonly transactions: TransactionsAware | undefined
  private readonly batches: BatchRepository | undefined

  /**
   * @param defaultQueue The queue {@link Dispatcher.dispatch} targets when none is passed. Defaults
   *                     to a fresh {@link SyncQueue}, which runs each job immediately.
   * @param options      The {@link TransactionsAware} and {@link BatchRepository} seams.
   */
  constructor(defaultQueue: Queue = new SyncQueue(), options: DispatcherOptions = {}) {
    this.defaultQueue = defaultQueue
    this.transactions = options.transactions
    this.batches = options.batches
  }

  /**
   * Dispatch a single job onto a queue — the `dispatch` equivalent. Uses {@link Dispatcher}'s default
   * queue unless an explicit `queue` is supplied. Returns once the queue has accepted (or, for the
   * sync driver, run) the job — except for an {@link Job.afterCommit} job dispatched while the
   * injected {@link TransactionsAware} seam reports an open transaction: that job is enqueued only
   * when the transaction commits (the `afterCommit` equivalent).
   */
  async dispatch(job: Job, queue: Queue = this.defaultQueue): Promise<void> {
    if (job.afterCommit === true && this.transactions?.inTransaction() === true) {
      this.transactions.addAfterCommitCallback(async () => {
        await queue.push(job)
      })
      return
    }
    await queue.push(job)
  }

  /**
   * Run an ordered list of jobs sequentially, stopping at the first failure — the
   * `Bus::chain([...])->dispatch()` equivalent. Each job is awaited before the next starts; a throw
   * halts the chain and the remaining jobs are not run. The thrown error is surfaced on the returned
   * {@link ChainResult} rather than rethrown, so callers can inspect how far the chain progressed.
   */
  async dispatchChain(jobs: readonly Job[]): Promise<ChainResult> {
    let ran = 0
    for (const job of jobs) {
      try {
        await runJob(job)
        ran += 1
      } catch (error) {
        return { completed: false, ran, error }
      }
    }
    return { completed: true, ran }
  }

  /**
   * Build a {@link Batch} over `jobs` — the `Bus::batch([...])` equivalent. The batch is stored in
   * the configured {@link BatchRepository} (when one was injected) and is not run until
   * {@link Batch.dispatch} is called; chain {@link Batch.onSuccess}/{@link Batch.onFailure}/
   * {@link Batch.onFinally}/{@link Batch.allowFailures} first to configure it.
   */
  batch(jobs: readonly Job[]): Batch {
    const batch = new Batch(jobs)
    this.batches?.store(batch)
    return batch
  }

  /**
   * Look a batch up by id in the configured {@link BatchRepository} — the `Bus::findBatch`
   * equivalent. Returns `undefined` when no repository was injected or the id is unknown.
   */
  findBatch(id: string): Batch | undefined {
    // eslint-disable-next-line unicorn/no-array-callback-reference -- BatchRepository.find takes an id, not a predicate
    return this.batches?.find(id)
  }
}
