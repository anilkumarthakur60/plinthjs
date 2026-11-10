/**
 * The cache-backed session handler — the Laravel `Illuminate\Session\CacheBasedSessionHandler`
 * equivalent. One {@link CacheSessionStore} covers every cache-shaped deployment (redis, database,
 * memcached, …) because it talks to a minimal structural {@link SessionCache} seam instead of
 * importing `@plinthjs/cache`: any object with `get`/`put`/`forget` — including a `@plinthjs/cache`
 * `Repository` — slots in unchanged.
 */

import type { SessionStore } from './store'

/**
 * The structural cache seam a {@link CacheSessionStore} persists through — the
 * `Illuminate\Contracts\Cache\Repository` sliver the Laravel handler actually uses. The shapes are
 * deliberately loose (`unknown` returns, sync or async) so a `@plinthjs/cache` `Repository` is
 * assignable as-is; the store narrows the read value to a string at runtime. The stored value is
 * always the JSON-serialized session bag.
 */
export interface SessionCache {
  /** Read the raw string payload stored for `key`; absent may surface as `null`/`undefined`. */
  get(key: string): Promise<unknown> | string | null | undefined
  /** Store the string payload for `key`, expiring after `seconds`. Sync or async; result ignored. */
  put(key: string, value: string, seconds: number): unknown
  /** Remove the payload for `key`. Sync or async; the result is ignored. */
  forget(key: string): unknown
}

/** Options for a {@link CacheSessionStore} — the lifetime each write is stored for, and a key prefix. */
export interface CacheSessionStoreOptions {
  /**
   * Seconds each written session stays alive in the cache — the `minutes * 60` Laravel hands its
   * cache handler. Defaults to 7200 (Laravel's 120-minute default).
   */
  lifetimeSeconds?: number
  /** Prefix prepended to the session id to form the cache key. Defaults to `''`. */
  prefix?: string
}

/** Laravel's default session lifetime (120 minutes) in seconds. */
const DEFAULT_LIFETIME_SECONDS = 7200

/**
 * `CacheSessionStore` — the `Illuminate\Session\CacheBasedSessionHandler` equivalent. Serializes
 * the attribute bag to JSON (exactly the payload {@link import('./store').FileSessionStore} writes,
 * minus the gc envelope) and stores it through the injected {@link SessionCache} with the
 * configured lifetime, so the cache backend's own TTL handles expiry. Reads of a missing, corrupt,
 * or non-record payload resolve to `null` — the shared "absent -> null" contract — and
 * {@link CacheSessionStore.gc} is a deliberate no-op because the backend already expires entries.
 *
 * Wiring it to `@plinthjs/cache` (no import needed — the `Repository` matches the seam structurally):
 *
 * ```ts
 * const cache = new Repository(new RedisStore(...)) // any @plinthjs/cache repository
 * const store = new CacheSessionStore(cache, { lifetimeSeconds: 7200 })
 * const manager = new SessionManager(store)
 * ```
 */
export class CacheSessionStore implements SessionStore {
  private readonly lifetimeSeconds: number
  private readonly prefix: string

  /**
   * @param cache   The cache seam sessions are persisted through (e.g. a `@plinthjs/cache` repository).
   * @param options Lifetime each write lives for (default 7200s) and an optional key prefix.
   */
  constructor(
    private readonly cache: SessionCache,
    options: CacheSessionStoreOptions = {},
  ) {
    this.lifetimeSeconds = options.lifetimeSeconds ?? DEFAULT_LIFETIME_SECONDS
    this.prefix = options.prefix ?? ''
  }

  /** {@inheritDoc SessionStore.read} */
  async read(id: string): Promise<Record<string, unknown> | null> {
    const raw = await this.cache.get(this.keyFor(id))
    if (typeof raw !== 'string') return null
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      // Corrupt payload — treat as a missing session rather than throwing.
      return null
    }
    if (!isBag(parsed)) return null
    return { ...parsed }
  }

  /** {@inheritDoc SessionStore.write} */
  async write(id: string, data: Record<string, unknown>): Promise<void> {
    await this.cache.put(this.keyFor(id), JSON.stringify(data), this.lifetimeSeconds)
  }

  /** {@inheritDoc SessionStore.destroy} */
  async destroy(id: string): Promise<void> {
    await this.cache.forget(this.keyFor(id))
  }

  /**
   * {@inheritDoc SessionStore.gc}
   *
   * A no-op, mirroring `CacheBasedSessionHandler::gc()` — every write carries a TTL, so the cache
   * backend expires stale sessions on its own.
   */
  async gc(_maxLifetimeSeconds: number): Promise<void> {
    // Intentionally empty: expiry is delegated to the cache backend's TTL.
  }

  /** The cache key backing `id` — the configured prefix plus the session id. */
  private keyFor(id: string): string {
    return `${this.prefix}${id}`
  }
}

/** Narrow parsed JSON to a plain attribute bag (a non-array object record). */
function isBag(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
