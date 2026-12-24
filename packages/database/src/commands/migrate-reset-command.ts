/**
 * `MigrateResetCommand`. Rolls back every applied migration.
 * Destructive: gated by {@link MigrationCommand.confirmToProceed}.
 */
import { MigrationCommand } from './migration-command'

export class MigrateResetCommand extends MigrationCommand {
  static override signature =
    'migrate:reset {--path= : Folder to use instead of the default} {--pretend : Print the SQL without running it} {--force : Do not ask first, and allow it in production}'
  static override description = 'Rollback all database migrations'

  override async handle(): Promise<number> {
    if (!this.confirmToProceed('This will roll back every applied migration.')) return 1

    const migrator = await this.newMigrator()
    if (!migrator) return 1

    const migrations = await this.resolveMigrations()
    const rolledBack = await this.reportingQueries(() =>
      migrator.reset(migrations, { pretend: this.isPretending() }),
    )

    if (!this.isPretending()) {
      if (rolledBack.length === 0) {
        this.info('Nothing to rollback.')
      } else {
        for (const name of rolledBack) this.info(`Rolled back: ${name}`)
      }
    }
    return 0
  }
}
