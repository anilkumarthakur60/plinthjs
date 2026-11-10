/**
 * `DatabaseManager` — resolves, caches, and tears down named {@link Connection}s.
 * The Laravel `Illuminate\Database\DatabaseManager` equivalent: `db.connection('sqlite')`,
 * lazy creation, a configurable default, `extend` for custom drivers, read/write splits, and
 * `purge`/`disconnect` lifecycle helpers.
 */
import { Connection } from './connection'
import { SqliteDriver } from './sqlite-driver'

import type { ConnectionOptions } from './connection'
import type { SqliteDriverOptions } from './sqlite-driver'

/**
 * Per-connection configuration. A discriminated union keyed on `driver` so additional drivers
 * (e.g. `postgres`, `mysql`) can be added as new members without breaking existing ones — the
 * Laravel `config('database.connections.*')` entry equivalent.
 *
 * Supply {@link read} and {@link write} to configure a read/write split: SELECTs run against the
 * read driver and writes against the write driver. Omit them for a single-driver connection (the
 * original behaviour), in which case {@link filename} configures the one driver.
 */
export interface ConnectionConfig {
  driver: 'sqlite'
  /** The file path for a single-driver connection. Ignored when {@link read}/{@link write} are set. */
  filename?: string
  /** Read-side driver options; pair with {@link write} to configure a read/write split. */
  read?: SqliteDriverOptions
  /** Write-side driver options; pair with {@link read} to configure a read/write split. */
  write?: SqliteDriverOptions
  /** When `true`, reads become sticky to the write driver after the first write. */
  sticky?: boolean
}

/**
 * Builds a {@link Connection} for a named connection on demand — the Laravel `Connection` resolver
 * registered via `DB::extend`. Receives the connection's {@link ConnectionConfig} when one is
 * registered, or `undefined` for a purely factory-defined connection.
 */
export type ConnectionFactory = (config: ConnectionConfig | undefined) => Connection

/** Options for constructing a {@link DatabaseManager} — the `database.php` config equivalent. */
export interface DatabaseManagerConfig {
  /** Name of the connection used when {@link DatabaseManager.connection} is called without one. */
  default?: string
  /** The named connection configurations, keyed by name. */
  connections?: Record<string, ConnectionConfig>
}

/** The default connection name used when none is configured — Laravel's `'default'` equivalent. */
const DEFAULT_CONNECTION_NAME = 'default'

/**
 * Manages a pool of named database {@link Connection}s, creating them lazily on first use and
 * caching them thereafter. The Laravel `Illuminate\Database\DatabaseManager` equivalent.
 */
export class DatabaseManager {
  private readonly configs = new Map<string, ConnectionConfig>()
  private readonly factories = new Map<string, ConnectionFactory>()
  private readonly connections = new Map<string, Connection>()
  private defaultName: string

  constructor(config: DatabaseManagerConfig = {}) {
    this.defaultName = config.default ?? DEFAULT_CONNECTION_NAME
    if (config.connections) {
      for (const [name, cfg] of Object.entries(config.connections)) {
        this.configs.set(name, cfg)
      }
    }
  }

  /**
   * Resolve a {@link Connection} by name, creating and caching it on first access. A factory
   * registered via {@link extend} wins over config-based construction. Uses the default name when
   * `name` is omitted. The Laravel `DB::connection($name)` equivalent.
   *
   * @throws if neither a configuration nor a factory is registered under `name`.
   */
  connection(name?: string): Connection {
    const resolved = name ?? this.defaultName
    const cached = this.connections.get(resolved)
    if (cached) return cached

    const connection = this.makeConnection(resolved)
    this.connections.set(resolved, connection)
    return connection
  }

  /**
   * Register a custom {@link ConnectionFactory} under `name` — the Laravel `DB::extend` equivalent.
   * Lets an application wire a driver Plinth does not build in (Postgres/MySQL/a fake) by returning a
   * {@link Connection} from arbitrary {@link Driver}s. Drops any cached connection for that name so
   * the next resolve rebuilds it. Returns `this`.
   */
  extend(name: string, factory: ConnectionFactory): this {
    this.factories.set(name, factory)
    this.connections.delete(name)
    return this
  }

