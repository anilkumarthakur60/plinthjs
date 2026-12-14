/**
 * The cache repository. A {@link Repository}
 * is the user-facing API wrapped around a {@link Store}: it forwards the primitive operations and
 * adds the ergonomic helpers (`remember`, `rememberForever`, `pull`) plus a {@link Repository.lock}
 * factory. The store stays the swappable backend; the repository is what application code holds.
 */

import {
  CacheFlushed,
  CacheFlushing,
  CacheHit,
  CacheMissed,
  ForgettingKey,
  KeyForgetFailed,
  KeyForgotten,
  KeyWriteFailed,
  KeyWritten,
  RetrievingKey,
  RetrievingManyKeys,
  WritingKey,
  WritingManyKeys,
} from './events'
import { ConcurrencyLimiter } from './funnel'
import { ArrayLock } from './lock'
import { MemoStore } from './memo-store'

import type { CacheEventDispatcher } from './events'
import type { ArrayLockOptions, Lock } from './lock'
import type { Clock, Store } from './store'
import type { TaggedCache } from './tagged'

/**
 * Mints a {@link TaggedCache} over `store` scoped to `names`. Installed by `./tagged` at load to
 * break the runtime import cycle between this module and the {@link TaggedCache} that extends it -
 * the type-only `TaggedCache` import above is elided, so only `tagged → repository` survives at
 * runtime. Mirrors how `@plinthjs/orm` registers relation factories rather than importing back.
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
  /**
   * Optional dispatcher cache events (`CacheHit`, `KeyWritten`, …) are announced through - the
   * `Repository::setEventDispatcher` equivalent. When omitted, no event objects are even
   * constructed, so the seam costs nothing unless it is wired up.
   */
  events?: CacheEventDispatcher
  /** The configured store name stamped onto dispatched events (`'array'`, `'file'`, …). */
  storeName?: string
}

/**
 * Stored in place of a `null` value so a cached `null` is a hit rather than a miss (the stores
 * themselves use `null` to mean "absent"). Callers never see it: reads decode it back to `null`.
 */
const NULL_SENTINEL = '__plinth_cache_null__'

function encodeNull<T>(value: T): T | string {
  if (value === null) return NULL_SENTINEL
  return value
}

/**
 * `Repository`. Wraps a {@link Store} with the
 * cache facade's full surface, including the `remember` family that computes-and-caches on a miss.
 */
export class Repository {
  private readonly lockOptions: ArrayLockOptions
  private readonly now: Clock
  private readonly events: CacheEventDispatcher | undefined
  private readonly storeName: string | undefined

  /**
   * @param store   The backing {@link Store} every operation forwards to.
   * @param options Injects the clock/retry/sleep used by {@link Repository.lock}, plus the
   *                optional event dispatcher and the store name stamped onto events.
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
    this.now = options.now ?? Date.now
    this.events = options.events
    this.storeName = options.storeName
  }

  /**
   * Fetch a value by key, or `null` when missing/expired. The `Cache::get` equivalent. A stored
   * `null` also reads back as `null`; use {@link Repository.has} to tell the two apart.
   */
  get<T = unknown>(key: string): Promise<T | null>
  /** With a default (a value, or a function that makes one, which may be async) returned on a miss. */
  get<T>(key: string, defaultValue: T | (() => T | Promise<T>)): Promise<T>
  async get<T = unknown>(
    key: string,
    defaultValue?: T | (() => T | Promise<T>),
  ): Promise<T | null> {
    const found = await this.lookup<T>(key)
    if (found.value !== null || defaultValue === undefined) return found.value
    return typeof defaultValue === 'function'
      ? await (defaultValue as () => T | Promise<T>)()
      : defaultValue
  }

  /** Read a key and report whether it was a hit, so a stored `null` is distinguishable from a miss. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T types the decoded value at the call site
  protected async lookup<T>(
    key: string,
    announce = true,
  ): Promise<{ hit: boolean; value: T | null }> {
    if (announce) this.events?.dispatch(new RetrievingKey(this.storeName, key))
    const raw = await this.store.get<T>(key)
    const hit = raw !== null
    const value = (raw as unknown) === NULL_SENTINEL ? null : raw
    if (this.events !== undefined) {
      this.events.dispatch(
        hit ? new CacheHit(this.storeName, key, value) : new CacheMissed(this.storeName, key),
      )
    }
    return { hit, value }
  }

  /**
   * Fetch many keys at once, returning a record keyed by the requested keys with `null` for any
   * miss. The `Cache::many` equivalent; built on {@link Repository.get} so tag scoping applies.
   */
  async many<T = unknown>(keys: string[]): Promise<Record<string, T | null>> {
    this.events?.dispatch(new RetrievingManyKeys(this.storeName, keys))
    const result: Record<string, T | null> = {}
    for (const key of keys) {
      const found = await this.lookup<T>(key, false)
      result[key] = found.value
    }
    return result
  }

