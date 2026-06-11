/**
 * Database notification read/unread management — the Laravel `DatabaseNotification` model +
 * `DatabaseNotificationCollection` equivalent, layered over the injected store seam.
 *
 * The base {@link DatabaseNotificationStore} seam only knows how to `insert`; this module extends
 * it minimally with read tracking: a stored row ({@link DatabaseNotificationRow}) gains an `id`
 * and a `readAt` timestamp, and a {@link ReadableNotificationStore} can list a recipient's rows
 * and patch one row's `readAt`. {@link InMemoryNotificationStore} is the dependency-free reference
 * implementation (and test double) — a `DatabaseChannel` writes straight into it.
 *
 * {@link DatabaseNotificationCollection} is the recipient-scoped query/mutation surface: list
 * latest-first, filter {@link DatabaseNotificationCollection.unread}/`read()`, and
 * `markAsRead()`/`markAsUnread()` one or all — the `$user->notifications`,
 * `$user->unreadNotifications->markAsRead()` flows. Timestamps come from an injected clock
 * (`Date.now` by default), so read receipts are deterministic in tests.
 */

import type { DatabaseNotificationRecord, DatabaseNotificationStore } from './channels'

/**
 * A stored notification row with read tracking — the `notifications` table row equivalent
 * (`id`, `type`, `data`, `read_at`). Extends the base {@link DatabaseNotificationRecord} the
 * `DatabaseChannel` inserts.
 */
export interface DatabaseNotificationRow extends DatabaseNotificationRecord {
  /** The row's unique id, assigned by the store at insert time. */
  readonly id: string
  /** Epoch milliseconds when the notification was read, or `null` while unread. */
  readonly readAt: number | null
}

/**
 * The read-tracking store seam {@link DatabaseNotificationCollection} drives — the base
 * {@link DatabaseNotificationStore} plus listing and `readAt` patching. Any backend (a SQL table,
 * a document store, the in-memory reference) satisfies it structurally.
 */
export interface ReadableNotificationStore extends DatabaseNotificationStore {
  /**
   * Every stored row for the given recipient, **in insertion order** (oldest first).
   *
   * @param notifiableKey The recipient's key (`notifiable.getKey()`).
   */
  forNotifiable(notifiableKey: string | number): Promise<readonly DatabaseNotificationRow[]>

  /**
   * Set one row's `readAt` timestamp (epoch ms to mark read, `null` to mark unread).
   *
   * @param id     The row id to patch.
   * @param readAt The new `readAt` value.
   */
  setReadAt(id: string, readAt: number | null): Promise<void>
}

/** Options for {@link InMemoryNotificationStore} — injects the id sequence for determinism. */
export interface InMemoryNotificationStoreOptions {
  /** A function returning the next id sequence number. Defaults to a private counter from `1`. */
  sequence?: () => number
}

/** The mutable row shape the in-memory store keeps internally. */
interface MutableRow {
  id: string
  notifiableKey: string | number
  type: string
  data: Record<string, unknown>
  readAt: number | null
}

/**
 * `InMemoryNotificationStore` — the dependency-free {@link ReadableNotificationStore} reference
 * implementation, the in-memory `notifications` table. Plug it into a `DatabaseChannel` as the
 * insert seam and into a {@link DatabaseNotificationCollection} for the read/unread flows; ids are
 * `notification-1`, `notification-2`, … from an injectable sequence so tests stay deterministic.
 */
export class InMemoryNotificationStore implements ReadableNotificationStore {
  private readonly rows: MutableRow[] = []
  private readonly nextSeq: () => number

  /**
   * @param options Injects the id sequence; defaults to a private counter starting at `1`.
   */
  constructor(options: InMemoryNotificationStoreOptions = {}) {
    this.nextSeq = options.sequence ?? defaultSequence()
  }

  /**
   * Persist one notification row — the seam a `DatabaseChannel` writes through. Assigns the next
   * id and stamps the row unread (`readAt: null`).
   *
   * @param record The base row to insert (recipient key, type, payload).
   */
  async insert(record: DatabaseNotificationRecord): Promise<void> {
    this.rows.push({
      id: `notification-${this.nextSeq()}`,
      notifiableKey: record.notifiableKey,
      type: record.type,
      data: { ...record.data },
      readAt: null,
    })
  }

  /** {@inheritDoc ReadableNotificationStore.forNotifiable} */
  async forNotifiable(notifiableKey: string | number): Promise<readonly DatabaseNotificationRow[]> {
    return this.rows
      .filter((row) => row.notifiableKey === notifiableKey)
      .map((row) => snapshot(row))
  }

