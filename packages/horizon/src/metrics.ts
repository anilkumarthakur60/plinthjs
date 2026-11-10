/**
 * Queue metrics — the Laravel Horizon `MetricsRepository` + `WaitTimeCalculator` equivalent,
 * headless. A {@link MetricsRecorder} ingests per-job outcomes via {@link MetricsRecorder.recordJob}
 * (queue, runtime, wait, status) and a {@link Metrics} reader computes the figures Horizon's
 * dashboard surfaces: throughput (jobs per minute), average runtime, average wait time, and
 * processed/failed counts — both overall and {@link Metrics.forQueue | per queue} — plus a rolling
 * {@link Metrics.snapshot | time-series snapshot}.
 *
 * Time is injected through the same {@link Clock} seam the `@plinthjs/queue` drivers use (epoch
 * milliseconds), so throughput windows and snapshot buckets are deterministic in tests: a fixed
 * clock makes "jobs in the last minute" exact rather than wall-clock-dependent.
 */

import type { Clock } from '@plinthjs/queue'

/** Terminal outcome of a single job run — the `processed`/`failed` distinction Horizon tracks. */
export type JobStatus = 'processed' | 'failed'

/** One job outcome handed to {@link MetricsRecorder.recordJob} — a single row in the metrics log. */
export interface JobOutcome {
  /** The queue the job was drained from — figures are grouped by this. */
  queue: string
  /** Wall-clock milliseconds the job's `handle()` took — averaged into runtime. */
  runtimeMs: number
  /** Whether the job completed or exhausted its attempts. */
  status: JobStatus
  /**
   * Milliseconds the job waited between being enqueued and being picked up — the Horizon
   * `WaitTimeCalculator` figure. Omit when unknown (it then does not contribute to the wait average).
   */
  waitMs?: number
}

/** Aggregate figures for one queue (or, in {@link Metrics.snapshot}, the whole supervisor). */
export interface QueueMetrics {
  /** The queue these figures describe — `'*'` for the cross-queue totals in a {@link Snapshot}. */
  queue: string
  /** Jobs that completed successfully. */
  processed: number
  /** Jobs that exhausted their attempts. */
  failed: number
  /** Mean `handle()` runtime in milliseconds across recorded jobs (`0` when none). */
  averageRuntimeMs: number
  /** Mean wait time in milliseconds across jobs that reported a wait (`0` when none did). */
  averageWaitMs: number
  /** Jobs recorded per minute over the configured throughput window — Horizon's "throughput". */
  throughputPerMinute: number
}

/** A point-in-time view of every queue's figures plus cross-queue totals — one dashboard refresh. */
export interface Snapshot {
  /** Epoch-millisecond instant the snapshot was taken (from the injected clock). */
  at: number
  /** Cross-queue totals, under the synthetic queue name `'*'`. */
  overall: QueueMetrics
  /** Per-queue figures, keyed by queue name, in insertion (first-seen) order. */
  queues: Record<string, QueueMetrics>
}

/** Options for a {@link MetricsRecorder}. Injects the clock and the throughput window width. */
export interface MetricsOptions {
  /** Returns the current time in epoch milliseconds — the metrics clock. Defaults to `Date.now`. */
  now?: Clock
  /**
   * Width, in milliseconds, of the trailing window {@link Metrics.throughput} measures jobs over.
   * Throughput is normalised to a per-minute rate regardless of this width. Defaults to `60_000`
   * (one minute), matching Horizon's per-minute sampling.
   */
  throughputWindowMs?: number
}

/** One recorded job outcome stamped with the instant it was observed — a row in the metrics log. */
interface RecordedJob {
  /** Epoch-millisecond instant the outcome was recorded (drives the throughput window). */
  at: number
  /** The queue the job ran on. */
  queue: string
  /** `handle()` runtime in milliseconds. */
  runtimeMs: number
  /** Wait time in milliseconds, or `undefined` when the outcome did not report one. */
  waitMs: number | undefined
  /** Whether the job completed or failed. */
  status: JobStatus
}

/** Default throughput window — one minute, mirroring Horizon's per-minute sampling. */
const DEFAULT_WINDOW_MS = 60_000

/** Milliseconds in a minute — the denominator throughput is normalised to. */
const MS_PER_MINUTE = 60_000

/** Mean of a numeric list, or `0` for an empty list (avoids `NaN` in the figures). */
function mean(values: readonly number[]): number {
  if (values.length === 0) return 0
  let total = 0
  for (const value of values) total += value
  return total / values.length
}

/**
 * The read side of the metrics seam — the Horizon `MetricsRepository` query surface. A {@link Metrics}
 * computes throughput, runtimes, waits, and counts from the recorded outcomes a {@link MetricsRecorder}
 * holds. {@link MetricsRecorder} implements this directly, so application code can depend on the
 * narrow reader while tests record through the same object.
 */
export interface Metrics {
  /** Names of every queue that has recorded at least one outcome, first-seen order. */
  queues(): string[]
  /** Total jobs recorded across all queues (processed + failed). */
  total(): number
  /** Jobs recorded per minute over the throughput window — for a single queue, or all when omitted. */
  throughput(queue?: string): number
  /** Mean `handle()` runtime in ms — for a single queue, or across all queues when omitted. */
  averageRuntime(queue?: string): number
  /** Mean wait time in ms across outcomes that reported one — one queue, or all when omitted. */
  averageWait(queue?: string): number
  /** Successful job count — for a single queue, or across all queues when omitted. */
  processed(queue?: string): number
  /** Failed job count — for a single queue, or across all queues when omitted. */
  failed(queue?: string): number
  /** The full {@link QueueMetrics} for one queue (zeroed when the queue is unknown). */
  forQueue(queue: string): QueueMetrics
  /** A point-in-time {@link Snapshot} of every queue plus cross-queue totals. */
  snapshot(): Snapshot
}

