/**
 * `Inspector` - the Plinth debug recorder, the headless, conventional
 * equivalent. It is the front door watchers and application code call to record observations: each
 * call builds an {@link Entry} (stamping a unique id, the current batch id, and the clock's instant)
 * and hands it to the injected {@link EntryStore}.
 *
 * Three behaviours mirror Inspector:
 *
 * - **Recording toggle** - {@link Inspector.stopRecording} suspends capture (so framework internals
 *   that run "around" Inspector are not themselves recorded) and {@link Inspector.startRecording}
 *   resumes it; {@link Inspector.record} is a no-op while paused.
 * - **Batches** - every entry belongs to a batch (a unit of work). {@link Inspector.withBatch} runs
 *   a callback with a given batch id active so all entries recorded inside it share that id, exactly
 *   as a request or job groups its downstream entries in Inspector.
 * - **Taggers and filters** - {@link Inspector.tag} registers a global tagger whose tags are merged
 *   onto every entry, and {@link Inspector.filter} registers a gate that can reject an entry before
 *   it is stored. Both mirror `Inspector::tag()` / `Inspector::filter()`.
 *
 * Everything observable is injected - the store, an epoch-millisecond {@link Clock}, and an id seam -
 * so a test can drive the recorder with a fixed clock and deterministic ids and assert exact output.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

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

/** Epoch-millisecond clock - the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/** Produces a unique entry id - the seam the recorder stamps each {@link Entry} with. */
export type IdGenerator = () => string

/** A global tagger - given a draft entry, returns extra tags to merge onto it. The `tag()` callback. */
export type Tagger = (entry: TaggableEntry) => string[]

/** A recording gate - returns `false` to prevent an entry from being stored. The `filter()` callback. */
export type EntryFilterCallback = (entry: TaggableEntry) => boolean

/**
 * The view of an entry handed to {@link Tagger} / {@link EntryFilterCallback} callbacks - a fully
 * stamped {@link Entry} (id, batch, type, content, tags so far, timestamp). Taggers may inspect any
 * field to decide what tags to add; filters inspect it to decide whether to keep the entry. It is an
 * alias of {@link Entry} named for the callback role.
 */
export type TaggableEntry = Entry

/** Options for constructing a {@link Inspector} - every seam is injectable and defaulted. */
export interface InspectorOptions {
  /** Where recorded entries are persisted. Defaults to a fresh {@link ArrayEntryStore}. */
  store?: EntryStore
  /** Epoch-millisecond clock. Defaults to `Date.now`. */
  now?: Clock
  /**
   * Unique entry-id generator. Defaults to random UUIDs, so ids stay unique across processes
   * (cluster workers, several app instances writing to one store). Inject a counter for tests.
   */
  ids?: IdGenerator
  /**
   * Batch-id generator used by {@link Inspector.newBatch}. Defaults to random UUIDs and never shares
   * state with `ids`, so supplying only `ids` does not make batch ids come from the entry sequence.
   */
  batchIds?: IdGenerator
  /** Default threshold in ms at or above which {@link Inspector.recordQuery} tags a query `slow`. Default `100`. */
  slowQueryMs?: number
}

/** Stored by {@link Inspector.endBatch} to clear the async batch (`enterWith` needs an explicit value). */
const NO_BATCH: string | undefined = undefined as string | undefined

/** The batch id used for entries recorded outside any {@link Inspector.withBatch} scope. */
const DEFAULT_BATCH_ID = 'default'

/**
 * The Plinth debug recorder. Construct one per
 * application (sharing it via the container) with the store and seams it should use, then have
 * watchers and application code call {@link record} (or the typed `record*` helpers) to capture
 * observations.
 */
export class Inspector {
  private readonly store: EntryStore
  private readonly now: Clock
  private readonly ids: IdGenerator
  private readonly batchIds: IdGenerator
  private readonly slowQueryMs: number
  /** Carries the active batch id through async work (awaits, timers, promise chains). */
  private readonly batchStorage = new AsyncLocalStorage<string | undefined>()

  /** Whether capture is currently active; toggled by start/stopRecording. */
  private isRecording = true

  /** Global taggers whose tags are merged onto every recorded entry, in registration order. */
  private readonly taggers: Tagger[] = []

  /** Global filters; an entry is stored only when every filter returns `true`. */
  private readonly filters: EntryFilterCallback[] = []

  /**
   * @param options Injects the {@link EntryStore}, the {@link Clock}, and the id seams. All default:
   *                an in-memory {@link ArrayEntryStore}, `Date.now`, and monotonic counter ids - so
   *                `new Inspector()` is a usable in-process recorder, while tests pass fakes.
   */
  constructor(options: InspectorOptions = {}) {
    this.store = options.store ?? new ArrayEntryStore()
    this.now = options.now ?? Date.now
    this.ids = options.ids ?? randomUUID
    this.batchIds = options.batchIds ?? randomUUID
    this.slowQueryMs = options.slowQueryMs ?? 100
  }

