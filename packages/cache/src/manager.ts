/**
 * The `CacheManager`. It resolves named cache
 * stores to {@link Repository} instances (building each on first use and caching it) and tracks a
 * default store, mirroring the conventional `Cache::store('redis')` / `Cache::driver()` surface.
 *
 * Stores are defined by a registry of factories (`name -> () => Store`), the equivalent of
 * a `stores` config entry. The built-in `array` and `file` drivers are registered up front; an
 * application adds its own with {@link CacheManager.extend}. The injected clock and lock options are
 * forwarded to every {@link Repository} so expiry and lock timeouts stay deterministic.
 */

import { DatabaseStore } from './database-store'
import { DynamoDbHttpClient, DynamoDbStore } from './dynamodb-store'
import { CacheFailedOver } from './events'
import { FailoverStore } from './failover-store'
import { MemcachedStore } from './memcached-store'
import { MongoDbStore } from './mongodb-store'
import { NullStore } from './null-store'
import { RedisStore } from './redis-store'
import { Repository } from './repository'
import { ArrayStore, FileStore } from './store'

import type { CacheDatabase } from './database-store'
import type { DynamoDbClientLike } from './dynamodb-store'
import type { CacheEventDispatcher } from './events'
import type { MemcachedServer } from './memcached-store'
import type { MongoCollectionLike } from './mongodb-store'
import type { RedisClientLike } from './redis-store'
import type { RepositoryOptions } from './repository'
import type { Clock, Store } from './store'

/** Builds a {@link Store} for a named cache store on demand. */
export type StoreFactory = (config?: CacheStoreConfig) => Store

/**
 * One entry of the `stores` map in `config/cache.ts`. `driver` picks the implementation; the other
 * keys belong to it. Unknown keys are ignored, so a config can carry extras for custom drivers.
 */
export interface CacheStoreConfig {
  /** `array`, `file`, `null`, `redis`, `database`, `memcached`, `failover`, or a name given to {@link CacheManager.extend}. */
  driver: string
  /** Key prefix for `redis`, `database` and `memcached` stores. */
  prefix?: string
  /** `false` turns cache events off for this store. */
  events?: boolean
  /** `file`: directory the files live in. */
  path?: string
  /** `redis` and `database`: the connection name handed to the resolver. */
  connection?: string
  /** `database` and `dynamodb`: the table. Defaults to `cache`. */
  table?: string
  /** `dynamodb`: AWS credentials and endpoint (`key`, `secret`, `token`, `region`, `endpoint`), and the table. */
  key?: string
  secret?: string
  token?: string
  region?: string
  endpoint?: string
  /** `dynamodb`: attribute names (`key`, `value`, `expiration`). */
  attributes?: { key?: string; value?: string; expiration?: string }
  /** `mongodb`: the collection the documents live in. Defaults to `cache`. */
  collection?: string
  /** `memcached`: the servers. */
  servers?: MemcachedServer[]
  /** `failover`: store names tried in order. */
  stores?: string[]
  [key: string]: unknown
}

/** How the manager obtains the connections its `redis` and `database` stores need. */
export interface CacheConnectionResolvers {
  /** Returns the Redis client for a connection name (`undefined` = the default one). */
  redis?: (connection: string | undefined) => RedisClientLike
  /** Returns the database connection for a name (`undefined` = the default one). */
  database?: (connection: string | undefined) => CacheDatabase
  /** Returns the MongoDB collection for a connection name and the store's `collection` option. */
  mongodb?: (connection: string | undefined, collection: string) => MongoCollectionLike
  /** Returns the DynamoDB client for a store config. Without it, the built-in signed-HTTP client is used. */
  dynamodb?: (config: CacheStoreConfig) => DynamoDbClientLike
}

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
  /**
   * The `stores` map from `config/cache.ts`: each named store is built from its `driver`. A factory
   * registered under the same name in {@link CacheManagerOptions.stores} wins.
   */
  config?: Record<string, CacheStoreConfig>
  /** Supplies the Redis client and database connection that `redis` and `database` stores use. */
  connections?: CacheConnectionResolvers
}

