/**
 * @mason/cache — the Laravel `Illuminate\Cache` equivalent.
 *
 * A swappable {@link Store} contract (with the in-memory {@link ArrayStore}), the user-facing
 * {@link Repository} that adds `remember`/`pull`/locks, and atomic {@link Lock}s ({@link ArrayLock})
 * with blocking acquisition. Everything that observes time takes an injected `now` clock, so expiry
 * and lock timeouts are deterministic in tests — nothing here reads the wall clock by surprise.
 */

import { Repository } from './repository'
import { ArrayStore } from './store'

import type { RepositoryOptions } from './repository'
import type { StoreOptions } from './store'

/** The Mason version this build of `cache` ships with. */
export const VERSION = '0.1.0'

/**
 * Convenience: a {@link Repository} backed by a fresh {@link ArrayStore}, sharing one injected
 * clock/options across both. The Laravel `Cache::store('array')` quick-start equivalent.
 */
export function arrayCache(options: StoreOptions & RepositoryOptions = {}): Repository {
  const store = new ArrayStore(options.now === undefined ? {} : { now: options.now })
  return new Repository(store, options)
}

export { ArrayLock, type ArrayLockOptions, type Lock, LockTimeoutError } from './lock'
export { Repository, type RepositoryOptions } from './repository'
export { ArrayStore, type Clock, type Store, type StoreOptions } from './store'
export { TaggedCache, TagSet } from './tagged'
