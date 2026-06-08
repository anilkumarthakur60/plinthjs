/**
 * The cache repository — the Laravel `Illuminate\Cache\Repository` equivalent. A {@link Repository}
 * is the user-facing API wrapped around a {@link Store}: it forwards the primitive operations and
 * adds the ergonomic helpers (`remember`, `rememberForever`, `pull`) plus a {@link Repository.lock}
 * factory. The store stays the swappable backend; the repository is what application code holds.
 */

import { ArrayLock } from './lock'

import type { ArrayLockOptions, Lock } from './lock'
import type { Clock, Store } from './store'
import type { TaggedCache } from './tagged'

/**
 * Mints a {@link TaggedCache} over `store` scoped to `names`. Installed by `./tagged` at load to
 * break the runtime import cycle between this module and the {@link TaggedCache} that extends it —
 * the type-only `TaggedCache` import above is elided, so only `tagged → repository` survives at
 * runtime. Mirrors how `@mason/orm` registers relation factories rather than importing back.
 */
type TaggedCacheFactory = (store: Store, names: string[]) => TaggedCache

let taggedCacheFactory: TaggedCacheFactory | undefined

/** Register the {@link TaggedCache} factory. Called once by `./tagged` when that module loads. */
export function setTaggedCacheFactory(factory: TaggedCacheFactory): void {
  taggedCacheFactory = factory
}

/** Options for a {@link Repository}. Injects the clock so any locks it mints stay deterministic. */
export interface RepositoryOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. Forwarded to locks. */
  now?: Clock
  /** Milliseconds to wait between blocking-lock retries. Forwarded to {@link ArrayLock}. */
  retryAfterMs?: number
  /** Async sleep used by blocking locks; injected so tests advance a fake clock. */
  sleep?: (ms: number) => Promise<void>
}

/**
 * `Repository` — the `Illuminate\Cache\Repository` equivalent. Wraps a {@link Store} with the
 * cache facade's full surface, including the `remember` family that computes-and-caches on a miss.
 */
export class Repository {
  private readonly lockOptions: ArrayLockOptions

  /**
   * @param store   The backing {@link Store} every operation forwards to.
   * @param options Injects the clock/retry/sleep used by {@link Repository.lock}.
   */
  constructor(
    protected readonly store: Store,
    options: RepositoryOptions = {},
  ) {
    this.lockOptions = {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.retryAfterMs === undefined ? {} : { retryAfterMs: options.retryAfterMs }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    }
  }

  /** Fetch a value by key, or `null` when missing/expired. The `Cache::get` equivalent. */
  get<T = unknown>(key: string): Promise<T | null> {
    return this.store.get<T>(key)
  }

  /**
   * Fetch many keys at once, returning a record keyed by the requested keys with `null` for any
   * miss. The `Cache::many` equivalent; built on {@link Repository.get} so tag scoping applies.
   */
  async many<T = unknown>(keys: string[]): Promise<Record<string, T | null>> {
    const result: Record<string, T | null> = {}
    for (const key of keys) {
      result[key] = await this.get<T>(key)
    }
    return result
  }

  /** Alias of {@link Repository.many} — the `Cache::getMany` equivalent. */
  getMany<T = unknown>(keys: string[]): Promise<Record<string, T | null>> {
    return this.many<T>(keys)
  }

  /** Store a value for `ttlSeconds` (or forever when omitted). The `Cache::put` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    return this.store.put(key, value, ttlSeconds)
  }

  /**
   * Store many key/value pairs for `ttlSeconds` (or forever when omitted), returning `true` only if
   * every write succeeded. The `Cache::putMany` equivalent; built on {@link Repository.put}.
   */
  async putMany(values: Record<string, unknown>, ttlSeconds?: number): Promise<boolean> {
    let ok = true
    for (const key of Object.keys(values)) {
      ok = (await this.put(key, values[key], ttlSeconds)) && ok
    }
    return ok
  }

  /** Store only if absent, returning whether it was written. The `Cache::add` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    return this.store.add(key, value, ttlSeconds)
  }

  /** Store a value that never expires. The `Cache::forever` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  forever<T>(key: string, value: T): Promise<boolean> {
    return this.store.forever(key, value)
  }

  /** Remove a key, returning whether it existed. The `Cache::forget` equivalent. */
  forget(key: string): Promise<boolean> {
    return this.store.forget(key)
  }

  /** Remove every key. The `Cache::flush` equivalent. */
  flush(): Promise<boolean> {
    return this.store.flush()
  }

  /** Whether a live value exists for the key. The `Cache::has` equivalent. */
  has(key: string): Promise<boolean> {
    return this.store.has(key)
  }

  /** Whether the key is absent/expired — the inverse of {@link Repository.has}. The `Cache::missing` equivalent. */
  async missing(key: string): Promise<boolean> {
    return !(await this.has(key))
  }

  /** Add `by` to a numeric key, returning the new value. The `Cache::increment` equivalent. */
  increment(key: string, by = 1): Promise<number> {
    return this.store.increment(key, by)
  }

  /** Subtract `by` from a numeric key, returning the new value. The `Cache::decrement` equivalent. */
  decrement(key: string, by = 1): Promise<number> {
    return this.store.decrement(key, by)
  }

  /**
   * Return the cached value for `key`, or compute it via `callback`, store it for `ttlSeconds`, and
   * return it. The `Cache::remember` equivalent: the callback runs exactly once per miss, so it
   * recomputes only after the entry expires.
   */
  async remember<T>(key: string, ttlSeconds: number, callback: () => T | Promise<T>): Promise<T> {
    const cached = await this.get<T>(key)
    if (cached !== null) return cached
    const fresh = await callback()
    await this.put(key, fresh, ttlSeconds)
    return fresh
  }

  /**
   * Like {@link Repository.remember} but stores the computed value forever — the
   * `Cache::rememberForever` equivalent.
   */
  async rememberForever<T>(key: string, callback: () => T | Promise<T>): Promise<T> {
    const cached = await this.get<T>(key)
    if (cached !== null) return cached
    const fresh = await callback()
    await this.forever(key, fresh)
    return fresh
  }

  /** Alias of {@link Repository.rememberForever} — the `Cache::sear` equivalent. */
  sear<T>(key: string, callback: () => T | Promise<T>): Promise<T> {
    return this.rememberForever<T>(key, callback)
  }

  /**
   * Fetch a value and remove it in one shot — the `Cache::pull` equivalent. Returns `defaultValue`
   * (default `null`) when the key is missing/expired, in which case the forget is a no-op.
   */
  async pull<T = unknown>(key: string, defaultValue: T | null = null): Promise<T | null> {
    const value = await this.get<T>(key)
    await this.forget(key)
    return value ?? defaultValue
  }

  /**
   * Open a tag-scoped view of this cache — the `Cache::tags(['a', 'b'])` equivalent. Reads and
   * writes through the returned {@link TaggedCache} are namespaced to the tag set, and its
   * `flush()` invalidates only entries stored under those tags (the tag-version technique).
   */
  tags(names: string[]): TaggedCache {
    if (taggedCacheFactory === undefined) {
      throw new Error('Tagged cache support is unavailable; import it from "@mason/cache".')
    }
    return taggedCacheFactory(this.store, names)
  }

  /**
   * Build an atomic {@link Lock} named `name`, optionally auto-expiring after `seconds` — the
   * `Cache::lock` equivalent. The repository's injected clock/retry/sleep are forwarded so blocking
   * acquisition stays deterministic.
   */
  lock(name: string, seconds?: number): Lock {
    return new ArrayLock(this.store, name, seconds, this.lockOptions)
  }
}
