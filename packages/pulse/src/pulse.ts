/**
 * `Pulse` — the Plinth performance recorder, the headless Laravel `Laravel\Pulse\Pulse` equivalent. It
 * is the front door recorders and application code call to capture measurements: each call builds a
 * {@link PulseEntry} (stamping the clock's instant) and either buffers it or writes it to the injected
 * {@link PulseStore}, then rolls entries up into {@link AggregateRow}s on demand.
 *
 * Four behaviours mirror Laravel Pulse:
 *
 * - **Buffering** — measurements are cheap and high-volume, so {@link Pulse.record} appends to an
 *   in-memory buffer and {@link Pulse.flush} (aka {@link Pulse.ingest}) writes the whole buffer to the
 *   store in one call. In the default eager mode `record` flushes through immediately; in
 *   {@link PulseOptions.lazy} mode it only buffers, leaving the host to `flush` once per request/tick
 *   (the Laravel Pulse `lazy()`/`ingest()` flow).
 * - **Recording toggle** — {@link Pulse.disable} suspends capture and {@link Pulse.enable} resumes it;
 *   {@link Pulse.record} is a no-op while disabled (the Laravel `Pulse::stopRecording()` equivalent).
 * - **Filter gate** — {@link Pulse.filter} registers a gate that can reject an entry before it is
 *   buffered, mirroring `Pulse::filter()`.
 * - **Aggregation** — {@link Pulse.aggregate} delegates to the store and adds top-N selection
 *   (`orderBy` + `limit`), the Laravel Pulse card-query equivalent.
 *
 * Everything observable is injected — the store and an epoch-millisecond {@link Clock} — so a test can
 * drive the recorder with a fixed clock and assert exact output.
 */

import { ArrayPulseStore } from './store'

import type { Aggregate, AggregateRow, EntryFilter, PulseEntry } from './entry'
import type { EntryDraft } from './recorders'
import type { PulseStore } from './store'

/** Epoch-millisecond clock — the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/** A recording gate — returns `false` to prevent an entry from being recorded. The `filter()` callback. */
export type EntryFilterCallback = (entry: PulseEntry) => boolean

/** Options for {@link Pulse.aggregate} — the function to apply plus top-N (`orderBy`/`limit`) selection. */
export interface AggregateQuery {
  /** The aggregation function to apply to each group. Defaults to `count`. */
  aggregate?: Aggregate
  /** Bucket width, in seconds, to group entries into fixed time windows before aggregating. */
  period?: number
  /** Sort the rows by their aggregated `value`, `desc` (default) for the top offenders or `asc`. */
  orderBy?: 'asc' | 'desc'
  /** Keep only the first this-many rows after ordering — the top-N. */
  limit?: number
  /** Restrict aggregation to entries recorded at or after this instant (epoch milliseconds). */
  since?: number
  /** Restrict aggregation to entries recorded strictly before this instant (epoch milliseconds). */
  before?: number
}

/** Options for constructing a {@link Pulse} — every seam is injectable and defaulted. */
export interface PulseOptions {
  /** Where recorded entries are persisted. Defaults to a fresh {@link ArrayPulseStore}. */
  store?: PulseStore
  /** Epoch-millisecond clock. Defaults to `Date.now`. */
  now?: Clock
  /**
   * When `true`, {@link Pulse.record} only buffers; the host must call {@link Pulse.flush} (or
   * {@link Pulse.ingest}) to persist. When `false` (default), each `record` flushes through
   * immediately. The Laravel Pulse `lazy()` equivalent.
   */
  lazy?: boolean
}

/**
 * The Plinth performance recorder — the headless Laravel `Pulse` facade equivalent. Construct one per
 * application (sharing it via the container) with the store and seams it should use, then have
 * recorders and application code call {@link record} (or the typed entry builders + {@link ingestDraft})
 * to capture measurements, and {@link aggregate} / {@link values} to read them back.
 */
export class Pulse {
  private readonly store: PulseStore
  private readonly now: Clock
  private readonly lazyMode: boolean

  /** Whether capture is currently active; toggled by enable/disable. */
  private isRecording = true

  /** Entries recorded but not yet written to the store (the flush buffer). */
  private buffer: PulseEntry[] = []

  /** Global filters; an entry is recorded only when every filter returns `true`. */
  private readonly filters: EntryFilterCallback[] = []

  /**
   * @param options Injects the {@link PulseStore}, the {@link Clock}, and the buffering mode. All
   *                default: an in-memory {@link ArrayPulseStore}, `Date.now`, and eager (non-lazy)
   *                flushing — so `new Pulse()` is a usable in-process recorder, while tests pass fakes.
   */
  constructor(options: PulseOptions = {}) {
    this.store = options.store ?? new ArrayPulseStore()
    this.now = options.now ?? Date.now
    this.lazyMode = options.lazy ?? false
  }

  // --- recording toggle ---------------------------------------------------------------------------

  /** Resume capturing measurements — the Laravel `Pulse::startRecording()` equivalent. Returns `this`. */
  enable(): this {
    this.isRecording = true
    return this
  }

  /**
   * Suspend capturing measurements — the Laravel `Pulse::stopRecording()` equivalent. While disabled,
   * {@link record} is a no-op. Returns `this`.
   */
  disable(): this {
    this.isRecording = false
    return this
  }

  /** Whether capture is currently active. The Laravel `Pulse::shouldRecord()` equivalent. */
  recording(): boolean {
    return this.isRecording
  }

