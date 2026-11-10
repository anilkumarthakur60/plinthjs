/**
 * `Telescope` — the Plinth debug recorder, the headless Laravel `Laravel\Telescope\Telescope`
 * equivalent. It is the front door watchers and application code call to record observations: each
 * call builds an {@link Entry} (stamping a unique id, the current batch id, and the clock's instant)
 * and hands it to the injected {@link EntryStore}.
 *
 * Three behaviours mirror Laravel Telescope:
 *
 * - **Recording toggle** — {@link Telescope.stopRecording} suspends capture (so framework internals
 *   that run "around" Telescope are not themselves recorded) and {@link Telescope.startRecording}
 *   resumes it; {@link Telescope.record} is a no-op while paused.
 * - **Batches** — every entry belongs to a batch (a unit of work). {@link Telescope.withBatch} runs
 *   a callback with a given batch id active so all entries recorded inside it share that id, exactly
 *   as a request or job groups its downstream entries in Laravel Telescope.
 * - **Taggers and filters** — {@link Telescope.tag} registers a global tagger whose tags are merged
 *   onto every entry, and {@link Telescope.filter} registers a gate that can reject an entry before
 *   it is stored. Both mirror `Telescope::tag()` / `Telescope::filter()`.
 *
 * Everything observable is injected — the store, an epoch-millisecond {@link Clock}, and an id seam —
 * so a test can drive the recorder with a fixed clock and deterministic ids and assert exact output.
 */

import { ArrayEntryStore } from './store'
import {
  cacheEntry,
  eventEntry,
  exceptionEntry,
  jobEntry,
  logEntry,
  mailEntry,
  queryEntry,
  requestEntry,
} from './watchers'

import type { Entry, EntryFilter, EntryType } from './entry'
import type { EntryStore } from './store'
import type { EntryDraft, JobInput, MailInput, RequestInput } from './watchers'

/** Epoch-millisecond clock — the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/** Produces a unique entry id — the seam the recorder stamps each {@link Entry} with. */
export type IdGenerator = () => string

/** A global tagger — given a draft entry, returns extra tags to merge onto it. The `tag()` callback. */
export type Tagger = (entry: TaggableEntry) => string[]

/** A recording gate — returns `false` to prevent an entry from being stored. The `filter()` callback. */
export type EntryFilterCallback = (entry: TaggableEntry) => boolean

/**
 * The view of an entry handed to {@link Tagger} / {@link EntryFilterCallback} callbacks — a fully
 * stamped {@link Entry} (id, batch, type, content, tags so far, timestamp). Taggers may inspect any
 * field to decide what tags to add; filters inspect it to decide whether to keep the entry. It is an
 * alias of {@link Entry} named for the callback role.
 */
export type TaggableEntry = Entry

/** Options for constructing a {@link Telescope} — every seam is injectable and defaulted. */
export interface TelescopeOptions {
  /** Where recorded entries are persisted. Defaults to a fresh {@link ArrayEntryStore}. */
  store?: EntryStore
  /** Epoch-millisecond clock. Defaults to `Date.now`. */
  now?: Clock
  /** Unique entry-id generator. Defaults to a process-local monotonic counter (`'entry-1'`, …). */
  ids?: IdGenerator
  /** Batch-id generator used by {@link Telescope.withBatch} when no id is supplied. Defaults to ids. */
  batchIds?: IdGenerator
}

/** Build the default id generator: a monotonic counter yielding `entry-1`, `entry-2`, … */
function counterIds(prefix: string): IdGenerator {
  let n = 0
  return () => {
    n += 1
    return `${prefix}-${n}`
  }
}

/** The batch id used for entries recorded outside any {@link Telescope.withBatch} scope. */
const DEFAULT_BATCH_ID = 'default'

/**
 * The Plinth debug recorder — the headless Laravel `Telescope` facade equivalent. Construct one per
 * application (sharing it via the container) with the store and seams it should use, then have
 * watchers and application code call {@link record} (or the typed `record*` helpers) to capture
 * observations.
 */
export class Telescope {
  private readonly store: EntryStore
  private readonly now: Clock
  private readonly ids: IdGenerator
  private readonly batchIds: IdGenerator

  /** Whether capture is currently active; toggled by start/stopRecording. */
  private isRecording = true

  /** The batch id active for the current scope, or `null` to use {@link DEFAULT_BATCH_ID}. */
  private currentBatchId: string | null = null

