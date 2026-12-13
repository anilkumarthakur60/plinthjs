/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T types the value at the call site, as in the Store contract */
/**
 * `DatabaseStore` - a cache store on a SQL table, over a small structural database interface that
 * `@plinthjs/database`'s `Connection` satisfies (so this package does not depend on it). It uses
 * portable SQL (`?` placeholders, no vendor syntax) and gets its atomicity from the primary key and
 * compare-and-set updates, so it behaves the same on SQLite, MySQL and PostgreSQL.
 *
 * The table (default `cache`) needs three columns: `cache_key` (string, primary key), `value` (text)
 * and `expires_at` (big integer, nullable; epoch milliseconds, `null` = never expires).
 */

import { createHash } from 'node:crypto'

import type { Clock, Store, StoreOptions } from './store'

/** A value bound to a `?` placeholder. */
export type CacheDatabaseBinding = string | number | null

/** The slice of a database connection the store needs. */
export interface CacheDatabase {
  select(
    sql: string,
    bindings?: readonly CacheDatabaseBinding[],
  ): Promise<Record<string, unknown>[]>
  statement(sql: string, bindings?: readonly CacheDatabaseBinding[]): Promise<{ changes?: number }>
}

/** Options for a {@link DatabaseStore}. */
export interface DatabaseStoreOptions extends StoreOptions {
  /** The table. Defaults to `cache`. Letters, digits and underscores only. */
  table?: string
  /** Prepended to every key; `flush` removes only keys under it. Defaults to none. */
  prefix?: string
}

/** The longest key stored verbatim; longer ones are replaced by their hash so they fit a 255 column. */
const MAX_KEY_LENGTH = 180
const MAX_INCREMENT_ATTEMPTS = 25

export class DatabaseStore implements Store {
  private readonly table: string
  private readonly prefix: string
  private readonly now: Clock

  constructor(
    private readonly database: CacheDatabase,
    options: DatabaseStoreOptions = {},
  ) {
    const table = options.table ?? 'cache'
    if (!/^[A-Za-z_]\w*$/.test(table)) throw new Error(`Invalid cache table name [${table}].`)
    this.table = table
    this.prefix = options.prefix ?? ''
    this.now = options.now ?? Date.now
  }

  private key(key: string): string {
    const full = `${this.prefix}${key}`
    return full.length > MAX_KEY_LENGTH
      ? `h:${createHash('sha256').update(full).digest('hex')}`
      : full
  }

  private expiry(ttlSeconds?: number): number | null {
    return ttlSeconds === undefined ? null : this.now() + Math.ceil(ttlSeconds * 1000)
  }

  private isLive(expiresAt: unknown): boolean {
    return expiresAt === null || expiresAt === undefined || Number(expiresAt) > this.now()
  }

  /** The live row for `key`, or `null` (an expired row is deleted on the way). */
  private async row(key: string): Promise<{ value: string; expiresAt: number | null } | null> {
    const rows = await this.database.select(
      `select value, expires_at from ${this.table} where cache_key = ?`,
      [key],
    )
    const row = rows[0]
    if (row === undefined) return null
    if (!this.isLive(row['expires_at'])) {
      await this.database.statement(
        `delete from ${this.table} where cache_key = ? and expires_at is not null and expires_at <= ?`,
        [key, this.now()],
      )
      return null
    }
    const value = row['value']
    return {
      value: typeof value === 'string' ? value : String(value),
      expiresAt:
        row['expires_at'] === null || row['expires_at'] === undefined
          ? null
          : Number(row['expires_at']),
    }
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const row = await this.row(this.key(key))
    if (row === null) return null
    try {
      return JSON.parse(row.value) as T
    } catch {
      return null
    }
  }