  // --- filters ------------------------------------------------------------------------------------

  /**
   * Register a global `filter` gate — an entry is recorded only when this (and every other registered)
   * filter returns `true`. The Laravel `Pulse::filter(callback)` equivalent. Returns `this`.
   */
  filter(filter: EntryFilterCallback): this {
    this.filters.push(filter)
    return this
  }

  // --- recording ----------------------------------------------------------------------------------

  /**
   * Record a measurement: build a {@link PulseEntry} of `type`/`key` (stamping the clock's instant),
   * carrying the optional `value` and `tags`, and — unless a registered filter rejects it — buffer it.
   * In eager mode the buffer is flushed to the store immediately; in {@link PulseOptions.lazy} mode it
   * is left for {@link flush}. A no-op when recording is disabled. Returns the built {@link PulseEntry},
   * or `undefined` when nothing was recorded (disabled or filtered out). The Laravel `Pulse::record`.
   */
  record(type: string, key: string, value?: number, tags?: string[]): PulseEntry | undefined {
    if (!this.isRecording) return undefined

    const entry: PulseEntry = {
      type,
      key,
      timestamp: this.now(),
      ...(value === undefined ? {} : { value }),
      ...(tags === undefined ? {} : { tags: [...tags] }),
    }

    for (const filter of this.filters) {
      if (!filter(entry)) return undefined
    }

    this.buffer.push(entry)
    if (!this.lazyMode) this.flush()
    return entry
  }

  /**
   * Record a builder-produced {@link EntryDraft} (from {@link slowQuery}, {@link queueEntry}, …). A
   * convenience over {@link record} that unpacks the draft. Returns the built entry, or `undefined`
   * when nothing was recorded. The typed recorder record path.
   */
  ingestDraft(draft: EntryDraft): PulseEntry | undefined {
    return this.record(draft.type, draft.key, draft.value, draft.tags)
  }

  // --- buffering ----------------------------------------------------------------------------------

  /**
   * Write every buffered entry to the store in a single {@link PulseStore.record} call and clear the
   * buffer, returning how many entries were flushed. The Laravel Pulse `ingest`/flush equivalent. A
   * no-op (returns `0`) when the buffer is empty. In eager mode {@link record} calls this for you; in
   * {@link PulseOptions.lazy} mode the host calls it once per request/tick.
   */
  flush(): number {
    if (this.buffer.length === 0) return 0
    const pending = this.buffer
    this.buffer = []
    this.store.record(pending)
    return pending.length
  }

  /** Flush the buffer to the store — an alias of {@link flush}, named for the Laravel `Pulse::ingest()`. */
  ingest(): number {
    return this.flush()
  }

  /** How many entries are currently buffered and not yet flushed to the store. */
  pending(): number {
    return this.buffer.length
  }

  // --- reads --------------------------------------------------------------------------------------

  /**
   * Roll recorded entries of `type` up into {@link AggregateRow}s — delegates to
   * {@link PulseStore.aggregate} (grouping by key, optionally bucketing by `query.period`) and then
   * applies top-N selection: orders rows by their aggregated `value` (`query.orderBy`, default `desc`)
   * and keeps the first `query.limit`. The Laravel Pulse card-aggregate query equivalent. Pending
   * buffered entries are flushed first so the aggregate sees them.
   */
  aggregate(type: string, query?: AggregateQuery): AggregateRow[] {
    this.flush()
    const aggregate = query?.aggregate ?? 'count'
    const rows = this.store.aggregate(type, {
      aggregate,
      ...(query?.period === undefined ? {} : { period: query.period }),
      ...(query?.since === undefined ? {} : { since: query.since }),
      ...(query?.before === undefined ? {} : { before: query.before }),
    })

    const direction = query?.orderBy ?? 'desc'
    // Copy before sorting so any future store that returns its own array is left untouched; `toSorted`
    // is ES2023, unavailable under the repo's ES2022 lib, so sort a spread copy instead.
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted is ES2023, lib is ES2022
    const ordered = [...rows].sort((a, b) =>
      direction === 'asc' ? a.value - b.value : b.value - a.value,
    )
    return query?.limit === undefined ? ordered : ordered.slice(0, query.limit)
  }

  /**
   * Return the recorded `value`s of every entry of `type`, most recent first — the raw measurements
   * behind the aggregates, for callers that want to compute their own statistics. Entries without a
   * value are skipped. Pending buffered entries are flushed first.
   */
  values(type: string): number[] {
    this.flush()
    const result: number[] = []
    for (const entry of this.store.entries({ type })) {
      if (entry.value !== undefined) result.push(entry.value)
    }
    return result
  }

  /**
   * Return recorded entries from the store, most recent first, optionally narrowed by `filter` —
   * delegates to {@link PulseStore.entries}. Pending buffered entries are flushed first so they show.
   */
  entries(filter?: EntryFilter): PulseEntry[] {
    this.flush()
    return this.store.entries(filter)
  }

  /**
   * Remove every entry recorded strictly before `before` (epoch ms), returning how many were
   * removed — delegates to {@link PulseStore.prune}. The Laravel Pulse trim equivalent.
   */
  prune(before: number): number {
    return this.store.prune(before)
  }

  /** Discard buffered entries and remove every stored entry — the Laravel `pulse:clear` equivalent. */
  clear(): void {
    this.buffer = []
    this.store.clear()
  }
}
