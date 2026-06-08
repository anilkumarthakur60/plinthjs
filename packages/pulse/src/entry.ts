/**
 * The recorded-metric vocabulary — the Laravel Pulse `Entry` / aggregate equivalent.
 *
 * Where Telescope records rich, individually-inspected events, Pulse records a high volume of small,
 * numeric **measurements** that are interesting only in aggregate: how many requests hit a route, the
 * 95th-percentile duration of a query, the slowest job on a queue. Each measurement is normalised
 * into a single {@link PulseEntry} — a typed `(type, key, value)` triple stamped with the instant it
 * was taken — and the store rolls many of them up into {@link AggregateRow}s.
 *
 * The recorder ({@link Pulse}) produces entries; a {@link PulseStore} persists them and computes the
 * aggregates.
 */

/**
 * A single recorded measurement — the Laravel Pulse `Entry` equivalent.
 *
 * Entries are immutable value objects. Each carries the {@link type} of metric (`'slow_query'`,
 * `'slow_request'`, `'cache_hit'`, …), a {@link key} that names the thing measured (a SQL string, a
 * route, a queue name) and that aggregates group by, an optional numeric {@link value} (a duration, a
 * count contribution — omitted for pure occurrence metrics), the {@link timestamp} (epoch
 * milliseconds) it was taken at, and optional searchable {@link tags}.
 */
export interface PulseEntry {
  /** The kind of metric captured — the dimension aggregates and filters select on. */
  readonly type: string
  /** The measured subject (SQL, route, queue, user id, …) that aggregates group by. */
  readonly key: string
  /** The measured magnitude (duration ms, contribution, …); omitted for pure occurrence metrics. */
  readonly value?: number
  /** When the measurement was taken, in epoch milliseconds (from the recorder's clock). */
  readonly timestamp: number
  /** Searchable tags attached to the entry, used to narrow {@link PulseStore.entries}. */
  readonly tags?: string[]
}

/**
 * A query narrowing which entries a {@link PulseStore} returns — the Laravel Pulse entry-query
 * equivalent. Every field is optional and combined with logical AND: an entry is returned only when
 * it matches every supplied criterion. An omitted field imposes no constraint.
 */
export interface EntryFilter {
  /** Keep only entries of this {@link PulseEntry.type}. */
  type?: string
  /** Keep only entries with this {@link PulseEntry.key}. */
  key?: string
  /** Keep only entries carrying this tag. */
  tag?: string
  /** Keep only entries recorded at or after this instant (epoch milliseconds). */
  since?: number
  /** Keep only entries recorded strictly before this instant (epoch milliseconds). */
  before?: number
  /** Return at most this many entries (the most recently recorded), after the other filters apply. */
  limit?: number
}

/**
 * The supported aggregation functions — the Laravel Pulse aggregate types. `count` ignores
 * {@link PulseEntry.value} (it tallies occurrences); the rest operate on the numeric values of the
 * grouped entries (entries without a value are skipped by the value-based functions). `p95` is the
 * 95th-percentile value (the smallest value at least 95% of the group is at or below).
 */
export type Aggregate = 'count' | 'min' | 'max' | 'sum' | 'avg' | 'p95'

/**
 * A single aggregated group — the Laravel Pulse `aggregate` row equivalent. Produced by
 * {@link PulseStore.aggregate}: the {@link key} the group is for, the computed {@link value}, how many
 * entries {@link count} fell into the group, and — when the query bucketed by a `period` — the
 * {@link bucket} (the window's start instant in epoch milliseconds) the group belongs to.
 */
export interface AggregateRow {
  /** The {@link PulseEntry.key} this group aggregates. */
  readonly key: string
  /** The aggregated value, computed by the requested {@link Aggregate} function. */
  readonly value: number
  /** How many entries fell into the group. */
  readonly count: number
  /** The window-start instant (epoch ms) when bucketed by a period; omitted for un-bucketed rows. */
  readonly bucket?: number
}

/**
 * Options for {@link PulseStore.aggregate} — which {@link Aggregate} function to apply and, when set,
 * the {@link period} (in **seconds**) to bucket entries into fixed time windows before aggregating.
 */
export interface AggregateOptions {
  /** The aggregation function to apply to each group. */
  aggregate: Aggregate
  /**
   * Bucket width, in **seconds**. When set, entries are grouped by `(key, window)` where each window
   * is `period` seconds wide and aligned to the epoch; omit for a single window per key.
   */
  period?: number
  /** Restrict aggregation to entries recorded at or after this instant (epoch milliseconds). */
  since?: number
  /** Restrict aggregation to entries recorded strictly before this instant (epoch milliseconds). */
  before?: number
}
