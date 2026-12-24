/**
 * `@plinthjs/database`'s console commands: `add migration`, `add seeder`, `db seed` and the
 * `db migrate` family. Built on `@plinthjs/console`'s `Command`/`GeneratorCommand`. The Kernel
 * constructs commands with a bare `new`, so register the ready-made classes from
 * {@link databaseCommands} (or {@link migrateCommands}/{@link seedCommands}), which bind the
 * connection for you.
 */
export { DatabaseCommand, type ConnectionSource } from './database-command'
export { DbSeedCommand } from './db-seed-command'
export {
  databaseCommands,
  inspectCommands,
  type DatabaseCommandsOptions,
  migrateCommands,
  seedCommands,
} from './factories'
export { guessTable, MakeMigrationCommand } from './make-migration-command'
export { DbQueryCommand, DbShowCommand, DbTableCommand, DbWipeCommand } from './inspect-commands'
export { MakeSeederCommand } from './make-seeder-command'
export { MigrationCommand } from './migration-command'
export { MigrateCommand } from './migrate-command'
export { MigrateFreshCommand } from './migrate-fresh-command'
export { MigrateRefreshCommand } from './migrate-refresh-command'
export { MigrateResetCommand } from './migrate-reset-command'
export { MigrateRollbackCommand } from './migrate-rollback-command'
export { MigrateStatusCommand } from './migrate-status-command'