  /** {@inheritDoc ReadableNotificationStore.setReadAt} Throws when no row carries `id`. */
  async setReadAt(id: string, readAt: number | null): Promise<void> {
    const row = this.rows.find((candidate) => candidate.id === id)
    if (row === undefined) {
      throw new Error(`No database notification found with id [${id}].`)
    }
    row.readAt = readAt
  }

  /** Every stored row across all recipients, in insertion order. Inspect this in tests. */
  all(): readonly DatabaseNotificationRow[] {
    return this.rows.map((row) => snapshot(row))
  }
}

/** Options for {@link DatabaseNotificationCollection} — injects the read-receipt clock. */
export interface DatabaseNotificationCollectionOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number
}

/**
 * `DatabaseNotificationCollection` — a recipient-scoped view over a
 * {@link ReadableNotificationStore}, the Laravel `$user->notifications` /
 * `DatabaseNotificationCollection::markAsRead()` equivalent. Lists latest-first, filters by read
 * state, and flips read receipts (stamped with the injected clock) one row or all at a time.
 */
export class DatabaseNotificationCollection {
  private readonly now: () => number

  /**
   * @param store         The read-tracking store rows live in.
   * @param notifiableKey The recipient (`notifiable.getKey()`) this collection is scoped to.
   * @param options       Injects the clock used to stamp read receipts; defaults to `Date.now`.
   */
  constructor(
    private readonly store: ReadableNotificationStore,
    private readonly notifiableKey: string | number,
    options: DatabaseNotificationCollectionOptions = {},
  ) {
    this.now = options.now ?? Date.now
  }

  /** The recipient's notifications, latest-first — the `$user->notifications` ordering. */
  async all(): Promise<DatabaseNotificationRow[]> {
    const rows = await this.store.forNotifiable(this.notifiableKey)
    // eslint-disable-next-line unicorn/no-array-reverse -- Array#toReversed needs ES2023; the build targets es2022
    return [...rows].reverse()
  }

  /** The recipient's unread notifications (`readAt === null`), latest-first — `unreadNotifications`. */
  async unread(): Promise<DatabaseNotificationRow[]> {
    const rows = await this.all()
    return rows.filter((row) => row.readAt === null)
  }

  /** The recipient's read notifications (`readAt !== null`), latest-first — `readNotifications`. */
  async read(): Promise<DatabaseNotificationRow[]> {
    const rows = await this.all()
    return rows.filter((row) => row.readAt !== null)
  }

  /**
   * Mark notifications read, stamping `readAt` with the injected clock — the
   * `DatabaseNotification::markAsRead()` / `markAsRead()`-on-the-collection equivalent. With an
   * `id`, marks that one row (a no-op when it is already read, preserving the original receipt);
   * with no `id`, marks every unread row. Throws when `id` names no row of this recipient.
   *
   * @param id The row to mark, or omit to mark all unread rows.
   */
  async markAsRead(id?: string): Promise<void> {
    const timestamp = this.now()
    for (const row of await this.targets(id)) {
      if (row.readAt === null) await this.store.setReadAt(row.id, timestamp)
    }
  }

  /**
   * Mark notifications unread (`readAt` back to `null`) — the
   * `DatabaseNotification::markAsUnread()` equivalent. With an `id`, marks that one row; with no
   * `id`, marks every read row. Throws when `id` names no row of this recipient.
   *
   * @param id The row to mark, or omit to mark all read rows.
   */
  async markAsUnread(id?: string): Promise<void> {
    for (const row of await this.targets(id)) {
      if (row.readAt !== null) await this.store.setReadAt(row.id, null)
    }
  }

  /** Resolve a mark target: the single row `id` names (throwing when absent), or every row. */
  private async targets(id?: string): Promise<DatabaseNotificationRow[]> {
    const rows = await this.all()
    if (id === undefined) return rows
    const row = rows.find((candidate) => candidate.id === id)
    if (row === undefined) {
      throw new Error(
        `No database notification with id [${id}] belongs to notifiable [${String(this.notifiableKey)}].`,
      )
    }
    return [row]
  }
}

/** Build the default monotonic sequence used when none is injected. */
function defaultSequence(): () => number {
  let n = 0
  return () => {
    n += 1
    return n
  }
}

/** Copy a mutable row into the immutable public shape, detaching the data bag. */
function snapshot(row: MutableRow): DatabaseNotificationRow {
  return {
    id: row.id,
    notifiableKey: row.notifiableKey,
    type: row.type,
    data: { ...row.data },
    readAt: row.readAt,
  }
}
