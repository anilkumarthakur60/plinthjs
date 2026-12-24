/**
 * Ready-to-register command classes. The console Kernel constructs commands with a bare `new`, so a
 * command cannot receive the database connection through a constructor. These factories return
 * subclasses that bind the connection (and default directories) themselves, so no subclassing is
 * needed in the application:
 *
 *   const kernel = createKernel(databaseCommands(() => app.make(DB)))
 */
import { DbSeedCommand } from './db-seed-command'
import { DbQueryCommand, DbShowCommand, DbTableCommand, DbWipeCommand } from './inspect-commands'
import { MakeMigrationCommand } from './make-migration-command'
import { MakeSeederCommand } from './make-seeder-command'
import { MigrateCommand } from './migrate-command'
import { MigrateFreshCommand } from './migrate-fresh-command'
import { MigrateRefreshCommand } from './migrate-refresh-command'
import { MigrateResetCommand } from './migrate-reset-command'
import { MigrateRollbackCommand } from './migrate-rollback-command'
import { MigrateStatusCommand } from './migrate-status-command'

import type { ConnectionSource } from './database-command'
import type { CommandClass } from '@plinthjs/console'

/** Options for {@link databaseCommands}, {@link migrateCommands} and {@link seedCommands}. */
export interface DatabaseCommandsOptions {
  /** The migrations directory used when `--path` is not given. Defaults to `database/migrations`. */
  migrationsPath?: string
  /** The seeders directory used when `--path` is not given. Defaults to `database/seeders`. */
  seedersPath?: string
  /** The table that records which migrations ran. Defaults to `migrations`. */
  migrationsTable?: string
}

/** What `configure` may call: every bindable command has a connection and a default directory. */
type Bindable = Pick<MigrateCommand, 'usingConnection' | 'usingPath' | 'usingTable'>

/**
 * Subclass `base`, running `configure` on every instance the Kernel builds (statics are inherited).
 * `base` is cast to a concrete command type only so the class expression type-checks.
 */
function bound(base: unknown, configure: (command: Bindable) => void): CommandClass {
  const Bound = class extends (base as typeof MigrateCommand) {
    constructor() {
      super()
      configure(this)
    }
  }
  return Bound
}

/**
 * `db migrate`, `db undo`, `db reset`, `db redo`, `db rebuild`,
 * `db status` and `add migration`, ready to register on a Kernel. `connection` may be the
 * connection itself or a function that returns it when a command runs (so it is only built when
 * used).
 */
export function migrateCommands(
  connection: ConnectionSource,
  options: DatabaseCommandsOptions = {},
): CommandClass[] {
  const migrationBases = [
    MigrateCommand,
    MigrateRollbackCommand,
    MigrateResetCommand,
    MigrateRefreshCommand,
    MigrateFreshCommand,
    MigrateStatusCommand,
  ]
  const commands = migrationBases.map((base) =>
    bound(base, (command) => {
      command.usingConnection(connection)
      if (options.migrationsPath !== undefined) command.usingPath(options.migrationsPath)
      if (options.migrationsTable !== undefined) command.usingTable(options.migrationsTable)
    }),
  )
  const make = options.migrationsPath
  commands.push(
    class extends MakeMigrationCommand {
      constructor() {
        super()
        if (make !== undefined) this.usingPath(make)
      }
    },
  )
  return commands
}

/** `db seed` and `add seeder`, ready to register on a Kernel. */
export function seedCommands(
  connection: ConnectionSource,
  options: DatabaseCommandsOptions = {},
): CommandClass[] {
  const seedersPath = options.seedersPath
  return [
    bound(DbSeedCommand, (command) => {
      command.usingConnection(connection)
      if (seedersPath !== undefined) command.usingPath(seedersPath)
    }),
    class extends MakeSeederCommand {
      constructor() {
        super()
        if (seedersPath !== undefined) this.usingPath(seedersPath)
      }
    },
  ]
}

/** `db tables`, `db describe` and `db empty`, ready to register on a Kernel. */
export function inspectCommands(connection: ConnectionSource): CommandClass[] {
  return [DbQueryCommand, DbShowCommand, DbTableCommand, DbWipeCommand].map((base) =>
    bound(base, (command) => {
      command.usingConnection(connection)
    }),
  )
}

/** Every packaged database command: {@link migrateCommands}, {@link seedCommands} and {@link inspectCommands}. */
export function databaseCommands(
  connection: ConnectionSource,
  options: DatabaseCommandsOptions = {},
): CommandClass[] {
  return [
    ...migrateCommands(connection, options),
    ...seedCommands(connection, options),
    ...inspectCommands(connection),
  ]
}