  /**
   * Register a connection configuration under `name`. The Laravel
   * `DatabaseManager::addConnection` equivalent. Does not eagerly open the connection.
   */
  addConnection(name: string, config: ConnectionConfig): this {
    this.configs.set(name, config)
    return this
  }

  /** Set the default connection name. The Laravel `DB::setDefaultConnection` equivalent. */
  setDefault(name: string): this {
    this.defaultName = name
    return this
  }

  /** Get the default connection name. The Laravel `DB::getDefaultConnection` equivalent. */
  getDefaultName(): string {
    return this.defaultName
  }

  /**
   * Close (if open) and drop a connection from the cache so the next resolve rebuilds it. Uses the
   * default name when omitted. The Laravel `DatabaseManager::purge` equivalent.
   */
  async purge(name?: string): Promise<void> {
    const resolved = name ?? this.defaultName
    const connection = this.connections.get(resolved)
    this.connections.delete(resolved)
    if (connection) {
      await connection.close()
    }
  }

  /**
   * Close every open connection and clear the cache. The Laravel `DatabaseManager` teardown
   * (looping `disconnect`) equivalent.
   */
  async disconnectAll(): Promise<void> {
    const open = [...this.connections.values()]
    this.connections.clear()
    await Promise.all(open.map((connection) => connection.close()))
  }

  /** Build a fresh {@link Connection} for `name`: a registered factory first, then config. */
  private makeConnection(name: string): Connection {
    const factory = this.factories.get(name)
    if (factory) {
      return factory(this.configs.get(name))
    }

    const config = this.configs.get(name)
    if (!config) {
      throw new Error(
        `Database connection [${name}] is not configured. ` +
          `Known connections: ${this.connectionNames()}.`,
      )
    }
    return this.makeFromConfig(config)
  }

  /** Build a {@link Connection} from a {@link ConnectionConfig}, dispatching on the driver. */
  private makeFromConfig(config: ConnectionConfig): Connection {
    switch (config.driver) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- extensible driver discriminant: `ConnectionConfig` is designed to grow (postgres/mysql); the switch + exhaustive `never` guards future members and untrusted runtime config.
      case 'sqlite': {
        return this.makeSqliteConnection(config)
      }
      default: {
        // Exhaustiveness guard: every union member is handled above. If a new driver is added to
        // `ConnectionConfig` without a case here, this line becomes a compile error.
        const exhaustive: never = config.driver
        throw new Error(`Unsupported database driver [${String(exhaustive)}].`)
      }
    }
  }

  /** Build a SQLite {@link Connection}, honouring an optional read/write split and sticky flag. */
  private makeSqliteConnection(config: ConnectionConfig): Connection {
    // A read/write split needs both sides configured; one alone falls through to the single driver.
    if (config.read !== undefined && config.write !== undefined) {
      const options: ConnectionOptions = {
        read: new SqliteDriver(config.read),
        ...(config.sticky === undefined ? {} : { sticky: config.sticky }),
      }
      return new Connection(new SqliteDriver(config.write), options)
    }

    // `exactOptionalPropertyTypes`: omit `filename` entirely when undefined so the driver's
    // `:memory:` default applies, rather than assigning `undefined` to the optional property.
    const driverOptions: SqliteDriverOptions =
      config.filename === undefined ? {} : { filename: config.filename }
    if (config.sticky === undefined) {
      return new Connection(new SqliteDriver(driverOptions))
    }
    return new Connection(new SqliteDriver(driverOptions), { sticky: config.sticky })
  }

  /** Comma-separated list of known connection names (configs and factories), for error messages. */
  private connectionNames(): string {
    const names = new Set([...this.configs.keys(), ...this.factories.keys()])
    return names.size > 0 ? [...names].join(', ') : '(none)'
  }
}

/**
 * Convenience factory for a {@link DatabaseManager}. The Laravel service-container binding
 * (`$app->singleton('db', ...)`) equivalent for ad-hoc use.
 */
export function createDatabaseManager(config: DatabaseManagerConfig = {}): DatabaseManager {
  return new DatabaseManager(config)
}
