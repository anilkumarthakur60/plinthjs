/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T types the value at the call site, as in the Store contract */
/**
 * `MongoDbStore` - a cache store on a MongoDB collection, over a small structural collection
 * interface the official `mongodb` driver's `Collection` (v6+) satisfies, so this package does not
 * depend on the driver. Documents look like `{ _id: <key>, value, expiresAt: Date | null }`.
 *
 * Create a TTL index so MongoDB purges expired documents:
 * `collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })`. Expiry is also checked on
 * every read, because the purge runs only about once a minute.
 */

import type { Clock, Store } from './store'

/** A stored cache document. */
export interface MongoCacheDocument {
  _id: string
  value: string | number
  expiresAt: Date | null
}

/** The slice of a MongoDB collection the store uses. Filters/updates are plain query documents. */
export interface MongoCollectionLike {
  findOne(filter: Record<string, unknown>): Promise<MongoCacheDocument | null>
  replaceOne(
    filter: Record<string, unknown>,
    replacement: MongoCacheDocument,
    options: { upsert: boolean },
  ): Promise<unknown>
  insertOne(document: MongoCacheDocument): Promise<unknown>
  deleteOne(filter: Record<string, unknown>): Promise<{ deletedCount: number }>
  deleteMany(filter: Record<string, unknown>): Promise<unknown>
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ): Promise<{ matchedCount: number }>
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options: { upsert: boolean; returnDocument: 'after' },
  ): Promise<MongoCacheDocument | null>
}

/** Options for a {@link MongoDbStore}. */
export interface MongoDbStoreOptions {
  /** Prepended to every key; `flush` removes only keys under it. Defaults to none. */
  prefix?: string
  /** Current time in epoch milliseconds. */
  now?: Clock
}

const isCode = (error: unknown, code: number): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code

export class MongoDbStore implements Store {
  private readonly prefix: string
  private readonly now: Clock

  constructor(
    private readonly collection: MongoCollectionLike,
    options: MongoDbStoreOptions = {},
  ) {
    this.prefix = options.prefix ?? ''
    this.now = options.now ?? Date.now
  }

  private id(key: string): string {
    return `${this.prefix}${key}`
  }

  private static encode(value: unknown): string | number {
    return typeof value === 'number' && Number.isSafeInteger(value)
      ? value
      : JSON.stringify(value ?? null)
  }

  private static decode(value: string | number): unknown {
    if (typeof value === 'number') return value
    try {
      return JSON.parse(value)
    } catch {
      return null
    }
  }

  private expiry(ttlSeconds?: number): Date | null {
    return ttlSeconds === undefined ? null : new Date(this.now() + Math.ceil(ttlSeconds * 1000))
  }

  /** Filter matching a document only while it has not expired. */
  private live(key: string): Record<string, unknown> {
    return {
      _id: this.id(key),
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date(this.now()) } }],
    }
  }

  private doc(key: string, value: unknown, ttlSeconds?: number): MongoCacheDocument {
    return {
      _id: this.id(key),
      value: MongoDbStore.encode(value),
      expiresAt: this.expiry(ttlSeconds),
    }
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const found = await this.collection.findOne({ _id: this.id(key) })
    if (found === null) return null
    if (found.expiresAt !== null && found.expiresAt.getTime() <= this.now()) {
      await this.collection.deleteOne({
        _id: this.id(key),
        expiresAt: { $lte: new Date(this.now()) },
      })
      return null
    }
    return MongoDbStore.decode(found.value) as T | null
  }

  /** {@inheritDoc Store.put} - a zero or negative TTL removes the key. */
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) {
      await this.forget(key)
      return true
    }
    await this.collection.replaceOne({ _id: this.id(key) }, this.doc(key, value, ttlSeconds), {
      upsert: true,
    })
    return true
  }

  /** {@inheritDoc Store.add} - the unique `_id` arbitrates between competing writers. */
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return (await this.get(key)) === null
    await this.collection.deleteOne({
      _id: this.id(key),
      expiresAt: { $lte: new Date(this.now()) },
    })
    try {
      await this.collection.insertOne(this.doc(key, value, ttlSeconds))
      return true
    } catch (error) {
      if (isCode(error, 11_000)) return false
      throw error
    }
  }

  /** {@inheritDoc Store.forever} */
  async forever<T>(key: string, value: T): Promise<boolean> {
    return this.put(key, value)
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    const { deletedCount } = await this.collection.deleteOne({ _id: this.id(key) })
    return deletedCount > 0
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== null
  }

  /**
   * {@inheritDoc Store.increment} - one atomic `findOneAndUpdate` with `$inc` and `upsert`, which keeps the
   * expiry. An expired document is cleared first, and a non-numeric value starts again from the step.
   */
  async increment(key: string, by = 1): Promise<number> {
    if (!Number.isSafeInteger(by))
      throw new RangeError('The MongoDB cache store can only increment by a whole number.')
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const updated = await this.collection.findOneAndUpdate(
          this.live(key),
          { $inc: { value: by }, $setOnInsert: { expiresAt: null } },
          { upsert: true, returnDocument: 'after' },
        )
        if (updated !== null) return Number(updated.value)
      } catch (error) {
        if (isCode(error, 11_000)) {
          // An expired document holds this _id: remove it (only if still expired) and go again.
          await this.collection.deleteOne({
            _id: this.id(key),
            expiresAt: { $lte: new Date(this.now()) },
          })
          continue
        }
        if (isCode(error, 14) || /non-numeric/i.test(error instanceof Error ? error.message : '')) {
          await this.collection.replaceOne({ _id: this.id(key) }, this.doc(key, by), {
            upsert: true,
          })
          return by
        }
        throw error
      }
    }
    throw new Error(`Could not increment cache key [${key}].`)
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /** {@inheritDoc Store.touch} */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return this.forget(key)
    const { matchedCount } = await this.collection.updateOne(this.live(key), {
      $set: { expiresAt: this.expiry(ttlSeconds) },
    })
    return matchedCount > 0
  }

  /** {@inheritDoc Store.releaseLock} - deletes only while the stored token is this owner's. */
  async releaseLock(key: string, owner: string): Promise<boolean> {
    const { deletedCount } = await this.collection.deleteOne({
      _id: this.id(key),
      value: JSON.stringify(owner),
    })
    return deletedCount > 0
  }

  /** {@inheritDoc Store.flush} - removes every document under this store's prefix (the whole collection when there is none). */
  async flush(): Promise<boolean> {
    await this.collection.deleteMany(
      this.prefix === ''
        ? {}
        : { _id: { $regex: `^${this.prefix.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)}` } },
    )
    return true
  }
}
