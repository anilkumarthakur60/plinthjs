/**
 * @plinthjs/cache — the Laravel `Illuminate\Cache` equivalent.
 *
 * A swappable {@link Store} contract (with the in-memory {@link ArrayStore}), the user-facing
 * {@link Repository} that adds `remember`/`pull`/locks, and atomic {@link Lock}s ({@link ArrayLock})
 * with blocking acquisition. Everything that observes time takes an injected `now` clock, so expiry
 * and lock timeouts are deterministic in tests — nothing here reads the wall clock by surprise.
 */

import { Repository } from './repository'
import { ArrayStore, FileStore } from './store'

import type { RepositoryOptions } from './repository'
import type { FileStoreOptions, StoreOptions } from './store'

/** The Plinth version this build of `cache` ships with. */
export const VERSION = '0.1.0'

/**
 * Convenience: a {@link Repository} backed by a fresh {@link ArrayStore}, sharing one injected
 * clock/options across both. The Laravel `Cache::store('array')` quick-start equivalent.
 */
export function arrayCache(options: StoreOptions & RepositoryOptions = {}): Repository {
  const store = new ArrayStore(options.now === undefined ? {} : { now: options.now })
  return new Repository(store, options)
}

/**
 * Convenience: a {@link Repository} backed by a fresh {@link FileStore} under `directory`, sharing
 * one injected clock/options across both. The Laravel `Cache::store('file')` quick-start equivalent.
 */
export function fileCache(options: FileStoreOptions & RepositoryOptions): Repository {
  const store = new FileStore(
    options.now === undefined
      ? { directory: options.directory }
      : { directory: options.directory, now: options.now },
  )
  return new Repository(store, options)
}

export {
  CacheEvent,
  type CacheEventDispatcher,
  CacheFlushed,
  CacheHit,
  CacheMissed,
  KeyForgotten,
  KeyWriteFailed,
  KeyWritten,
} from './events'
export { ArrayLock, type ArrayLockOptions, type Lock, LockTimeoutError } from './lock'
export { CacheManager, type CacheManagerOptions, type StoreFactory } from './manager'
export { Repository, type RepositoryOptions } from './repository'
export {
  ArrayStore,
  type Clock,
  FileStore,
  type FileStoreOptions,
  type Store,
  type StoreOptions,
} from './store'
export { TaggedCache, TagSet } from './tagged'