  /** Global taggers whose tags are merged onto every recorded entry, in registration order. */
  private readonly taggers: Tagger[] = []

  /** Global filters; an entry is stored only when every filter returns `true`. */
  private readonly filters: EntryFilterCallback[] = []

  /**
   * @param options Injects the {@link EntryStore}, the {@link Clock}, and the id seams. All default:
   *                an in-memory {@link ArrayEntryStore}, `Date.now`, and monotonic counter ids — so
   *                `new Telescope()` is a usable in-process recorder, while tests pass fakes.
   */
  constructor(options: TelescopeOptions = {}) {
    this.store = options.store ?? new ArrayEntryStore()
    this.now = options.now ?? Date.now
    this.ids = options.ids ?? counterIds('entry')
    this.batchIds = options.batchIds ?? options.ids ?? counterIds('batch')
  }

  // --- recording toggle ---------------------------------------------------------------------------

  /** Resume capturing entries — the Laravel `Telescope::startRecording()` equivalent. Returns `this`. */
  startRecording(): this {
    this.isRecording = true
    return this
  }

  /**
   * Suspend capturing entries — the Laravel `Telescope::stopRecording()` equivalent. While stopped,
   * {@link record} is a no-op. Returns `this`.
   */
  stopRecording(): this {
    this.isRecording = false
    return this
  }

  /** Whether capture is currently active. The Laravel `Telescope::isRecording()` equivalent. */
  recording(): boolean {
    return this.isRecording
  }

  /**
   * Run `callback` with recording suspended, restoring the previous state afterwards (even if it
   * throws) — the Laravel `Telescope::withoutRecording()` equivalent. Use it around framework
   * internals that should not record themselves. Returns whatever `callback` returns.
   */
  withoutRecording<T>(callback: () => T): T {
    const previous = this.isRecording
    this.isRecording = false
    try {
      return callback()
    } finally {
      this.isRecording = previous
    }
  }

  // --- batches ------------------------------------------------------------------------------------

  /**
   * Run `callback` with `batchId` active so every entry recorded inside it shares that batch id — the
   * Laravel Telescope per-request/per-job batching equivalent. The previous batch is restored
   * afterwards (even if `callback` throws), and nested calls are honoured. Returns the callback's
   * result.
   */
  withBatch<T>(batchId: string, callback: () => T): T {
    const previous = this.currentBatchId
    this.currentBatchId = batchId
    try {
      return callback()
    } finally {
      this.currentBatchId = previous
    }
  }

  /**
   * The batch id entries are currently recorded under — the active {@link withBatch} id, or
   * {@link DEFAULT_BATCH_ID} (`'default'`) when none is active. The Laravel Telescope
   * `$currentBatchId` equivalent.
   */
  currentBatch(): string {
    return this.currentBatchId ?? DEFAULT_BATCH_ID
  }

  /**
   * Start a fresh batch with a generated id, make it the current batch, and return the id — a
   * convenience over {@link withBatch} for callers that manage scope manually (e.g. a long-running
   * worker beginning a new job). The id comes from the injected batch-id seam.
   */
  newBatch(): string {
    const id = this.batchIds()
    this.currentBatchId = id
    return id
  }

  // --- taggers & filters --------------------------------------------------------------------------

  /**
   * Register a global `tagger` whose returned tags are merged (de-duplicated) onto every entry — the
   * Laravel `Telescope::tag(callback)` equivalent. Multiple taggers stack in registration order.
   * Returns `this`.
   */
  tag(tagger: Tagger): this {
    this.taggers.push(tagger)
    return this
  }

  /**
   * Register a global `filter` gate — an entry is stored only when this (and every other registered)
   * filter returns `true`. The Laravel `Telescope::filter(callback)` equivalent. Returns `this`.
   */
  filter(filter: EntryFilterCallback): this {
    this.filters.push(filter)
    return this
  }

  // --- recording ----------------------------------------------------------------------------------

  /**
   * Record an observation: build an {@link Entry} of `type` carrying `content` (stamping a fresh id,
   * the current batch id, and the clock's instant), merge the supplied `tags` with every global
   * tagger's tags, and — unless a registered filter rejects it — store it. A no-op when recording is
   * stopped. Returns the stored {@link Entry}, or `undefined` when nothing was recorded (paused or
   * filtered out). The Laravel `Telescope::recordEntry` equivalent.
   */
  record(type: EntryType, content: Record<string, unknown>, tags?: string[]): Entry | undefined {
    if (!this.isRecording) return undefined