/**
 * `MetricsRecorder` — records per-job outcomes and answers the {@link Metrics} queries over them, the
 * Horizon `MetricsRepository` equivalent (headless). Feed it outcomes with
 * {@link MetricsRecorder.recordJob} (typically from a worker's run summary or a job-completed event);
 * read throughput / runtime / wait / counts back through the {@link Metrics} methods or a
 * {@link MetricsRecorder.snapshot}.
 *
 * Throughput is a *windowed* figure: only outcomes recorded within {@link MetricsOptions.throughputWindowMs}
 * of the injected clock's current value count, then the tally is normalised to a per-minute rate.
 * Everything else (runtime, wait, counts) aggregates over all recorded outcomes for the lifetime of
 * the recorder.
 */
export class MetricsRecorder implements Metrics {
  private readonly now: Clock
  private readonly windowMs: number
  private readonly records: RecordedJob[] = []
  /** Queue names in first-seen order, so {@link MetricsRecorder.queues} is stable for snapshots. */
  private readonly order: string[] = []
  private readonly seen = new Set<string>()

  /**
   * @param options Injects the clock (defaults to `Date.now`) and the throughput window width
   *                (defaults to one minute). Tests pass a controllable clock for exact windows.
   */
  constructor(options: MetricsOptions = {}) {
    this.now = options.now ?? Date.now
    this.windowMs = options.throughputWindowMs ?? DEFAULT_WINDOW_MS
  }

  /**
   * Record one job outcome, stamping it with the current clock instant — the `MetricsRepository`
   * ingest path. The `waitMs` field is optional; outcomes without it simply do not contribute to the
   * wait average. Returns `this` so a batch of outcomes can be recorded fluently.
   */
  recordJob(outcome: JobOutcome): this {
    if (!this.seen.has(outcome.queue)) {
      this.seen.add(outcome.queue)
      this.order.push(outcome.queue)
    }
    this.records.push({
      at: this.now(),
      queue: outcome.queue,
      runtimeMs: outcome.runtimeMs,
      waitMs: outcome.waitMs,
      status: outcome.status,
    })
    return this
  }

  /** {@inheritDoc Metrics.queues} */
  queues(): string[] {
    return [...this.order]
  }

  /** {@inheritDoc Metrics.total} */
  total(): number {
    return this.records.length
  }

  /** {@inheritDoc Metrics.throughput} */
  throughput(queue?: string): number {
    const since = this.now() - this.windowMs
    let count = 0
    for (const record of this.records) {
      if (record.at <= since) continue
      if (queue !== undefined && record.queue !== queue) continue
      count += 1
    }
    return (count / this.windowMs) * MS_PER_MINUTE
  }

  /** {@inheritDoc Metrics.averageRuntime} */
  averageRuntime(queue?: string): number {
    return mean(this.collect(queue, (record) => record.runtimeMs))
  }

  /** {@inheritDoc Metrics.averageWait} */
  averageWait(queue?: string): number {
    const waits: number[] = []
    for (const record of this.records) {
      if (queue !== undefined && record.queue !== queue) continue
      if (record.waitMs !== undefined) waits.push(record.waitMs)
    }
    return mean(waits)
  }

  /** {@inheritDoc Metrics.processed} */
  processed(queue?: string): number {
    return this.countByStatus('processed', queue)
  }

  /** {@inheritDoc Metrics.failed} */
  failed(queue?: string): number {
    return this.countByStatus('failed', queue)
  }

  /** {@inheritDoc Metrics.forQueue} */
  forQueue(queue: string): QueueMetrics {
    return {
      queue,
      processed: this.processed(queue),
      failed: this.failed(queue),
      averageRuntimeMs: this.averageRuntime(queue),
      averageWaitMs: this.averageWait(queue),
      throughputPerMinute: this.throughput(queue),
    }
  }

  /** {@inheritDoc Metrics.snapshot} */
  snapshot(): Snapshot {
    const queues: Record<string, QueueMetrics> = {}
    for (const queue of this.order) {
      queues[queue] = this.forQueue(queue)
    }
    return {
      at: this.now(),
      overall: {
        queue: '*',
        processed: this.processed(),
        failed: this.failed(),
        averageRuntimeMs: this.averageRuntime(),
        averageWaitMs: this.averageWait(),
        throughputPerMinute: this.throughput(),
      },
      queues,
    }
  }

  /** Pull a numeric field off every record (optionally for one queue) into a list for averaging. */
  private collect(queue: string | undefined, pick: (record: RecordedJob) => number): number[] {
    const values: number[] = []
    for (const record of this.records) {
      if (queue !== undefined && record.queue !== queue) continue
      values.push(pick(record))
    }
    return values
  }

  /** Count records matching a status (optionally scoped to one queue). */
  private countByStatus(status: JobStatus, queue: string | undefined): number {
    let count = 0
    for (const record of this.records) {
      if (record.status !== status) continue
      if (queue !== undefined && record.queue !== queue) continue
      count += 1
    }
    return count
  }
}