  /** Alias of {@link Repository.many} - the `Cache::getMany` equivalent. */
  getMany<T = unknown>(keys: string[]): Promise<Record<string, T | null>> {
    return this.many<T>(keys)
  }

  /** Store a value for `ttlSeconds` (or forever when omitted). The `Cache::put` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    this.events?.dispatch(new WritingKey(this.storeName, key, value, ttlSeconds))
    const written = await this.store.put(key, encodeNull(value), ttlSeconds)
    this.dispatchWrite(written, key, value, ttlSeconds)
    return written
  }

  /**
   * Store many key/value pairs for `ttlSeconds` (or forever when omitted), returning `true` only if
   * every write succeeded. The `Cache::putMany` equivalent; built on {@link Repository.put}.
   */
  async putMany(values: Record<string, unknown>, ttlSeconds?: number): Promise<boolean> {
    const keys = Object.keys(values)
    this.events?.dispatch(
      new WritingManyKeys(
        this.storeName,
        keys,
        keys.map((key) => values[key]),
        ttlSeconds,
      ),
    )
    let ok = true
    for (const key of keys) {
      const written = await this.store.put(key, encodeNull(values[key]), ttlSeconds)
      this.dispatchWrite(written, key, values[key], ttlSeconds)
      ok = written && ok
    }
    return ok
  }

  /** Store only if absent, returning whether it was written. The `Cache::add` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    this.events?.dispatch(new WritingKey(this.storeName, key, value, ttlSeconds))
    const written = await this.store.add(key, encodeNull(value), ttlSeconds)
    // the reference framework only announces `add` when it actually wrote; a declined add is silent, not a failure.
    if (written && this.events !== undefined) {
      this.events.dispatch(new KeyWritten(this.storeName, key, value, ttlSeconds))
    }
    return written
  }

  /** Store a value that never expires. The `Cache::forever` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at the call site; removing it loses type-safe writes
  async forever<T>(key: string, value: T): Promise<boolean> {
    this.events?.dispatch(new WritingKey(this.storeName, key, value))
    const written = await this.store.forever(key, encodeNull(value))
    this.dispatchWrite(written, key, value)
    return written
  }

  /** Remove a key, returning whether it existed. The `Cache::forget` equivalent. */
  async forget(key: string): Promise<boolean> {
    this.events?.dispatch(new ForgettingKey(this.storeName, key))
    const removed = await this.store.forget(key)
    this.events?.dispatch(
      removed ? new KeyForgotten(this.storeName, key) : new KeyForgetFailed(this.storeName, key),
    )
    return removed
  }

  /** Remove every key. The `Cache::flush` equivalent. */
  async flush(): Promise<boolean> {
    this.events?.dispatch(new CacheFlushing(this.storeName))
    const flushed = await this.store.flush()
    if (flushed && this.events !== undefined) {
      this.events.dispatch(new CacheFlushed(this.storeName))
    }
    return flushed
  }

  /** Whether a live value exists for the key. The `Cache::has` equivalent. */
  has(key: string): Promise<boolean> {
    return this.store.has(key)
  }

