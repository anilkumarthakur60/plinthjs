/**
 * Cache contracts — the Laravel `Illuminate\Contracts\Cache` interfaces. {@link CacheStore} is the
 * lowest layer (the swappable backend: array, file, Redis); {@link CacheRepository} is the
 * user-facing superset that adds the ergonomic helpers (`remember`, `pull`, `has`) on top. Every
 * method is async so a store may be backed by I/O, and TTLs are expressed in **seconds** (Laravel's
 * unit). Values are generic over `unknown`.
 */

/**
 * The cache store — the `Illuminate\Contracts\Cache\Store` equivalent. The minimal persistence
 * surface every backend implements; the {@link CacheRepository} is layered over it.
 */
export interface CacheStore {
  /** Fetch a value by key, or `null` when missing/expired. The `get` equivalent. */
  get<T = unknown>(key: string): Promise<T | null>
  /** Store a value for `ttlSeconds` (or forever when omitted). The `put` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains the value at the call site; removing it loses type-safe writes
  put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean>
  /** Store a value that never expires. The `forever` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains the value at the call site; removing it loses type-safe writes
  forever<T>(key: string, value: T): Promise<boolean>
  /** Remove a key, returning whether it existed. The `forget` equivalent. */
  forget(key: string): Promise<boolean>
  /** Remove every key. The `flush` equivalent. */
  flush(): Promise<boolean>
}

/**
 * The cache repository — the `Illuminate\Contracts\Cache\Repository` equivalent and the `Cache`
 * facade surface. A superset of {@link CacheStore} adding the compute-on-miss `remember` family,
 * the read-and-delete `pull`, and existence/atomic-counter helpers.
 */
export interface CacheRepository extends CacheStore {
  /** Whether a live value exists for the key. The `has` equivalent. */
  has(key: string): Promise<boolean>
  /** Store only if absent, returning whether it was written. The `add` equivalent. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T constrains the value at the call site; removing it loses type-safe writes
  add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean>
  /** Atomically add `by` to a numeric key, returning the new value. The `increment` equivalent. */
  increment(key: string, by?: number): Promise<number>
  /** Atomically subtract `by` from a numeric key, returning the new value. The `decrement` equivalent. */
  decrement(key: string, by?: number): Promise<number>
  /** Fetch a value and remove it in one shot, or `null` when missing. The `pull` equivalent. */
  pull<T = unknown>(key: string): Promise<T | null>
  /** Return the cached value, or compute it via `callback`, store it for `ttlSeconds`, and return it. The `remember` equivalent. */
  remember<T>(key: string, ttlSeconds: number, callback: () => T | Promise<T>): Promise<T>
  /** Like {@link CacheRepository.remember} but stores the value forever. The `rememberForever` equivalent. */
  rememberForever<T>(key: string, callback: () => T | Promise<T>): Promise<T>
}
