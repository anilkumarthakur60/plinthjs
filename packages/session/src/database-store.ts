/**
 * The database-backed session handler — the Laravel `Illuminate\Session\DatabaseSessionHandler`
 * equivalent, persisting each session as one row of the canonical Laravel `sessions` table
 * (`id`, `user_id`, `ip_address`, `user_agent`, `payload`, `last_activity`). Like the file store it
 * serializes the attribute bag to JSON, then base64-encodes it into `payload` exactly as Laravel
 * does, with `last_activity` carrying the epoch-second instant of the last write for expiry checks
 * and {@link DatabaseSessionStore.gc}. The store talks to a minimal structural
 * {@link SessionDatabase} seam instead of importing `@plinthjs/database`, so any connection exposing
 * `select`/`statement` slots in unchanged.
 */

import type { Clock, SessionStore } from './store'

/** A value bindable into the session SQL — the portable subset of `@plinthjs/database`'s `Binding`. */
export type SessionDatabaseBinding = string | number | null

/**
 * The structural database seam a {@link DatabaseSessionStore} persists through — the
 * `Illuminate\Database\ConnectionInterface` sliver the Laravel handler actually uses. A
 * `@plinthjs/database` `Connection` matches this shape as-is (its `select`/`statement` methods take
 * `(sql, bindings)` and return rows / a statement result), so wiring it up needs no adapter:
 *
 * ```ts
 * import { Connection } from '@plinthjs/database'
 * const connection = new Connection(new SqliteDriver('app.db'))
 * const store = new DatabaseSessionStore(connection, { lifetimeSeconds: 7200 })
 * const manager = new SessionManager(store)
 * ```
 */
export interface SessionDatabase {
  /** Run a read query, resolving the matching rows (possibly empty). */
  select(
    sql: string,
    bindings?: readonly SessionDatabaseBinding[],
  ): Promise<Record<string, unknown>[]>
  /** Run a write statement (insert/update/delete). The result is ignored by the store. */
  statement(sql: string, bindings?: readonly SessionDatabaseBinding[]): Promise<unknown>
}

/**
 * Per-request context recorded onto the session row — the `user_id` / `ip_address` / `user_agent`
 * columns Laravel's handler fills from the container. Absent fields are written as SQL `NULL`.
 */
export interface SessionRowContext {
  /** The authenticated user's id, recorded into `user_id`. */
  userId?: string | number
  /** The request's IP address, recorded into `ip_address`. */
  ipAddress?: string
  /** The request's User-Agent header, recorded into `user_agent`. */
  userAgent?: string
}

/** Options for a {@link DatabaseSessionStore} — table name, lifetime, clock, and row context. */
export interface DatabaseSessionStoreOptions {
  /** The sessions table name (identifier characters only). Defaults to `'sessions'`. */
  table?: string
  /**
   * Seconds a session stays valid after its last write — the `minutes * 60` Laravel hands its
   * database handler. Reads of older rows resolve to `null`. Defaults to 7200 (120 minutes).
   */
  lifetimeSeconds?: number
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
  /** Supplies the user/request context recorded on each write. Defaults to all-`NULL` columns. */
  context?: () => SessionRowContext
}

/** Laravel's default session lifetime (120 minutes) in seconds. */
const DEFAULT_LIFETIME_SECONDS = 7200

/**
 * `DatabaseSessionStore` — the `Illuminate\Session\DatabaseSessionHandler` equivalent. Each write
 * upserts one row keyed by the session id: the bag is JSON-serialized then base64-encoded into
 * `payload` (Laravel's exact storage shape) and `last_activity` is set to the injected clock's
 * epoch-second reading, refreshing the row's lifetime. Reads decode the payload back into the bag
 * and resolve `null` for a missing, expired (`last_activity` older than the lifetime), or corrupt
 * row — the shared "absent -> null" contract. {@link DatabaseSessionStore.gc} deletes every row
 * whose `last_activity` is at or beyond the supplied lifetime, mirroring Laravel's `gc`.
 */
export class DatabaseSessionStore implements SessionStore {
  private readonly table: string
  private readonly lifetimeSeconds: number
  private readonly now: Clock
  private readonly context: () => SessionRowContext

