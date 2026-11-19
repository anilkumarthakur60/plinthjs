/**
 * `@plinthjs/queue-supervisor`, headless: a queue supervisor + metrics built on
 * `@plinthjs/queue`, with no dashboard UI.
 *
 * Two pieces, both fully deterministic and testable without spawning OS processes:
 *
 * - A {@link Supervisor} (coordinated by a {@link MasterSupervisor}) that manages a pool of logical
 *   worker "slots" draining one or more queues through an injected {@link WorkLoop} - Plinth models a
 *   "process" as a logical concurrency slot over the `@plinthjs/queue` worker loop, so scaling
 *   ({@link Supervisor.scale}), load-aware {@link SupervisorOptions.balance | balancing} (via a
 *   {@link PendingSize} probe), and the `running`/`paused`/`terminated` lifecycle all run without real
 *   processes. {@link workLoopFor}/{@link pendingSizeFor} wrap a real `@plinthjs/queue` queue for production.
 *
 * - A {@link MetricsRecorder} (the {@link Metrics} reader) that ingests per-job outcomes through an
 *   injected clock and reports throughput, average runtime, average wait time, and processed/failed
 *   counts per queue, plus a time-series {@link Snapshot}.
 */

export { MasterSupervisor } from './master'
export {
  type JobOutcome,
  type JobStatus,
  type Metrics,
  type MetricsOptions,
  MetricsRecorder,
  type QueueMetrics,
  type Snapshot,
} from './metrics'
export {
  type BalanceStrategy,
  type PendingSize,
  pendingSizeFor,
  Supervisor,
  type SupervisorOptions,
  type SupervisorState,
  type WorkableQueue,
  type WorkableQueueResolver,
  type WorkLoop,
  workLoopFor,
} from './supervisor'

/** The Plinth version this build of `queue-supervisor` ships with. */
export const VERSION = '0.1.0'