  /** {@inheritDoc Store.put} */
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    const k = this.key(key)
    const json = JSON.stringify(value ?? null)
    const expiresAt = this.expiry(ttlSeconds)
    const exists = await this.rowExists(k)
    if (exists) {
      await this.update(k, json, expiresAt)
      return true
    }
    try {
      await this.database.statement(
        `insert into ${this.table} (cache_key, value, expires_at) values (?, ?, ?)`,
        [k, json, expiresAt],
      )
    } catch (error) {
      // Lost an insert race (duplicate key): the row exists now, so overwrite it. Anything else is real.
      if (!(await this.rowExists(k))) throw error
      await this.update(k, json, expiresAt)
    }
    return true
  }

  private async rowExists(key: string): Promise<boolean> {
    const rows = await this.database.select(
      `select 1 as present from ${this.table} where cache_key = ?`,
      [key],
    )
    return rows.length > 0
  }

  private async update(key: string, json: string, expiresAt: number | null): Promise<void> {
    await this.database.statement(
      `update ${this.table} set value = ?, expires_at = ? where cache_key = ?`,
      [json, expiresAt, key],
    )
  }

  /** {@inheritDoc Store.add} - the primary key arbitrates between competing writers. */
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    const k = this.key(key)
    await this.database.statement(
      `delete from ${this.table} where cache_key = ? and expires_at is not null and expires_at <= ?`,
      [k, this.now()],
    )
    try {
      await this.database.statement(
        `insert into ${this.table} (cache_key, value, expires_at) values (?, ?, ?)`,
        [k, JSON.stringify(value ?? null), this.expiry(ttlSeconds)],
      )
      return true
    } catch (error) {
      if ((await this.row(k)) !== null) return false // someone else holds a live value
      throw error
    }
  }

  /** {@inheritDoc Store.forever} */
  async forever<T>(key: string, value: T): Promise<boolean> {
    return this.put(key, value)
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    const result = await this.database.statement(`delete from ${this.table} where cache_key = ?`, [
      this.key(key),
    ])
    return (result.changes ?? 0) > 0
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    return (await this.row(this.key(key))) !== null
  }

  /**
   * {@inheritDoc Store.increment} - a compare-and-set loop (`update … where value = <what we read>`),
   * so concurrent increments never lose an update. A missing or non-numeric value starts from `0`,
   * and an existing expiry is kept.
   */
  async increment(key: string, by = 1): Promise<number> {
    const k = this.key(key)
    for (let attempt = 0; attempt < MAX_INCREMENT_ATTEMPTS; attempt += 1) {
      const row = await this.row(k)
      if (row === null) {
        try {
          await this.database.statement(
            `insert into ${this.table} (cache_key, value, expires_at) values (?, ?, ?)`,
            [k, JSON.stringify(by), null],
          )
          return by
        } catch {
          continue // someone created it first: read it and add on top
        }
      }
      let current = 0
      try {
        const parsed: unknown = JSON.parse(row.value)
        if (typeof parsed === 'number') current = parsed
      } catch {
        // not a number: start again from 0
      }
      const next = current + by
      if (by === 0) return current
      const result = await this.database.statement(
        `update ${this.table} set value = ? where cache_key = ? and value = ?`,
        [JSON.stringify(next), k, row.value],
      )
      if ((result.changes ?? 0) > 0) return next
    }
    throw new Error(`Could not increment cache key [${key}]: too much contention.`)
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /** {@inheritDoc Store.touch} */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    const result = await this.database.statement(
      `update ${this.table} set expires_at = ? where cache_key = ? and (expires_at is null or expires_at > ?)`,
      [this.expiry(ttlSeconds), this.key(key), this.now()],
    )
    return (result.changes ?? 0) > 0
  }

  /**
   * Remove an owned lock key only while it still holds `owner`'s token - one atomic statement, so an
   * expired holder can never free a lock someone else took since.
   */
  async releaseLock(key: string, owner: string): Promise<boolean> {
    const result = await this.database.statement(
      `delete from ${this.table} where cache_key = ? and value = ?`,
      [this.key(key), JSON.stringify(owner)],
    )
    return (result.changes ?? 0) > 0
  }

  /** {@inheritDoc Store.flush} - removes every key under this store's prefix (the whole table when there is none). */
  async flush(): Promise<boolean> {
    if (this.prefix === '') {
      await this.database.statement(`delete from ${this.table}`)
    } else {
      const escaped = this.prefix.replaceAll(/[!%_]/g, '!$&')
      await this.database.statement(`delete from ${this.table} where cache_key like ? escape '!'`, [
        `${escaped}%`,
      ])
    }
    return true
  }

  /** Delete every expired row (run it from a scheduled task - expired rows are otherwise removed on access). */
  async pruneExpired(): Promise<number> {
    const result = await this.database.statement(
      `delete from ${this.table} where expires_at is not null and expires_at <= ?`,
      [this.now()],
    )
    return result.changes ?? 0
  }
}
