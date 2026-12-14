/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T types the value at the call site, as in the Store contract */
/**
 * `RedisStore` - a cache store on Redis. It talks to a small structural client
 * ({@link RedisClientLike}) that `@plinthjs/redis`'s `RedisConnection` satisfies, so this package
 * does not depend on it (or on any Redis library).
 *
 * Values are JSON. Whole-number counters are stored as plain JSON numbers, so `INCRBY` works on them
 * and `get` still reads them back as numbers. Every key is namespaced with {@link RedisStoreOptions.prefix},
 * and `flush` removes only keys under that prefix (it walks them with `SCAN`; it never runs `FLUSHDB`).
 */

import type { Store } from './store'

/** The options `set` accepts here - a subset of Redis `SET`. */
export interface RedisSetOptions {
  /** Expire after this many milliseconds (`PX`). */
  px?: number
  /** Only set when the key does not exist (`NX`). */
  nx?: boolean
}

/**
 * The slice of a Redis client the store needs. `@plinthjs/redis`'s `RedisConnection` already
 * implements it, as does any client with the same command names and return shapes.
 */
export interface RedisClientLike {
  get(key: string): Promise<string | null>
  set(key: string, value: string | number, options?: RedisSetOptions): Promise<string | null>
  del(...keys: string[]): Promise<number>
  exists(...keys: string[]): Promise<number>
  pexpire(key: string, milliseconds: number): Promise<boolean>
  persist(key: string): Promise<boolean>
  incrby(key: string, amount: number): Promise<number>
  scan(
    cursor: string | number,
    options?: { match?: string; count?: number },
  ): Promise<{ cursor: string; keys: string[] }>
  /** Run a Lua script (used for the atomic lock release). Keys are prefixed by the client like any other. */
  eval(script: string, keys?: string[], args?: (string | number)[]): Promise<unknown>
  /** Preferred over `del` for the bulk delete in `flush` when present (non-blocking). */
  unlink?(...keys: string[]): Promise<number>
  /**
   * A key prefix the client adds to every key argument by itself (as `RedisConnection` does). `scan`
   * returns keys with it already on, so `flush` strips it before deleting them.
   */
  readonly prefix?: string
}

/** Options for a {@link RedisStore}. */
export interface RedisStoreOptions {
  /** Prepended to every key. Defaults to `plinth_cache_`. `flush` removes only keys under it. */
  prefix?: string
  /** Keys requested per `SCAN` page during `flush`. Defaults to `500`. */
  scanCount?: number
}

/** Escape a string for use inside a Redis glob pattern. */
function escapeGlob(text: string): string {
  return text.replaceAll(/[\\*?[\]]/g, String.raw`\$&`)
}

export class RedisStore implements Store {
  private readonly prefix: string
  private readonly scanCount: number

  constructor(
    private readonly client: RedisClientLike,
    options: RedisStoreOptions = {},
  ) {
    this.prefix = options.prefix ?? 'plinth_cache_'
    this.scanCount = options.scanCount ?? 500
  }

  private key(key: string): string {
    return `${this.prefix}${key}`
  }

  /** A TTL in seconds as whole milliseconds, or `undefined` for none. May be `<= 0` (already expired). */
  private static millis(ttlSeconds?: number): number | undefined {
    return ttlSeconds === undefined ? undefined : Math.ceil(ttlSeconds * 1000)
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = await this.client.get(this.key(key))
    if (raw === null) return null
    try {
      return JSON.parse(raw) as T
    } catch {
      return null // not something this store wrote
    }
  }

  /** {@inheritDoc Store.put} */
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    const ms = RedisStore.millis(ttlSeconds)
    if (ms !== undefined && ms <= 0) {
      await this.client.del(this.key(key)) // already expired: nothing to keep
      return true
    }
    await this.client.set(
      this.key(key),
      JSON.stringify(value ?? null),
      ms === undefined ? undefined : { px: ms },
    )
    return true
  }

  /** {@inheritDoc Store.add} - a single atomic `SET NX`. */
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    const ms = RedisStore.millis(ttlSeconds)
    if (ms !== undefined && ms <= 0) return (await this.client.exists(this.key(key))) === 0
    const options = ms === undefined ? { nx: true } : { nx: true, px: ms }
    return (await this.client.set(this.key(key), JSON.stringify(value ?? null), options)) !== null
  }

  /** {@inheritDoc Store.forever} */
  async forever<T>(key: string, value: T): Promise<boolean> {
    return this.put(key, value)
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    return (await this.client.del(this.key(key))) > 0
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    return (await this.client.exists(this.key(key))) > 0
  }

  /**
   * {@inheritDoc Store.increment} - an atomic `INCRBY` that keeps the key's expiry. The step must be
   * a whole number. A key holding something other than a whole number starts again from `0`.
   */
  async increment(key: string, by = 1): Promise<number> {
    if (!Number.isSafeInteger(by))
      throw new RangeError('The Redis cache store can only increment by a whole number.')
    try {
      return await this.client.incrby(this.key(key), by)
    } catch (error) {
      if (!/not an integer|out of range/i.test(error instanceof Error ? error.message : ''))
        throw error
      await this.client.set(this.key(key), by)
      return by
    }
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /** {@inheritDoc Store.touch} - changes only the expiry, never the value. */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    const ms = RedisStore.millis(ttlSeconds)
    if (ms === undefined) {
      if ((await this.client.exists(this.key(key))) === 0) return false
      await this.client.persist(this.key(key))
      return true
    }
    if (ms <= 0) return (await this.client.del(this.key(key))) > 0
    return this.client.pexpire(this.key(key), ms)
  }

  /** {@inheritDoc Store.releaseLock} - one Lua script: delete the key only if it still holds `owner`. */
  async releaseLock(key: string, owner: string): Promise<boolean> {
    const result = await this.client.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      [this.key(key)],
      [JSON.stringify(owner)],
    )
    return Number(result) > 0
  }

  /**
   * {@inheritDoc Store.flush} - removes every key under this store's prefix with `SCAN` + `UNLINK`,
   * leaving the rest of the database alone. Refuses to run with an empty prefix, which would mean
   * deleting everything.
   */
  async flush(): Promise<boolean> {
    if (this.prefix === '') {
      throw new Error(
        'Refusing to flush a Redis cache store with an empty key prefix: set `prefix`.',
      )
    }
    const clientPrefix = this.client.prefix ?? ''
    let cursor = '0'
    do {
      const page = await this.client.scan(cursor, {
        match: `${escapeGlob(this.prefix)}*`,
        count: this.scanCount,
      })
      cursor = page.cursor
      // `scan` reports keys as the server stores them (client prefix included); delete wants them without it.
      const keys = page.keys.map((key) =>
        clientPrefix !== '' && key.startsWith(clientPrefix) ? key.slice(clientPrefix.length) : key,
      )
      if (keys.length > 0) await (this.client.unlink ?? this.client.del).call(this.client, ...keys)
    } while (cursor !== '0')
    return true
  }
}