    const entry: Entry = {
      id: this.ids(),
      batchId: this.currentBatch(),
      type,
      content,
      tags: tags === undefined ? [] : [...tags],
      createdAt: this.now(),
    }

    const tagged: Entry = { ...entry, tags: this.mergeTags(entry) }

    for (const filter of this.filters) {
      if (!filter(tagged)) return undefined
    }

    this.store.store([tagged])
    return tagged
  }

  /** Record a {@link RequestInput} via {@link requestEntry}. The `RequestWatcher` record path. */
  recordRequest(request: RequestInput, tags?: string[]): Entry | undefined {
    return this.recordDraft(requestEntry(request), tags)
  }

  /** Record a database query via {@link queryEntry}. The `QueryWatcher` record path. */
  recordQuery(
    sql: string,
    bindings: unknown[],
    timeMs: number,
    tags?: string[],
  ): Entry | undefined {
    return this.recordDraft(queryEntry(sql, bindings, timeMs), tags)
  }

  /** Record a thrown error via {@link exceptionEntry}. The `ExceptionWatcher` record path. */
  recordException(error: Error, tags?: string[]): Entry | undefined {
    return this.recordDraft(exceptionEntry(error), tags)
  }

  /** Record a dispatched event via {@link eventEntry}. The `EventWatcher` record path. */
  recordEvent(name: string, payload?: unknown, tags?: string[]): Entry | undefined {
    return this.recordDraft(eventEntry(name, payload), tags)
  }

  /** Record a queued job via {@link jobEntry}. The `JobWatcher` record path. */
  recordJob(job: JobInput, tags?: string[]): Entry | undefined {
    return this.recordDraft(jobEntry(job), tags)
  }

  /** Record a cache operation via {@link cacheEntry}. The `CacheWatcher` record path. */
  recordCache(action: string, key: string, value?: unknown, tags?: string[]): Entry | undefined {
    return this.recordDraft(cacheEntry(action, key, value), tags)
  }

  /** Record a sent message via {@link mailEntry}. The `MailWatcher` record path. */
  recordMail(mail: MailInput, tags?: string[]): Entry | undefined {
    return this.recordDraft(mailEntry(mail), tags)
  }

  /** Record a log record via {@link logEntry}. The `LogWatcher` record path. */
  recordLog(
    level: string,
    message: string,
    context?: Record<string, unknown>,
    tags?: string[],
  ): Entry | undefined {
    return this.recordDraft(logEntry(level, message, context), tags)
  }

  // --- reads --------------------------------------------------------------------------------------

  /**
   * Return recorded entries from the store, most recent first, optionally narrowed by `filter` —
   * delegates to {@link EntryStore.get}. The Laravel Telescope entry-listing equivalent.
   */
  entries(filter?: EntryFilter): Entry[] {
    return this.store.get(filter)
  }

  /** Find a recorded entry by id — delegates to {@link EntryStore.find}. */
  find(id: string): Entry | undefined {
    // `EntryStore.find(id)` is a by-id lookup, not `Array#find`; the unicorn rule matches the method
    // name and misreads the string `id` as a callback. Suppressed for this non-array delegate call.
    // eslint-disable-next-line unicorn/no-array-callback-reference -- store.find(id) is an id lookup, not Array#find
    return this.store.find(id)
  }

  /**
   * Remove every entry recorded strictly before `before` (epoch ms), returning how many were
   * removed — delegates to {@link EntryStore.prune}. The Laravel `telescope:prune` equivalent.
   */
  prune(before: number): number {
    return this.store.prune(before)
  }

  /** Remove every recorded entry — delegates to {@link EntryStore.clear}. The `telescope:clear`. */
  clear(): void {
    this.store.clear()
  }

  // --- internals ----------------------------------------------------------------------------------

  /** Record a builder-produced {@link EntryDraft}, merging the draft's tags with caller `tags`. */
  private recordDraft(draft: EntryDraft, tags?: string[]): Entry | undefined {
    const merged = tags === undefined ? draft.tags : [...draft.tags, ...tags]
    return this.record(draft.type, draft.content, merged)
  }

  /** Merge an entry's own tags with every global tagger's tags, preserving order and de-duplicating. */
  private mergeTags(entry: Entry): string[] {
    const tags = [...entry.tags]
    for (const tagger of this.taggers) {
      tags.push(...tagger(entry))
    }
    return [...new Set(tags)]
  }
}
