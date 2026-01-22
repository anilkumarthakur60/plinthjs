/**
 * @mason/queue — the Laravel `Illuminate\Queue` + `Illuminate\Bus` equivalent.
 *
 * A tiny {@link Job} contract, two deterministic drivers — the inline {@link SyncQueue} and the
 * in-memory {@link ArrayQueue} (push/later/size/pop + `work()`/`process()`) — and a {@link Dispatcher}
 * for single dispatch, sequential {@link Dispatcher.dispatchChain | chains} that stop on failure, and
 * {@link Batch | batches} with `onSuccess`/`onFailure`/`onFinally` callbacks and live counters. Nothing here ever
 * sleeps or reads the wall clock: `later(delaySeconds, job)` only records the requested delay, so the
 * whole package is deterministic in tests.
 */

export {
  Batch,
  type BatchCatchCallback,
  type BatchFinallyCallback,
  type BatchThenCallback,
  type ChainResult,
  Dispatcher,
} from './dispatcher'
export { Job, type QueuedJob } from './job'
export {
  ArrayQueue,
  type ArrayQueueOptions,
  type FailedJob,
  type Queue,
  SyncQueue,
  type SyncQueueOptions,
  type WorkSummary,
} from './queue'

/** The Mason version this build of `queue` ships with. */
export const VERSION = '0.1.0'