/**
 * `CacheManager` - resolves and caches named cache stores, following the conventional design
 * equivalent. Application code asks for `store(name)`; the manager builds the backing {@link Store}
 * from the registered factory once, wraps it in a {@link Repository}, and reuses that repository
 * thereafter.
 */
export class CacheManager {
  private readonly defaultStore: string
  private readonly repositoryOptions: RepositoryOptions
  private readonly factories = new Map<string, StoreFactory>()
  private readonly builtins = new Map<string, StoreFactory>()
  private readonly resolved = new Map<string, Repository>()
  private readonly rawStores = new Map<string, Store>()
  private readonly config: Record<string, CacheStoreConfig>
  private readonly connections: CacheConnectionResolvers
  private readonly managerOptions: CacheManagerOptions

  /**
   * @param options Injects the clock/lock cadence, the default store name (`'array'` when omitted),
   *                the `file` driver's directory, and any extra store factories.
   */
  constructor(options: CacheManagerOptions = {}) {
    this.defaultStore = options.default ?? 'array'
    this.managerOptions = options
    this.config = options.config ?? {}
    this.connections = options.connections ?? {}
    this.repositoryOptions = {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.retryAfterMs === undefined ? {} : { retryAfterMs: options.retryAfterMs }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      ...(options.events === undefined ? {} : { events: options.events }),
    }
    const clockOptions = options.now === undefined ? {} : { now: options.now }
    this.builtins.set('array', () => new ArrayStore(clockOptions))
    this.builtins.set('file', () => new FileStore({ ...clockOptions, directory: fileDir(options) }))
    for (const [name, factory] of Object.entries(options.stores ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the store {@link CacheManager.store} returns when called with no argument. */
  getDefaultStore(): string {
    return this.defaultStore
  }

  /**
   * Register (or replace) a store factory under `driver` - the `Cache::extend` equivalent. Drops any
   * previously resolved repository for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(driver: string, factory: StoreFactory): this {
    this.factories.set(driver, factory)
    this.resolved.delete(driver)
    this.rawStores.delete(driver)
    return this
  }

  /**
   * Resolve the store `name` (or the default store) to a {@link Repository}, building its backing
   * {@link Store} from the registered factory on first use and caching the repository - the
   * `Cache::store` equivalent. Throws when no factory is registered for the name.
   */
  store(name?: string): Repository {
    const resolvedName = name ?? this.defaultStore
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const { events: _events, ...withoutEvents } = this.repositoryOptions
    const repository = new Repository(this.rawStore(resolvedName), {
      ...(this.config[resolvedName]?.events === false ? withoutEvents : this.repositoryOptions),
      storeName: resolvedName,
    })
    this.resolved.set(resolvedName, repository)
    return repository
  }

  /** The names of every store this manager can build (registered factories and configured stores). */
  storeNames(): string[] {
    return [
      ...new Set([...this.builtins.keys(), ...this.factories.keys(), ...Object.keys(this.config)]),
    ]
  }

  /** A memoizing view of a store (see {@link Repository.memo}) - the `Cache::memo` equivalent. */
  memo(name?: string): Repository {
    return this.store(name).memo()
  }

  /** The backing {@link Store} for a name, built once. */
  private rawStore(name: string): Store {
    const cached = this.rawStores.get(name)
    if (cached !== undefined) return cached
    const factory = this.factories.get(name)
    const config = this.config[name]
    let built: Store
    if (factory !== undefined) built = factory(config)
    else if (config === undefined) built = this.builtinStore(name)
    else built = this.fromConfig(name, config)
    this.rawStores.set(name, built)
    return built
  }

  /** The built-in `array` or `file` store for a name with no factory and no config entry. */
  private builtinStore(name: string): Store {
    const builtin = this.builtins.get(name)
    if (builtin === undefined) throw new Error(`Cache store [${name}] is not defined.`)
    return builtin()
  }

  private fromConfig(name: string, config: CacheStoreConfig): Store {
    const clock = this.managerOptions.now === undefined ? {} : { now: this.managerOptions.now }
    const prefix = config.prefix === undefined ? {} : { prefix: config.prefix }
    switch (config.driver) {
      case 'array': {
        return new ArrayStore(clock)
      }
      case 'null': {
        return new NullStore()
      }
      case 'file': {
        const directory = config.path ?? this.managerOptions.fileDirectory
        if (directory === undefined) throw new Error(`Cache store [${name}] requires a \`path\`.`)
        return new FileStore({ ...clock, directory })
      }
      case 'redis': {
        const resolve = this.connections.redis
        if (resolve === undefined) {
          throw new Error(
            `Cache store [${name}] needs \`connections.redis\` to be given to the manager.`,
          )
        }
        return new RedisStore(resolve(config.connection), prefix)
      }
      case 'database': {
        const resolve = this.connections.database
        if (resolve === undefined) {
          throw new Error(
            `Cache store [${name}] needs \`connections.database\` to be given to the manager.`,
          )
        }
        return new DatabaseStore(resolve(config.connection), {
          ...clock,
          ...prefix,
          ...(config.table === undefined ? {} : { table: config.table }),
        })
      }
      case 'mongodb': {
        const resolve = this.connections.mongodb
        if (resolve === undefined) {
          throw new Error(
            `Cache store [${name}] needs \`connections.mongodb\` to be given to the manager.`,
          )
        }
        return new MongoDbStore(resolve(config.connection, config.collection ?? 'cache'), {
          ...clock,
          ...prefix,
        })
      }
      case 'dynamodb': {
        let client = this.connections.dynamodb?.(config)
        if (client === undefined) {
          if (config.key === undefined || config.secret === undefined) {
            throw new Error(
              `Cache store [${name}] needs \`key\` and \`secret\` (or \`connections.dynamodb\`).`,
            )
          }
          client = new DynamoDbHttpClient({
            ...clock,
            key: config.key,
            secret: config.secret,
            ...(config.token === undefined ? {} : { token: config.token }),
            ...(config.region === undefined ? {} : { region: config.region }),
            ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint }),
          })
        }
        return new DynamoDbStore(client, {
          ...clock,
          ...prefix,
          ...(config.table === undefined ? {} : { table: config.table }),
          ...(config.attributes?.key === undefined ? {} : { keyAttribute: config.attributes.key }),
          ...(config.attributes?.value === undefined
            ? {}
            : { valueAttribute: config.attributes.value }),
          ...(config.attributes?.expiration === undefined
            ? {}
            : { expirationAttribute: config.attributes.expiration }),
        })
      }
      case 'memcached': {
        return new MemcachedStore({
          ...prefix,
          ...(config.servers === undefined ? {} : { servers: config.servers }),
        })
      }
      case 'failover': {
        const names = config.stores ?? []
        if (names.length === 0) throw new Error(`Cache store [${name}] needs a \`stores\` list.`)
        if (names.includes(name))
          throw new Error(`Cache store [${name}] cannot fail over to itself.`)
        const events = config.events === false ? undefined : this.managerOptions.events
        return new FailoverStore(() => names.map((each) => this.rawStore(each)), {
          onFailover: (error) => events?.dispatch(new CacheFailedOver(name, error)),
        })
      }
      default: {
        const custom = this.factories.get(config.driver)
        if (custom === undefined) {
          throw new Error(`Cache driver [${config.driver}] for store [${name}] is not supported.`)
        }
        return custom(config)
      }
    }
  }

  /** Alias of {@link CacheManager.store} - the `Cache::driver` equivalent. */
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
