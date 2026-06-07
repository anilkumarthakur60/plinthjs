/**
 * The mutex behind {@link Event.withoutOverlapping} — the Mason equivalent of Laravel's scheduling
 * `EventMutex` (`Illuminate\Console\Scheduling\EventMutex`, whose default is `CacheEventMutex`). A
 * {@link LockStore} is the narrow contract the scheduler needs to stop a still-running task from
 * starting a second time: try to {@link LockStore.acquire} a named lock before running and
 * {@link LockStore.release} it afterwards. Swap in a cross-process implementation (Redis, a cache
 * store, …) to coordinate overlap across machines, exactly as Laravel swaps the cache-backed mutex.
 */

/**
 * `LockStore` — the overlap-prevention contract. {@link LockStore.acquire} returns `true` when the
 * caller now holds the lock and `false` when it is already held elsewhere; {@link LockStore.release}
 * frees it. Acquisition is synchronous so the runner can gate on it without an extra `await`.
 */
export interface LockStore {
  /** Attempt to take the lock named `key`; `true` if acquired, `false` if it is already held. */
  acquire(key: string): boolean
  /** Release the lock named `key`. A no-op if the lock is not currently held. */
  release(key: string): void
}

/**
 * `InMemoryLockStore` — the default, single-process {@link LockStore}. Holds the set of currently
 * locked keys in memory, so it prevents overlap within one running process only (the analogue of
 * running Laravel's scheduler against the `array` cache driver). Share one instance across a
 * {@link Schedule} so every event coordinates through the same set.
 */
export class InMemoryLockStore implements LockStore {
  /** The set of currently-held lock keys. */
  private readonly held = new Set<string>()

  /** Take `key` if free, recording it as held; return whether it was acquired. */
  acquire(key: string): boolean {
    if (this.held.has(key)) {
      return false
    }
    this.held.add(key)
    return true
  }

  /** Drop `key` from the held set. */
  release(key: string): void {
    this.held.delete(key)
  }
}
