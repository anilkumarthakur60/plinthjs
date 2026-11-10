/**
 * @plinthjs/pulse — the performance recorder, recorders, and metric store. The headless Laravel
 * `Laravel\Pulse` equivalent (the recorder/aggregator/store; no UI).
 *
 * Recorders and application code call a {@link Pulse} recorder to capture high-volume numeric
 * measurements — slow queries, slow requests, exceptions, cache hits/misses, user requests, queue
 * timings — each normalised into a typed {@link PulseEntry} and persisted to an injectable
 * {@link PulseStore} (the in-memory {@link ArrayPulseStore} ships here). The store rolls entries up
 * into {@link AggregateRow}s (`count`/`min`/`max`/`sum`/`avg`/`p95`, optionally bucketed by a time
 * window), and the recorder adds buffering ({@link Pulse.flush}/{@link Pulse.ingest}, with a `lazy`
 * mode), a recording toggle ({@link Pulse.enable}/{@link Pulse.disable}), a {@link Pulse.filter} gate,
 * and top-N aggregate queries. Wiring recorders to live framework signals is the application's job;
 * this package supplies the entry builders. Depends only on `@plinthjs/support`.
 */

/** The Plinth version this build of `pulse` ships with. */
export const VERSION = '0.1.0'

export type { Aggregate, AggregateOptions, AggregateRow, EntryFilter, PulseEntry } from './entry'
export { ArrayPulseStore, type PulseStore } from './store'
export {
  type AggregateQuery,
  type Clock,
  type EntryFilterCallback,
  Pulse,
  type PulseOptions,
} from './pulse'
export {
  cacheInteraction,
  DEFAULT_SLOW_THRESHOLD,
  type EntryDraft,
  exceptionEntry,
  PulseType,
  queueEntry,
  slowQuery,
  slowRequest,
  type ThresholdOptions,
  userRequest,
} from './recorders'
