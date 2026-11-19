/**
 * @plinthjs/monitor - the performance recorder, recorders, and metric store.
 *
 * Recorders and application code call a {@link Monitor} recorder to capture high-volume numeric
 * measurements - slow queries, slow requests, exceptions, cache hits/misses, user requests, queue
 * timings - each normalised into a typed {@link MonitorEntry} and persisted to an injectable
 * {@link MonitorStore} (the in-memory {@link ArrayMonitorStore} ships here). The store rolls entries up
 * into {@link AggregateRow}s (`count`/`min`/`max`/`sum`/`avg`/`p95`, optionally bucketed by a time
 * window), and the recorder adds buffering ({@link Monitor.flush}/{@link Monitor.ingest}, with a `lazy`
 * mode), a recording toggle ({@link Monitor.enable}/{@link Monitor.disable}), a {@link Monitor.filter} gate,
 * and top-N aggregate queries. Wiring recorders to live framework signals is the application's job;
 * this package supplies the entry builders. Depends only on `@plinthjs/support`.
 */

/** The Plinth version this build of `monitor` ships with. */
export const VERSION = '0.1.0'

export type { Aggregate, AggregateOptions, AggregateRow, EntryFilter, MonitorEntry } from './entry'
export { ArrayMonitorStore, type MonitorStore } from './store'
export {
  type AggregateQuery,
  type Clock,
  type EntryFilterCallback,
  Monitor,
  type MonitorOptions,
} from './monitor'
export {
  cacheInteraction,
  DEFAULT_SLOW_THRESHOLD,
  type EntryDraft,
  exceptionEntry,
  MonitorType,
  queueEntry,
  slowQuery,
  slowRequest,
  type ThresholdOptions,
  userRequest,
} from './recorders'
