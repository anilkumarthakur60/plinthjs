/**
 * The `RedisManager` — the `Illuminate\Redis\RedisManager` equivalent. It resolves named Redis
 * connections to {@link RedisConnection} instances (building each on first use from its config and
 * caching it) and tracks a default connection, mirroring Laravel's `Redis::connection('cache')` /
 * `Redis::connection()` surface.
 *
 * Connections are described by a registry of configs (`name -> { host, port, … }`), the
 * `config/database.php` `redis` array equivalent. {@link RedisManager.extend} swaps in a bespoke
 * factory for a name (the `Redis::extend` hook), and resolving an unknown name throws — matching the
 * other Plinth managers (`CacheManager`, etc.).
 */

import { RedisConnection } from './connection'

import type { RedisConnectionConfig, SocketFactory } from './connection'

/** Builds a {@link RedisConnection} for a named connection on demand — the `Redis::extend` closure. */
export type ConnectionFactory = () => RedisConnection

/** Options for a {@link RedisManager}. The `config/database.php` `redis` block equivalent. */
export interface RedisManagerOptions {
  /** The connection name {@link RedisManager.connection} resolves when called with no argument. */
  default?: string
  /** Named connection configs, keyed by connection name (e.g. `default`, `cache`). */
  connections?: Record<string, RedisConnectionConfig>
  /** Socket factory forwarded to every config-built connection; injected by tests. */
  socketFactory?: SocketFactory
}

/**
 * `RedisManager` — resolves and caches named Redis connections, the `Illuminate\Redis\RedisManager`
 * equivalent. Application code asks for `connection(name)`; the manager builds the
 * {@link RedisConnection} from the registered config (or custom factory) once and reuses it
 * thereafter.
 */
export class RedisManager {
  private readonly defaultConnection: string
  private readonly socketFactory: SocketFactory | undefined
  private readonly configs = new Map<string, RedisConnectionConfig>()
  private readonly factories = new Map<string, ConnectionFactory>()
  private readonly resolved = new Map<string, RedisConnection>()

  /**
   * @param options The default connection name (`'default'` when omitted), the named connection
   *                configs, and the optional socket factory the tests inject.
   */
  constructor(options: RedisManagerOptions = {}) {
    this.defaultConnection = options.default ?? 'default'
    this.socketFactory = options.socketFactory
    for (const [name, config] of Object.entries(options.connections ?? {})) {
      this.configs.set(name, config)
    }
  }

  /** The name of the connection {@link RedisManager.connection} returns when called with no argument. */
  getDefaultConnection(): string {
    return this.defaultConnection
  }

  /**
   * Register (or replace) a connection factory under `name` — the `Redis::extend` equivalent. Drops
   * any previously resolved connection for that name so the next resolution rebuilds it. Returns
   * `this` for chaining.
   *
   * @param name The connection name to register.
   * @param factory Builds the {@link RedisConnection} on demand.
   */
  extend(name: string, factory: ConnectionFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the connection `name` (or the default) to a {@link RedisConnection}, building it from the
   * registered factory or config on first use and caching it — the `Redis::connection` equivalent.
   * Throws when neither a factory nor a config is registered for the name.
   *
   * @param name The connection name; the default connection when omitted.
   * @returns The cached {@link RedisConnection} for that name.
   */
  connection(name?: string): RedisConnection {
    const resolvedName = name ?? this.defaultConnection
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const connection = this.build(resolvedName)
    this.resolved.set(resolvedName, connection)
    return connection
  }

  /** Build a fresh connection for `name` from its custom factory, else its config, else throw. */
  private build(name: string): RedisConnection {
    const factory = this.factories.get(name)
    if (factory !== undefined) return factory()

    const config = this.configs.get(name)
    if (config === undefined) {
      throw new Error(`Redis connection [${name}] is not defined.`)
    }
    return new RedisConnection(
      this.socketFactory === undefined ? config : { ...config, socketFactory: this.socketFactory },
    )
  }

  /**
   * Disconnect and forget every resolved connection — useful between tests or on shutdown. Pending
   * commands on each are rejected. Unresolved (never-built) connections are unaffected.
   */
  disconnectAll(): void {
    for (const connection of this.resolved.values()) {
      connection.disconnect()
    }
    this.resolved.clear()
  }
}
