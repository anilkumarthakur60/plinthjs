/**
 * @mason/queue — the Laravel `Illuminate\Queue` + `Illuminate\Bus` equivalent.
 *
 * A tiny {@link Job} contract — with optional {@link Job.uniqueId} (dedupe), a {@link Job.middleware}
 * pipeline that wraps `handle()`, and a {@link Job.failed} hook — two deterministic drivers (the
 * inline {@link SyncQueue} and the in-memory {@link ArrayQueue} with push/later/size/pop +
 * `work()`/`process()`), and a {@link Dispatcher} for single dispatch, sequential
 * {@link Dispatcher.dispatchChain | chains} that stop on failure, and {@link Batch | batches} with
 * `onSuccess`/`onFailure`/`onFinally` callbacks and live counters.
 *
 * Time is injected through a {@link Clock}: `later(delaySeconds, job)` records an absolute
 * `availableAt`, and the {@link ArrayQueue} only releases due jobs when worked — so delayed jobs stay
 * deterministic in tests. Exhausted jobs are routed to an injectable {@link FailedJobStore} (defaulting
 * to an inspectable {@link ArrayFailedJobStore}).
 */

export {
  Batch,
  type BatchCatchCallback,
  type BatchFinallyCallback,
  type BatchThenCallback,
  type ChainResult,
  Dispatcher,
} from './dispatcher'
export { type FailedJobStore, Job, type JobMiddleware, type QueuedJob } from './job'
export {
  ArrayFailedJobStore,
  ArrayQueue,
  type ArrayQueueOptions,
  type Clock,
  type FailedJob,
  type Queue,
  SyncQueue,
  type SyncQueueOptions,
  type WorkSummary,
} from './queue'

/** The Mason version this build of `queue` ships with. */
export const VERSION = '0.1.0'
