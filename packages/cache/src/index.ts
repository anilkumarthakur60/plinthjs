/**
 * @plinthjs/cache.
 *
 * A swappable {@link Store} contract (with the in-memory {@link ArrayStore}), the user-facing
 * {@link Repository} that adds `remember`/`pull`/locks, and atomic {@link Lock}s ({@link ArrayLock})
 * with blocking acquisition. Everything that observes time takes an injected `now` clock, so expiry
 * and lock timeouts are deterministic in tests - nothing here reads the wall clock by surprise.
 */

import { Repository } from './repository'
import { ArrayStore, FileStore } from './store'

import type { RepositoryOptions } from './repository'
import type { FileStoreOptions, StoreOptions } from './store'

/** The Plinth version this build of `cache` ships with. */
export const VERSION = '0.1.0'

/**
 * Convenience: a {@link Repository} backed by a fresh {@link ArrayStore}, sharing one injected
 * clock/options across both.
 */
export function arrayCache(options: StoreOptions & RepositoryOptions = {}): Repository {
  const store = new ArrayStore(options.now === undefined ? {} : { now: options.now })
  return new Repository(store, options)
}

/**
 * Convenience: a {@link Repository} backed by a fresh {@link FileStore} under `directory`, sharing
 * one injected clock/options across both.
 */
export function fileCache(options: FileStoreOptions & RepositoryOptions): Repository {
  const store = new FileStore(
    options.now === undefined
      ? { directory: options.directory }
      : { directory: options.directory, now: options.now },
  )
  return new Repository(store, options)
}

export { cacheCommands } from './commands'
export {
  CacheEvent,
  type CacheEventDispatcher,
  CacheFailedOver,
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
export {
  DatabaseStore,
  type CacheDatabase,
  type CacheDatabaseBinding,
  type DatabaseStoreOptions,
} from './database-store'
export {
  DynamoDbError,
  DynamoDbHttpClient,
  type DynamoDbHttpClientOptions,
  type DynamoDbClientLike,
  DynamoDbStore,
  type DynamoDbStoreOptions,
} from './dynamodb-store'
export {
  MongoDbStore,
  type MongoCacheDocument,
  type MongoCollectionLike,
  type MongoDbStoreOptions,
} from './mongodb-store'
export { FailoverStore, type FailoverStoreOptions } from './failover-store'
export { ConcurrencyLimiter, LimiterTimeoutError } from './funnel'
export { MemcachedStore, type MemcachedServer, type MemcachedStoreOptions } from './memcached-store'
export { MemoStore } from './memo-store'
export { NullStore } from './null-store'
export {
  RedisStore,
  type RedisClientLike,
  type RedisSetOptions,
  type RedisStoreOptions,
} from './redis-store'
export { ArrayLock, type ArrayLockOptions, type Lock, LockTimeoutError } from './lock'
export {
  type CacheConnectionResolvers,
  CacheManager,
  type CacheManagerOptions,
  type CacheStoreConfig,
  type StoreFactory,
} from './manager'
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
