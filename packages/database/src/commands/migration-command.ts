/**
 * `MigrationCommand` - the shared base `db migrate` and its relatives extend. On top of the connection
 * seam of {@link DatabaseCommand} it owns the migration set to run (loaded from disk by default,
 * swappable for tests) and the default migrations directory.
 */
import { loadMigrations, Migrator } from '../migrations'

import { DatabaseCommand } from './database-command'

import type { MigrationEntry } from '../migrations'

/** Transaction wrapping is plumbing, not part of the migration's own SQL. */
const TRANSACTION_CONTROL = /^(?:begin|commit|rollback|savepoint|release)\b/i

export abstract class MigrationCommand extends DatabaseCommand {
  private migrationEntries: MigrationEntry[] | undefined
  private defaultPath: string | undefined
  private ledgerTable: string | undefined

  /** Record migrations in this table instead of `migrations` (to share a database with another tool). */
  usingTable(table: string): this {
    this.ledgerTable = table
    return this
  }

  /** Set the migrations directory used when `--path` is not given. */
  usingPath(directory: string): this {
    this.defaultPath = directory
    return this
  }

  /**
   * Supply the migration set directly instead of loading it from disk - the seam tests use to
   * exercise a command without touching the filesystem or a TS-aware `import()`.
   */
  usingMigrations(entries: MigrationEntry[]): this {
    this.migrationEntries = entries
    return this
  }

  /** The migrations directory: `--path` when given, else the conventional default. */
  protected migrationsPath(): string {
    const custom = this.option('path')
    if (typeof custom === 'string' && custom !== '') return custom
    return this.defaultPath ?? 'database/migrations'
  }

  /** The migrations to operate on: the injected set if any, else loaded fresh from disk. */
  protected async resolveMigrations(): Promise<MigrationEntry[]> {
    if (this.migrationEntries) return this.migrationEntries
    return loadMigrations(this.migrationsPath())
  }

  /** Run `db seed` when `--seed` was passed, and return the exit code. */
  protected async seedIfAsked(): Promise<number> {
    if (this.option('seed') !== true || this.isPretending()) return 0
    return this.call('db seed', this.option('force') === true ? ['--force'] : [])
  }

  /** Whether `--pretend` was passed. */
  protected isPretending(): boolean {
    return this.option('pretend') === true
  }

  /** A {@link Migrator} bound to {@link requireConnection}'s connection, or `undefined` if unset. */
  protected async newMigrator(): Promise<Migrator | undefined> {
    const connection = await this.requireConnection()
    return connection
      ? new Migrator(connection, this.ledgerTable === undefined ? {} : { table: this.ledgerTable })
      : undefined
  }

  /**
   * Run `action`, and - when {@link isPretending} - print every SQL statement it issued instead of
   * having actually run any of it (the statements still flow through {@link Connection.listen},
   * `pretend`'s normal reporting channel; nothing here duplicates the pretending itself, which the
   * {@link Migrator} verbs already do internally).
   */
  protected async reportingQueries<T>(action: () => Promise<T>): Promise<T> {
    const connection = this.resolvedConnection
    if (!this.isPretending() || !connection) return action()
    const printed: string[] = []
    // Only recorded (pretended) statements: the ledger's real bookkeeping reads and its table
    // creation run outside the dry run and must not be listed as "would run".
    connection.listen((event) => {
      if (event.pretended === true && !TRANSACTION_CONTROL.test(event.sql)) printed.push(event.sql)
    })
    const result = await action()
    if (printed.length === 0) {
      this.info('Nothing to run.')
    } else {
      this.line('The following statements would run:')
      for (const sql of printed) this.line(`  ${sql}`)
    }
    return result
  }
}
