/**
 * The cache store seam — the Laravel `Illuminate\Contracts\Cache\Store` equivalent. A `Store` is
 * the lowest layer: it persists keyed values with optional time-to-live, exposed as an async API
 * so disk/network-backed stores (Redis, file, database) can slot in without changing the
 * {@link Repository} above. The first implementation is {@link ArrayStore}, the in-memory
 * `Illuminate\Cache\ArrayStore` equivalent.
 *
 * Time is injected: every store takes `{ now?: () => number }` returning epoch milliseconds, so
 * expiry is deterministic in tests. The default reads the system clock.
 */

/** Epoch-millisecond clock — the seam Mason injects everywhere time is observed. */
export type Clock = () => number

/** Options shared by every {@link Store} — injects the clock so expiry is testable. */
export interface StoreOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
}

/**
 * The cache store contract — the `Illuminate\Contracts\Cache\Store` equivalent. Every method is
 * async so a store may be backed by I/O. TTLs are expressed in **seconds** (Laravel's unit); a
 * `null`/omitted TTL on {@link Store.put}/{@link Store.add} means "store, but with no expiry yet"
 * is not implied — callers wanting permanence use {@link Store.forever}.
 */
export interface Store {
  /** Fetch a value by key, or `null` when it is missing or expired. The `get` equivalent. */
  get<T = unknown>(key: string): Promise<T | null>
  /** Store a value for `ttlSeconds` (or forever when omitted). The `put` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean>
  /**
   * Store a value only if the key is absent (or expired), returning `true` when it was written.
   * The `add` equivalent — the atomic building block locks are built on.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean>
  /** Store a value that never expires. The `forever` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  forever<T>(key: string, value: T): Promise<boolean>
  /** Remove a key, returning `true` when it existed. The `forget` equivalent. */
  forget(key: string): Promise<boolean>
  /** Remove every key. The `flush` equivalent. */
  flush(): Promise<boolean>
  /** Whether a live (non-expired) value exists for the key. The `has` equivalent. */
  has(key: string): Promise<boolean>
  /** Atomically add `by` to a numeric key (seeding `0` when absent), returning the new value. */
  increment(key: string, by?: number): Promise<number>
  /** Atomically subtract `by` from a numeric key, returning the new value. */
  decrement(key: string, by?: number): Promise<number>
}

/** A stored entry: the value plus an absolute expiry in epoch ms (`null` means it never expires). */
interface Entry {
  value: unknown
  /** Absolute epoch-ms instant the entry expires at, or `null` for a forever entry. */
  expiresAt: number | null
}

/**
 * `ArrayStore` — the in-memory `Illuminate\Cache\ArrayStore` equivalent. Holds entries in a `Map`
 * with per-key absolute expiry computed from the injected clock; an entry whose `expiresAt` has
 * passed is treated as a miss (and pruned on access). Purely in-process and non-persistent, it is
 * the workhorse for tests and the array cache driver.
 */
export class ArrayStore implements Store {
  private readonly entries = new Map<string, Entry>()
  private readonly now: Clock

  /**
   * @param options Injects the clock; defaults to `Date.now` so production reads the wall clock
   *                while tests pass a controllable fake for deterministic expiry.
   */
  constructor(options: StoreOptions = {}) {
    this.now = options.now ?? Date.now
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const entry = this.entries.get(key)
    if (entry === undefined) return null
    if (this.isExpired(entry)) {
      this.entries.delete(key)
      return null
    }
    return entry.value as T
  }

  /** {@inheritDoc Store.put} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    this.entries.set(key, { value, expiresAt: this.expiryFor(ttlSeconds) })
    return true
  }

  /** {@inheritDoc Store.add} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    if (await this.has(key)) return false
    return this.put(key, value, ttlSeconds)
  }

  /** {@inheritDoc Store.forever} */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains value at call site; removing it loses type-safe writes
  async forever<T>(key: string, value: T): Promise<boolean> {
    this.entries.set(key, { value, expiresAt: null })
    return true
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    return this.entries.delete(key)
  }

  /** {@inheritDoc Store.flush} */
  async flush(): Promise<boolean> {
    this.entries.clear()
    return true
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    const entry = this.entries.get(key)
    if (entry === undefined) return false
    if (this.isExpired(entry)) {
      this.entries.delete(key)
      return false
    }
    return true
  }

  /** {@inheritDoc Store.increment} */
  async increment(key: string, by = 1): Promise<number> {
    const current = await this.get(key)
    const base = typeof current === 'number' ? current : 0
    const next = base + by
    // Preserve any existing expiry window rather than resetting it on each step.
    const entry = this.entries.get(key)
    const expiresAt = entry && !this.isExpired(entry) ? entry.expiresAt : null
    this.entries.set(key, { value: next, expiresAt })
    return next
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /** Whether an entry's absolute expiry has passed under the injected clock. */
  private isExpired(entry: Entry): boolean {
    return entry.expiresAt !== null && entry.expiresAt <= this.now()
  }

  /** Convert a TTL in seconds to an absolute epoch-ms expiry, or `null` when no TTL is given. */
  private expiryFor(ttlSeconds?: number): number | null {
    if (ttlSeconds === undefined) return null
    return this.now() + ttlSeconds * 1000
  }
}
