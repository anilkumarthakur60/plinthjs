/**
 * The recorded-entry vocabulary.
 *
 * Every observation Inspector makes (a request, a query, a thrown exception, …) is normalised into a
 * single {@link Entry} shape: a typed envelope carrying a free-form `content` bag plus searchable
 * `tags`. The {@link EntryType} union enumerates the kinds Plinth records, mirroring the conventional
 * Inspector's `EntryType` constants. The recorder ({@link Inspector}) produces entries; an
 * {@link EntryStore} persists and queries them.
 */

/**
 * The kind of observation an {@link Entry} captures.
 * Each value names a watcher's domain: `'request'` for HTTP requests, `'query'` for database
 * queries, `'exception'` for thrown errors, and so on.
 */
export type EntryType =
  | 'request'
  | 'query'
  | 'event'
  | 'job'
  | 'cache'
  | 'mail'
  | 'notification'
  | 'exception'
  | 'log'
  | 'schedule'
  | 'model'
  | 'redis'

/**
 * A single recorded observation.
 *
 * Entries are immutable value objects. The recorder stamps each with a unique {@link id}, the
 * {@link batchId} of the unit of work it belongs to (requests, jobs, and commands group their
 * downstream entries under one batch), the {@link type} of observation, a free-form {@link content}
 * bag describing it, the searchable {@link tags} attached to it, and the {@link createdAt} instant
 * (epoch milliseconds) it was recorded at.
 */
export interface Entry {
  /** Unique identifier for this entry - produced by the recorder's id seam. */
  readonly id: string
  /** Identifier of the batch (unit of work) this entry belongs to; shared by sibling entries. */
  readonly batchId: string
  /** The kind of observation captured. */
  readonly type: EntryType
  /** Free-form details of the observation - shape depends on the {@link type}. */
  readonly content: Record<string, unknown>
  /** Searchable tags attached to the entry, used to filter via {@link EntryStore.get}. */
  readonly tags: string[]
  /** When the entry was recorded, in epoch milliseconds (from the recorder's clock). */
  readonly createdAt: number
}

/**
 * A query narrowing which entries an {@link EntryStore} returns - the Inspector
 * `EntryQueryOptions` equivalent. Every field is optional and combined with logical AND: an entry is
 * returned only when it matches every supplied criterion. An omitted field imposes no constraint.
 */
export interface EntryFilter {
  /** Keep only entries of this {@link EntryType}. */
  type?: EntryType
  /** Keep only entries carrying this tag. */
  tag?: string
  /** Keep only entries belonging to this batch. */
  batchId?: string
  /** Return at most this many entries (the most recently recorded), after the other filters apply. */
  limit?: number
}
