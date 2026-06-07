/**
 * `DatabaseManager` — resolves, caches, and tears down named {@link Connection}s.
 * The Laravel `Illuminate\Database\DatabaseManager` equivalent: `db.connection('sqlite')`,
 * lazy creation, a configurable default, and `purge`/`disconnect` lifecycle helpers.
 */
import { Connection } from './connection'
import { SqliteDriver } from './sqlite-driver'

import type { SqliteDriverOptions } from './sqlite-driver'

/**
 * Per-connection configuration. A discriminated union keyed on `driver` so additional drivers
 * (e.g. `postgres`, `mysql`) can be added as new members without breaking existing ones — the
 * Laravel `config('database.connections.*')` entry equivalent.
 */
export interface ConnectionConfig {
  driver: 'sqlite'
  filename?: string
}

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
   * Resolve a {@link Connection} by name, creating and caching it on first access. Uses the
   * default name when `name` is omitted. The Laravel `DB::connection($name)` equivalent.
   *
   * @throws if no configuration is registered under `name`.
   */
  connection(name?: string): Connection {
    const resolved = name ?? this.defaultName
    const cached = this.connections.get(resolved)
    if (cached) return cached

    const config = this.configs.get(resolved)
    if (!config) {
      throw new Error(
        `Database connection [${resolved}] is not configured. ` +
          `Known connections: ${this.connectionNames()}.`,
      )
    }

    const connection = this.makeConnection(config)
    this.connections.set(resolved, connection)
    return connection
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

  /** Build a fresh {@link Connection} for a config, dispatching on the driver discriminant. */
  private makeConnection(config: ConnectionConfig): Connection {
    switch (config.driver) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- extensible driver discriminant: `ConnectionConfig` is designed to grow (postgres/mysql); the switch + exhaustive `never` guards future members and untrusted runtime config.
      case 'sqlite': {
        // `exactOptionalPropertyTypes`: omit `filename` entirely when undefined so the driver's
        // `:memory:` default applies, rather than assigning `undefined` to the optional property.
        const options: SqliteDriverOptions =
          config.filename === undefined ? {} : { filename: config.filename }
        return new Connection(new SqliteDriver(options))
      }
      default: {
        // Exhaustiveness guard: every union member is handled above. If a new driver is added to
        // `ConnectionConfig` without a case here, this line becomes a compile error.
        const exhaustive: never = config.driver
        throw new Error(`Unsupported database driver [${String(exhaustive)}].`)
      }
    }
  }

  /** Comma-separated list of known connection names, for error messages. */
  private connectionNames(): string {
    const names = [...this.configs.keys()]
    return names.length > 0 ? names.join(', ') : '(none)'
  }
}

/**
 * Convenience factory for a {@link DatabaseManager}. The Laravel service-container binding
 * (`$app->singleton('db', ...)`) equivalent for ad-hoc use.
 */
export function createDatabaseManager(config: DatabaseManagerConfig = {}): DatabaseManager {
  return new DatabaseManager(config)
}
