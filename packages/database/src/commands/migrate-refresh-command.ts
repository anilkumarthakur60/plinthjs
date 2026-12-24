/**
 * `MigrateRefreshCommand`. Rolls back (every migration, or just
 * `--step` of them) and re-runs. Destructive: gated by {@link MigrationCommand.confirmToProceed}.
 */
import { MigrationCommand } from './migration-command'

export class MigrateRefreshCommand extends MigrationCommand {
  static override signature =
    'migrate:refresh {--step= : How many migrations} {--path= : Folder to use instead of the default} {--seed : Seed the database afterwards} {--pretend : Print the SQL without running it} {--force : Do not ask first, and allow it in production}'
  static override description = 'Reset and re-run all migrations'

  override async handle(): Promise<number> {
    if (!this.confirmToProceed('This will roll back and re-run every migration.')) return 1

    const migrator = await this.newMigrator()
    if (!migrator) return 1

    const migrations = await this.resolveMigrations()
    const stepOption = this.option('step')
    const step = typeof stepOption === 'string' && stepOption !== '' ? Number(stepOption) : 0

    const ran = await this.reportingQueries(() =>
      migrator.refresh(migrations, { step, pretend: this.isPretending() }),
    )

    if (!this.isPretending()) {
      if (ran.length === 0) {
        this.info('Nothing to migrate.')
      } else {
        for (const name of ran) this.info(`Migrated: ${name}`)
      }
    }
    return this.seedIfAsked()
  }
}
