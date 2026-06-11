/**
 * The `CacheManager` — the `Illuminate\Cache\CacheManager` equivalent. It resolves named cache
 * stores to {@link Repository} instances (building each on first use and caching it) and tracks a
 * default store, mirroring Laravel's `Cache::store('redis')` / `Cache::driver()` surface.
 *
 * Stores are defined by a registry of factories (`name -> () => Store`), the `config/cache.php`
 * `stores` array equivalent. The built-in `array` and `file` drivers are registered up front; an
 * application adds its own with {@link CacheManager.extend}. The injected clock and lock options are
 * forwarded to every {@link Repository} so expiry and lock timeouts stay deterministic.
 */

import { Repository } from './repository'
import { ArrayStore, FileStore } from './store'

import type { CacheEventDispatcher } from './events'
import type { RepositoryOptions } from './repository'
import type { Clock, Store } from './store'

/** Builds a {@link Store} for a named cache store on demand — the `config/cache.php` driver closure. */
export type StoreFactory = () => Store

/** Options for a {@link CacheManager}. Injects the clock/lock cadence and the store configuration. */
export interface CacheManagerOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. Forwarded everywhere. */
  now?: Clock
  /** Milliseconds to wait between blocking-lock retries. Forwarded to resolved repositories. */
  retryAfterMs?: number
  /** Async sleep used by blocking locks; injected so tests advance a fake clock. */
  sleep?: (ms: number) => Promise<void>
  /**
   * Optional dispatcher cache events are announced through; forwarded to every resolved
   * {@link Repository} with the store's configured name stamped on each event.
   */
  events?: CacheEventDispatcher
  /** The store name {@link CacheManager.store} resolves when called with no argument. */
  default?: string
  /** Directory the built-in `file` store writes under; required only if that store is resolved. */
  fileDirectory?: string
  /** Named store factories registered up front, alongside the built-in `array`/`file` drivers. */
  stores?: Record<string, StoreFactory>
}

/**
 * `CacheManager` — resolves and caches named cache stores, the `Illuminate\Cache\CacheManager`
 * equivalent. Application code asks for `store(name)`; the manager builds the backing {@link Store}
 * from the registered factory once, wraps it in a {@link Repository}, and reuses that repository
 * thereafter.
 */
export class CacheManager {
  private readonly defaultStore: string
  private readonly repositoryOptions: RepositoryOptions
  private readonly factories = new Map<string, StoreFactory>()
  private readonly resolved = new Map<string, Repository>()

  /**
   * @param options Injects the clock/lock cadence, the default store name (`'array'` when omitted),
   *                the `file` driver's directory, and any extra store factories.
   */
  constructor(options: CacheManagerOptions = {}) {
    this.defaultStore = options.default ?? 'array'
    this.repositoryOptions = {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.retryAfterMs === undefined ? {} : { retryAfterMs: options.retryAfterMs }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      ...(options.events === undefined ? {} : { events: options.events }),
    }
    const clockOptions = options.now === undefined ? {} : { now: options.now }
    this.factories.set('array', () => new ArrayStore(clockOptions))
    this.factories.set(
      'file',
      () => new FileStore({ ...clockOptions, directory: fileDir(options) }),
    )
    for (const [name, factory] of Object.entries(options.stores ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the store {@link CacheManager.store} returns when called with no argument. */
  getDefaultStore(): string {
    return this.defaultStore
  }

  /**
   * Register (or replace) a store factory under `driver` — the `Cache::extend` equivalent. Drops any
   * previously resolved repository for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(driver: string, factory: StoreFactory): this {
    this.factories.set(driver, factory)
    this.resolved.delete(driver)
    return this
  }

  /**
   * Resolve the store `name` (or the default store) to a {@link Repository}, building its backing
   * {@link Store} from the registered factory on first use and caching the repository — the
   * `Cache::store` equivalent. Throws when no factory is registered for the name.
   */
  store(name?: string): Repository {
    const resolvedName = name ?? this.defaultStore
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Cache store [${resolvedName}] is not defined.`)
    }
    const repository = new Repository(factory(), {
      ...this.repositoryOptions,
      storeName: resolvedName,
    })
    this.resolved.set(resolvedName, repository)
    return repository
  }

  /** Alias of {@link CacheManager.store} — the `Cache::driver` equivalent. */
  driver(name?: string): Repository {
    return this.store(name)
  }
}

/** The directory the built-in `file` store uses, erroring only when that store is actually resolved. */
function fileDir(options: CacheManagerOptions): string {
  if (options.fileDirectory === undefined) {
    throw new Error('Cache store [file] requires a `fileDirectory` option.')
  }
  return options.fileDirectory
}
