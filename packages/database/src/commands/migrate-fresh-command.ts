/**
 * `MigrateFreshCommand`. Drops every table, then runs every
 * migration from scratch. The most destructive verb here: gated by
 * {@link MigrationCommand.confirmToProceed}.
 */
import { MigrationCommand } from './migration-command'

export class MigrateFreshCommand extends MigrationCommand {
  static override signature =
    'migrate:fresh {--path= : Folder to use instead of the default} {--seed : Seed the database afterwards} {--pretend : Print the SQL without running it} {--force : Do not ask first, and allow it in production}'
  static override description = 'Drop all tables and re-run all migrations'

  override async handle(): Promise<number> {
    if (!this.confirmToProceed('This will drop every table in the database.')) return 1

    const migrator = await this.newMigrator()
    if (!migrator) return 1

    const migrations = await this.resolveMigrations()
    const ran = await this.reportingQueries(() =>
      migrator.fresh(migrations, { pretend: this.isPretending() }),
    )

    if (!this.isPretending()) {
      if (ran.length === 0) {
        this.info('Database wiped; nothing to migrate.')
      } else {
        for (const name of ran) this.info(`Migrated: ${name}`)
      }
    }
    return this.seedIfAsked()
  }
}