  /**
   * @param database The database seam (e.g. a `@plinthjs/database` `Connection`) holding the table.
   * @param options  Table name, lifetime, injected clock, and the per-write row context supplier.
   */
  constructor(
    private readonly database: SessionDatabase,
    options: DatabaseSessionStoreOptions = {},
  ) {
    this.table = validateTable(options.table ?? 'sessions')
    this.lifetimeSeconds = options.lifetimeSeconds ?? DEFAULT_LIFETIME_SECONDS
    this.now = options.now ?? Date.now
    this.context = options.context ?? ((): SessionRowContext => ({}))
  }

  /** {@inheritDoc SessionStore.read} */
  async read(id: string): Promise<Record<string, unknown> | null> {
    const row = await this.findRow(id)
    if (row === undefined) return null
    const lastActivity = row['last_activity']
    if (typeof lastActivity !== 'number' || this.expired(lastActivity)) return null
    const payload = row['payload']
    if (typeof payload !== 'string') return null
    let parsed: unknown
    try {
      parsed = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
    } catch {
      // Corrupt payload — treat as a missing session rather than throwing.
      return null
    }
    if (!isBag(parsed)) return null
    return { ...parsed }
  }

  /** {@inheritDoc SessionStore.write} */
  async write(id: string, data: Record<string, unknown>): Promise<void> {
    const context = this.context()
    const bindings: SessionDatabaseBinding[] = [
      context.userId ?? null,
      context.ipAddress ?? null,
      context.userAgent ?? null,
      Buffer.from(JSON.stringify(data), 'utf8').toString('base64'),
      this.currentEpochSeconds(),
    ]
    const exists = (await this.findRow(id)) !== undefined
    if (exists) {
      await this.performUpdate(id, bindings)
      return
    }
    try {
      await this.database.statement(
        `insert into ${this.table} (id, user_id, ip_address, user_agent, payload, last_activity) values (?, ?, ?, ?, ?, ?)`,
        [id, ...bindings],
      )
    } catch {
      // Lost an insert race (duplicate id) — fall back to an update, like Laravel's handler.
      await this.performUpdate(id, bindings)
    }
  }

  /** {@inheritDoc SessionStore.destroy} */
  async destroy(id: string): Promise<void> {
    await this.database.statement(`delete from ${this.table} where id = ?`, [id])
  }

  /** {@inheritDoc SessionStore.gc} */
  async gc(maxLifetimeSeconds: number): Promise<void> {
    const cutoff = this.currentEpochSeconds() - maxLifetimeSeconds
    await this.database.statement(`delete from ${this.table} where last_activity <= ?`, [cutoff])
  }

  /** Fetch the raw row for `id`, or `undefined` when none exists. */
  private async findRow(id: string): Promise<Record<string, unknown> | undefined> {
    const rows = await this.database.select(
      `select id, payload, last_activity from ${this.table} where id = ? limit 1`,
      [id],
    )
    return rows[0]
  }

  /** Update the non-id columns of an existing row. `bindings` excludes the id. */
  private async performUpdate(id: string, bindings: SessionDatabaseBinding[]): Promise<void> {
    await this.database.statement(
      `update ${this.table} set user_id = ?, ip_address = ?, user_agent = ?, payload = ?, last_activity = ? where id = ?`,
      [...bindings, id],
    )
  }

  /** Whether a row's `last_activity` (epoch seconds) has outlived the configured lifetime. */
  private expired(lastActivitySeconds: number): boolean {
    return lastActivitySeconds < this.currentEpochSeconds() - this.lifetimeSeconds
  }

  /** The injected clock's reading as whole epoch seconds — the `last_activity` column unit. */
  private currentEpochSeconds(): number {
    return Math.floor(this.now() / 1000)
  }
}

/** Ensure the configured table name is a bare SQL identifier before it is interpolated. */
function validateTable(table: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
    throw new Error(`Invalid session table name: ${JSON.stringify(table)}`)
  }
  return table
}

/** Narrow parsed JSON to a plain attribute bag (a non-array object record). */
function isBag(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
