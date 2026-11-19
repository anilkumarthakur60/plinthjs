/**
 * The mutex behind {@link Event.withoutOverlapping} - the Plinth equivalent of the usual scheduling
 * `EventMutex` (whose default is `CacheEventMutex`). A
 * {@link LockStore} is the narrow contract the scheduler needs to stop a still-running task from
 * starting a second time: try to {@link LockStore.acquire} a named lock before running and
 * {@link LockStore.release} it afterwards. Swap in a cross-process implementation (Redis, a cache
 * store, …) to coordinate overlap across machines, exactly as most frameworks swap the cache-backed mutex.
 */

/**
 * `LockStore` - the overlap-prevention contract. {@link LockStore.acquire} returns `true` when the
 * caller now holds the lock and `false` when it is already held elsewhere; {@link LockStore.release}
 * frees it. Acquisition is synchronous so the runner can gate on it without an extra `await`.
 */
export interface LockStore {
  /**
   * Attempt to take the lock named `key`; `true` if acquired, `false` if it is already held.
   *
   * @param key        The lock name.
   * @param ttlSeconds Optional time-to-live, in seconds, after which a still-held lock is treated as
   *                   stale and may be re-acquired. Backs {@link Event.withoutOverlapping}'s
   *                   `expiresMinutes` (and {@link Event.onOneServer}), so a crashed run cannot wedge
   *                   the lock forever - the Plinth analogue of the usual mutex expiry. A store that
   *                   does not honour expiry may ignore it (the lock then lives until released).
   */
  acquire(key: string, ttlSeconds?: number): boolean
  /** Release the lock named `key`. A no-op if the lock is not currently held. */
  release(key: string): void
}

/**
 * `InMemoryLockStore` - the default, single-process {@link LockStore}. Holds the set of currently
 * locked keys in memory, so it prevents overlap within one running process only. Share one instance across a
 * {@link Schedule} so every event coordinates through the same set.
 */
export class InMemoryLockStore implements LockStore {
  /**
   * The currently-held locks, each mapped to the epoch-millisecond instant at which it expires
   * (`Number.POSITIVE_INFINITY` for a lock taken without a TTL). A key whose expiry has passed is
   * treated as free, so a crashed run that never released its lock no longer wedges it forever.
   */
  private readonly held = new Map<string, number>()

  /**
   * @param clock A `() => Date` seam supplying "now" for TTL expiry, defaulting to the wall clock.
   *              Inject a fake clock to exercise lock expiry deterministically, without real timers.
   */
  constructor(private readonly clock: () => Date = () => new Date()) {}

  /**
   * Take `key` if it is free (never held, or held by an entry whose TTL has already lapsed), in
   * which case it is recorded as held - for `ttlSeconds` seconds when given, otherwise indefinitely.
   * Returns whether it was acquired.
   */
  acquire(key: string, ttlSeconds?: number): boolean {
    const now = this.clock().getTime()
    const expiresAt = this.held.get(key)
    if (expiresAt !== undefined && expiresAt > now) {
      return false
    }
    this.held.set(
      key,
      ttlSeconds === undefined ? Number.POSITIVE_INFINITY : now + ttlSeconds * 1000,
    )
    return true
  }

  /** Drop `key` from the held set. */
  release(key: string): void {
    this.held.delete(key)
  }
}

/**
 * The store used when none is injected. A distinct subclass so the scheduler can tell an implicit
 * per-process default (which warns when paired with `onOneServer()`/`withoutOverlapping()`) from a
 * store the application chose on purpose.
 */
export class DefaultLockStore extends InMemoryLockStore {}
