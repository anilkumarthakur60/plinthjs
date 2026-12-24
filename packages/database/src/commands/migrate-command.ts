/**
 * `MigrateCommand`.
 * Runs every pending migration; not destructive (it only ever adds tables/columns a migration's
 * `up()` declares), so unlike `fresh`/`reset`/`refresh` it needs no confirmation gate.
 */
import { MigrationCommand } from './migration-command'

export class MigrateCommand extends MigrationCommand {
  static override signature =
    'db migrate {--path= : Folder to use instead of the default} {--seed : Seed the database afterwards} {--pretend : Print the SQL without running it}'
  static override description = 'Run the database migrations'

  override async handle(): Promise<number> {
    const migrator = await this.newMigrator()
    if (!migrator) return 1

    const migrations = await this.resolveMigrations()
    const ran = await this.reportingQueries(() =>
      migrator.run(migrations, { pretend: this.isPretending() }),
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
