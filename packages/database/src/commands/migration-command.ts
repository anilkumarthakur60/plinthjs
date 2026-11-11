/**
 * `MigrationCommand` - the shared base every `migrate:*` command extends. It owns the two seams a
 * migration command needs beyond a plain {@link Command}: a {@link Connection} to run against
 * (there is no ambient "current connection" in this package, so it must be injected - the
 * `usingFilesystem()` pattern {@link GeneratorCommand} already uses for its own seam) and the
 * migration set to run, loaded from disk by default but swappable for tests.
 */
import { Command } from '@plinthjs/console'

import { loadMigrations, Migrator } from '../migrations'

import type { Connection } from '../connection'
import type { MigrationEntry } from '../migrations'

export abstract class MigrationCommand extends Command {
  private connection: Connection | undefined
  private migrationEntries: MigrationEntry[] | undefined

  /**
   * Bind the connection this command runs against. Required before {@link handle} runs - commands
   * are constructed with a bare `new()` by the console {@link Kernel}, so there is no constructor
   * seam to inject through; a real application wires this up wherever it registers the command.
   */
  usingConnection(connection: Connection): this {
    this.connection = connection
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
    return typeof custom === 'string' && custom !== '' ? custom : 'database/migrations'
  }

  /** The migrations to operate on: the injected set if any, else loaded fresh from disk. */
  protected async resolveMigrations(): Promise<MigrationEntry[]> {
    if (this.migrationEntries) return this.migrationEntries
    return loadMigrations(this.migrationsPath())
  }

  /** Whether `--pretend` was passed. */
  protected isPretending(): boolean {
    return this.option('pretend') === true
  }

  /**
   * The bound {@link Connection}, or `undefined` (having already printed an error) when
   * {@link usingConnection} was never called. Every verb checks this before touching a
   * {@link Migrator} so the failure is a clean exit code instead of a thrown "cannot read
   * properties of undefined".
   */
  protected requireConnection(): Connection | undefined {
    if (!this.connection) {
      this.error(
        'No database connection is configured for this command - call usingConnection() before running it.',
      )
      return undefined
    }
    return this.connection
  }

  /** A {@link Migrator} bound to {@link requireConnection}'s connection, or `undefined` if unset. */
  protected newMigrator(): Migrator | undefined {
    const connection = this.requireConnection()
    return connection ? new Migrator(connection) : undefined
  }

  /**
   * Confirm before running a destructive verb (`fresh`/`reset`/`refresh`) - the `ConfirmableTrait`
   * equivalent, tightened for this port: it always asks (not only "in production", since a stray
   * `migrate:fresh` is destructive against any database), `--force` skips the prompt entirely, and
   * `NODE_ENV=production` refuses outright - no prompt at all - unless forced. That refusal is the
   * one the reference implementation's own `--force` flag exists for: someone, eventually, runs `migrate:fresh` against
   * production.
   */
  protected confirmToProceed(warning: string): boolean {
    if (this.option('force') === true) return true

    if (process.env['NODE_ENV'] === 'production') {
      this.error('Refusing to run a destructive migration command in production without --force.')
      return false
    }

    this.warn(warning)
    if (!this.confirm('Do you really wish to run this command?', false)) {
      this.warn('Command cancelled.')
      return false
    }
    return true
  }

  /**
   * Run `action`, and - when {@link isPretending} - print every SQL statement it issued instead of
   * having actually run any of it (the statements still flow through {@link Connection.listen},
   * `pretend`'s normal reporting channel; nothing here duplicates the pretending itself, which the
   * {@link Migrator} verbs already do internally).
   */
  protected async reportingQueries<T>(action: () => Promise<T>): Promise<T> {
    if (!this.isPretending() || !this.connection) return action()
    const printed: string[] = []
    this.connection.listen((event) => printed.push(event.sql))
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