  // --- recording toggle ---------------------------------------------------------------------------

  /** Resume capturing entries. Returns `this`. */
  startRecording(): this {
    this.isRecording = true
    return this
  }

  /**
   * Suspend capturing entries. While stopped,
   * {@link record} is a no-op. Returns `this`.
   */
  stopRecording(): this {
    this.isRecording = false
    return this
  }

  /** Whether capture is currently active. */
  recording(): boolean {
    return this.isRecording
  }

  /**
   * Run `callback` with recording suspended, restoring the previous state afterwards (even if it
   * throws). Use it around framework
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
   * Run `callback` with `batchId` active so every entry recorded inside it shares that batch id - the
   * Inspector per-request/per-job batching equivalent. The batch id is held in
   * `AsyncLocalStorage`, so it follows async work: entries recorded after an `await` inside an async
   * `callback` still land in this batch, and concurrent `withBatch` calls never see each other's id.
   * Nested calls are honoured and the previous batch is restored afterwards. Returns the callback's
   * result.
   */
  withBatch<T>(batchId: string, callback: () => T): T {
    return this.batchStorage.run(batchId, callback)
  }

  /**
   * The batch id entries are currently recorded under - the active {@link withBatch} id, or
   * {@link DEFAULT_BATCH_ID} (`'default'`) when none is active.
   */
  currentBatch(): string {
    return this.batchStorage.getStore() ?? DEFAULT_BATCH_ID
  }

  /**
   * Start a fresh batch with a generated id, make it the current batch for the current async
   * context (it follows awaits made from here on), and return the id - for callers that manage scope
   * manually, e.g. a long-running worker beginning a new job. It stays current until
   * {@link endBatch} or the next `newBatch()`; prefer {@link withBatch} when a scope has a clear end.
   */
  newBatch(): string {
    const id = this.batchIds()
    this.batchStorage.enterWith(id)
    return id
  }

  /** Leave the batch started by {@link newBatch}, so later entries use the default batch again. */
  endBatch(): void {
    this.batchStorage.enterWith(NO_BATCH)
  }

  // --- taggers & filters --------------------------------------------------------------------------

  /**
   * Register a global `tagger` whose returned tags are merged (de-duplicated) onto every entry - the
   * `Inspector::tag(callback)` equivalent. Multiple taggers stack in registration order.
   * Returns `this`.
   */
  tag(tagger: Tagger): this {
    this.taggers.push(tagger)
    return this
  }

  /**
   * Register a global `filter` gate - an entry is stored only when this (and every other registered)
   * filter returns `true`. Returns `this`.
   */
  filter(filter: EntryFilterCallback): this {
    this.filters.push(filter)
    return this
  }

  // --- recording ----------------------------------------------------------------------------------

  /**
   * Record an observation: build an {@link Entry} of `type` carrying `content` (stamping a fresh id,
   * the current batch id, and the clock's instant), merge the supplied `tags` with every global
   * tagger's tags, and - unless a registered filter rejects it - store it. A no-op when recording is
   * stopped. Returns the stored {@link Entry}, or `undefined` when nothing was recorded (paused or
   * filtered out).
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

  /**
   * Record a database query via {@link queryEntry}. The `QueryWatcher` record path. `slowMs` sets
   * the slow threshold for this call; it defaults to the `slowQueryMs` constructor option (100).
   */
  recordQuery(
    sql: string,
    bindings: unknown[],
    timeMs: number,
    tags?: string[],
    slowMs: number = this.slowQueryMs,
  ): Entry | undefined {
    return this.recordDraft(queryEntry(sql, bindings, timeMs, slowMs), tags)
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
   * Return recorded entries from the store, most recent first, optionally narrowed by `filter` -
   * delegates to {@link EntryStore.get}.
   */
  entries(filter?: EntryFilter): Entry[] {
    return this.store.get(filter)
  }

  /** Find a recorded entry by id - delegates to {@link EntryStore.find}. */
  find(id: string): Entry | undefined {
    // `EntryStore.find(id)` is a by-id lookup, not `Array#find`; the unicorn rule matches the method
    // name and misreads the string `id` as a callback. Suppressed for this non-array delegate call.
    // eslint-disable-next-line unicorn/no-array-callback-reference -- store.find(id) is an id lookup, not Array#find
    return this.store.find(id)
  }

  /**
   * Remove every entry recorded strictly before `before` (epoch ms), returning how many were
   * removed - delegates to {@link EntryStore.prune}.
   */
  prune(before: number): number {
    return this.store.prune(before)
  }

  /** Remove every recorded entry - delegates to {@link EntryStore.clear}. The `inspector:clear`. */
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
