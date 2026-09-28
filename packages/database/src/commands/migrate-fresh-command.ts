/**
 * `MigrateFreshCommand` — the `migrate:fresh` equivalent
 * (`Illuminate\Database\Console\Migrations\FreshCommand`). Drops every table, then runs every
 * migration from scratch. The most destructive verb here: gated by
 * {@link MigrationCommand.confirmToProceed}.
 */
import { MigrationCommand } from './migration-command'

export class MigrateFreshCommand extends MigrationCommand {
  static override signature = 'migrate:fresh {--path=} {--pretend} {--force}'
  static override description = 'Drop all tables and re-run all migrations'

  override async handle(): Promise<number> {
    if (!this.confirmToProceed('This will drop every table in the database.')) return 1

    const migrator = this.newMigrator()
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
    return 0
  }
}