  /** Whether the key is absent/expired - the inverse of {@link Repository.has}. The `Cache::missing` equivalent. */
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
    const cached = await this.lookup<T>(key)
    if (cached.hit) return cached.value as T
    const fresh = await callback()
    await this.put(key, fresh, ttlSeconds)
    return fresh
  }

  /**
   * Like {@link Repository.remember} but stores the computed value forever - the
   * `Cache::rememberForever` equivalent.
   */
  async rememberForever<T>(key: string, callback: () => T | Promise<T>): Promise<T> {
    const cached = await this.lookup<T>(key)
    if (cached.hit) return cached.value as T
    const fresh = await callback()
    await this.forever(key, fresh)
    return fresh
  }

  /** Alias of {@link Repository.rememberForever} - the `Cache::sear` equivalent. */
  sear<T>(key: string, callback: () => T | Promise<T>): Promise<T> {
    return this.rememberForever<T>(key, callback)
  }

  /**
   * Fetch a value and remove it in one shot - the `Cache::pull` equivalent. Returns `defaultValue`
   * (default `null`) when the key is missing/expired, in which case the forget is a no-op.
   */
  async pull<T = unknown>(key: string, defaultValue: T | null = null): Promise<T | null> {
    const value = await this.get<T>(key)
    await this.forget(key)
    return value ?? defaultValue
  }

  /**
   * Stale-while-revalidate caching - the `Cache::flexible` equivalent. `ttl` is `[fresh, stale]`
   * in seconds: a value younger than `fresh` is returned as-is; one between `fresh` and `stale` is
   * returned immediately while a fire-and-forget refresh recomputes it in the background (guarded
   * by an atomic lock so concurrent stale readers trigger exactly one refresh); past `stale` the
   * entry has expired outright, so the callback runs synchronously like a plain miss.
   *
   * Storage: the value lives under `key` (a plain {@link Repository.get} reads
   * it unchanged) and the created-at instant rides in a sibling `flexible:created` key, both with
   * the `stale` TTL - so non-flexible entries are completely unaffected by this format.
   */
  async flexible<T>(
    key: string,
    ttl: readonly [number, number],
    callback: () => T | Promise<T>,
  ): Promise<T> {
    const [fresh, stale] = ttl
    const createdKey = `plinth:cache:flexible:created:${key}`
    const { hit, value } = await this.lookup<T>(key)
    const created = await this.get<number>(createdKey)

    // Missing value or metadata: this is a plain miss - compute synchronously and stamp created-at.
    if (!hit || created === null) {
      const computed = await callback()
      await this.putMany({ [key]: computed, [createdKey]: this.now() }, stale)
      return computed
    }

    // Still fresh: serve it untouched.
    if (created + fresh * 1000 > this.now()) return value as T

    // Stale but alive: serve immediately and refresh in the background. The lock makes one stale
    // reader the refresher; the created-at recheck inside drops refreshes another caller beat us to.
    const refresh = async (): Promise<void> => {
      await this.lock(`plinth:cache:flexible:lock:${key}`).get(async () => {
        if ((await this.get<number>(createdKey)) !== created) return
        const computed = await callback()
        await this.putMany({ [key]: computed, [createdKey]: this.now() }, stale)
      })
    }
    void refresh().catch(() => {
      // A failed background refresh is deliberately swallowed: the stale value was already served,
      // and the next stale read will simply attempt the refresh again.
    })

    return value as T
  }

  /**
   * Refresh a key's expiry to `ttlSeconds` from now (forever when omitted) without changing its
   * value - the `Cache::touch` equivalent. Uses the store's native {@link Store.touch} when it has
   * one; otherwise falls back to reading the value and rewriting it with the new TTL. Returns
   * `false` when the key is absent/expired (an expired entry cannot be revived).
   */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    if (this.store.touch !== undefined) return this.store.touch(key, ttlSeconds)
    const value = await this.store.get(key)
    if (value === null) return false
    return ttlSeconds === undefined
      ? this.store.forever(key, value)
      : this.store.put(key, value, ttlSeconds)
  }

  /**
   * Fetch a string value - the `Cache::string` equivalent. Returns `defaultValue` on a miss and
   * throws when the resolved value is not a string at runtime, like the conventional typed getters.
   *
   * @throws {TypeError} when the resolved value is not a string.
   */
  async string(key: string, defaultValue?: string): Promise<string> {
    const value = (await this.get(key)) ?? defaultValue ?? null
    if (typeof value !== 'string') throw typedGetterError(key, 'string', value)
    return value
  }

  /**
   * Fetch an integer value - the `Cache::integer` equivalent. Returns `defaultValue` on a miss,
   * coerces integer-shaped strings (`'42'`) the way the conventional `FILTER_VALIDATE_INT` does, and
   * throws for anything else.
   *
   * @throws {TypeError} when the resolved value is not an integer (or an integer string).
   */
  async integer(key: string, defaultValue?: number): Promise<number> {
    const value = (await this.get(key)) ?? defaultValue ?? null
    if (typeof value === 'number' && Number.isInteger(value)) return value
    if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
      return Number.parseInt(value, 10)
    }
    throw typedGetterError(key, 'integer', value)
  }

  /**
   * Fetch a float value - the `Cache::float` equivalent. Returns `defaultValue` on a miss, coerces
   * numeric strings (`'3.14'`) the way the conventional `FILTER_VALIDATE_FLOAT` does, and throws for
   * anything else.
   *
   * @throws {TypeError} when the resolved value is not a number (or a numeric string).
   */
  async float(key: string, defaultValue?: number): Promise<number> {
    const value = (await this.get(key)) ?? defaultValue ?? null
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value)
    }
    throw typedGetterError(key, 'float', value)
  }

  /**
   * Fetch a boolean value - the `Cache::boolean` equivalent. Returns `defaultValue` on a miss and
   * throws when the resolved value is not a boolean.
   *
   * @throws {TypeError} when the resolved value is not a boolean.
   */
  async boolean(key: string, defaultValue?: boolean): Promise<boolean> {
    const value = (await this.get(key)) ?? defaultValue ?? null
    if (typeof value !== 'boolean') throw typedGetterError(key, 'boolean', value)
    return value
  }

  /**
   * Fetch an array value - the `Cache::array` equivalent. Returns `defaultValue` on a miss and
   * throws when the resolved value is not an array at runtime.
   *
   * @throws {TypeError} when the resolved value is not an array.
   */
  async array<T = unknown>(key: string, defaultValue?: T[]): Promise<T[]> {
    const value = (await this.get(key)) ?? defaultValue ?? null
    if (!Array.isArray(value)) throw typedGetterError(key, 'array', value)
    return value as T[]
  }

  /**
   * Open a tag-scoped view of this cache - the `Cache::tags(['a', 'b'])` equivalent. Reads and
   * writes through the returned {@link TaggedCache} are namespaced to the tag set, and its
   * `flush()` invalidates only entries stored under those tags (the tag-version technique).
   */
  tags(names: string[]): TaggedCache {
    if (taggedCacheFactory === undefined) {
      throw new Error('Tagged cache support is unavailable; import it from "@plinthjs/cache".')
    }
    return taggedCacheFactory(this.store, names)
  }

  /**
   * Build an atomic {@link Lock} named `name`, optionally auto-expiring after `seconds` - the
   * `Cache::lock` equivalent. The repository's injected clock/retry/sleep are forwarded so blocking
   * acquisition stays deterministic.
   */
  lock(name: string, seconds?: number): Lock {
    return new ArrayLock(this.store, name, seconds, this.lockOptions)
  }

  /**
   * Rebuild a lock that was taken elsewhere (typically before the work was queued) from its
   * {@link Lock.owner} token - the `Cache::restoreLock` equivalent - so another process can release it.
   */
  restoreLock(name: string, owner: string, seconds?: number): Lock {
    return new ArrayLock(this.store, name, seconds, { ...this.lockOptions, owner })
  }

  /**
   * Run `callback` while holding the lock `name`, waiting up to `waitFor` seconds (default 10) for
   * it - the `Cache::withoutOverlapping` equivalent. The lock is held until the callback ends, or
   * for at most `lockFor` seconds when given.
   *
   * @throws {LockTimeoutError} when the lock is not free within `waitFor`.
   */
  async withoutOverlapping<T>(
    name: string,
    callback: () => T | Promise<T>,
    options: { lockFor?: number; waitFor?: number } = {},
  ): Promise<T> {
    return (await this.lock(name, options.lockFor).block(options.waitFor ?? 10, callback)) as T
  }

  /**
   * Start a concurrency limiter named `name` - the `Cache::funnel` equivalent. At most `limit`
   * callers run its section at once; the rest wait (up to `block` seconds) for a slot.
   */
  funnel(name: string): ConcurrencyLimiter {
    return new ConcurrencyLimiter(
      (slot, seconds) => this.lock(slot, seconds),
      name,
      this.lockOptions,
    )
  }

  /**
   * A copy of this cache that remembers what it reads for the lifetime of the object (use one per
   * request or job) - the `Cache::memo` equivalent. Writes drop the memoized value and go straight
   * to the underlying store.
   */
  memo(): Repository {
    return new Repository(new MemoStore(this.store), {
      ...this.lockOptions,
      ...(this.events === undefined ? {} : { events: this.events }),
      ...(this.storeName === undefined ? {} : { storeName: this.storeName }),
    })
  }

  /** Announce a write's outcome (`KeyWritten`/`KeyWriteFailed`) when a dispatcher is wired up. */
  private dispatchWrite(written: boolean, key: string, value: unknown, seconds?: number): void {
    if (this.events === undefined) return
    this.events.dispatch(
      written
        ? new KeyWritten(this.storeName, key, value, seconds)
        : new KeyWriteFailed(this.storeName, key, value, seconds),
    )
  }
}

/**
 * Build the error a typed getter throws when the cached value has the wrong runtime type - the
 * `InvalidArgumentException` message, as a `TypeError` naming the key and expected type.
 */
function typedGetterError(key: string, expected: string, value: unknown): TypeError {
  return new TypeError(
    `Cache value for key [${key}] must be ${expected === 'integer' || expected === 'array' ? 'an' : 'a'} ${expected}, ${describeType(value)} given.`,
  )
}

/** A `gettype`-style description of a runtime value for error messages. */
function describeType(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}
