/**
 * @plinthjs/queue.
 *
 * A tiny {@link Job} contract - with optional {@link Job.uniqueId} (dedupe), a {@link Job.middleware}
 * pipeline that wraps `handle()`, and a {@link Job.failed} hook - two deterministic drivers (the
 * inline {@link SyncQueue} and the in-memory {@link ArrayQueue} with push/later/size/pop +
 * `work()`/`process()`), and a {@link Dispatcher} for single dispatch, sequential
 * {@link Dispatcher.dispatchChain | chains} that stop on failure, and {@link Batch | batches} with
 * `onSuccess`/`onFailure`/`onFinally` callbacks and live counters.
 *
 * Time is injected through a {@link Clock}: `later(delaySeconds, job)` records an absolute
 * `availableAt`, and the {@link ArrayQueue} only releases due jobs when worked - so delayed jobs stay
 * deterministic in tests. A job may also request a {@link Job.delay}, a {@link Job.backoff} (the
 * {@link ArrayQueue} re-queues a failed job with the backoff delay rather than retrying inline), a
 * {@link Job.maxExceptions} cap, and a {@link Job.uniqueId}/{@link Job.uniqueFor} dedupe lock.
 * Exhausted jobs are routed to an injectable {@link FailedJobStore} (defaulting to an inspectable
 * {@link ArrayFailedJobStore}). A {@link QueueManager} resolves named `sync`/`array` connections.
 *
 * {@link DurableQueue} keeps jobs outside the process, in a {@link DatabaseQueueStore} or a
 * {@link RedisQueueStore}, so they survive restarts and any number of workers can share them. Jobs
 * are stored as JSON and rebuilt through a {@link JobRegistry}.
 *
 * Cross-cutting job behaviour ships as named middleware factories - {@link withoutOverlapping},
 * {@link rateLimited}, {@link throttlesExceptions}, {@link skip} and {@link skipIfBatchCancelled} -
 * over structural seams ({@link LockProvider}, {@link RateLimiterLike}) so no cache/rate-limiter
 * import is needed. Batches carry `cancel()`/`cancelled()`/`progress()`/`add()`/`allowFailures()`
 * and persist through a {@link BatchRepository} ({@link ArrayBatchRepository} in memory). Jobs may
 * declare {@link Job.afterCommit} - honoured when the {@link Dispatcher} is given a
 * {@link TransactionsAware} seam - and drivers announce {@link JobQueued}/{@link JobProcessing}/
 * {@link JobProcessed}/{@link JobReleased}/{@link JobFailed} through an optional
 * {@link EventsDispatcher}.
 */

export { queueCommands, type QueueCommandsOptions, type WorkerDefaults } from './commands'
export {
  ArrayBatchRepository,
  Batch,
  type BatchCatchCallback,
  type BatchFinallyCallback,
  type BatchRepository,
  type BatchThenCallback,
} from './batch'
export { Dispatcher, type DispatcherOptions, type TransactionsAware } from './dispatcher'
export {
  type EventsDispatcher,
  JobFailed,
  JobProcessed,
  JobProcessing,
  JobQueued,
  JobReleased,
} from './events'
export {
  type FailedJobStore,
  type ChainLink,
  type ChainResult,
  Job,
  type JobBatch,
  type JobMiddleware,
  type QueuedJob,
  runThroughMiddleware,
} from './job'
export {
  DurableQueue,
  type DurableQueueOptions,
  type JobOutcome,
  type ListenOptions,
  type UniqueLocks,
  type JobProgress,
  type QueuedJobInfo,
  type WorkOptions,
} from './durable-queue'
export {
  DatabaseFailedJobs,
  type FailedJobRecord,
  type FailedJobRecorder,
  type FailedJobRow,
} from './failed-jobs'
export { DatabaseJobHistory, type JobHistoryRecorder, type JobRun } from './job-history'
export { type JobClass, type JobPayload, JobRegistry } from './serializer'
export {
  DatabaseQueueStore,
  type DatabaseQueueStoreOptions,
  type QueueDatabase,
  type QueueDatabaseBinding,
  type QueueRedisClient,
  type QueueStore,
  RedisQueueStore,
  type RedisQueueStoreOptions,
  type ReservedJob,
  type StoredJob,
} from './stores'
export { type QueueFactory, QueueManager, type QueueManagerOptions } from './manager'
export {
  type LockProvider,
  type RateLimitedMiddleware,
  type RateLimitedOptions,
  type RateLimiterLike,
  rateLimited,
  skip,
  skipIfBatchCancelled,
  type ThrottlesExceptionsMiddleware,
  type ThrottlesExceptionsOptions,
  throttlesExceptions,
  type WithoutOverlappingMiddleware,
  type WithoutOverlappingOptions,
  withoutOverlapping,
} from './middleware'
export {
  ArrayFailedJobStore,
  ArrayQueue,
  type ArrayQueueOptions,
  type Clock,
  type FailedJob,
  type PushQueue,
  type Queue,
  SyncQueue,
  type SyncQueueOptions,
  type WorkSummary,
} from './queue'

/** The Plinth version this build of `queue` ships with. */
export const VERSION = '0.1.0'
