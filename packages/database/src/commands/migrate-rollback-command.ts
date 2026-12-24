/**
 * `MigrateRollbackCommand`. Rolls back the last batch by
 * default; `--step` counts individual migrations back instead (across batch boundaries), and
 * `--batch` targets one specific batch number - mirroring `Migrator::getMigrationsForRollback`.
 */
import { MigrationCommand } from './migration-command'

import type { RollbackOptions } from '../migrations'

export class MigrateRollbackCommand extends MigrationCommand {
  static override signature =
    'migrate:rollback {--step= : How many migrations} {--batch= : Roll back this batch} {--path= : Folder to use instead of the default} {--pretend : Print the SQL without running it}'
  static override description = 'Rollback the last database migration'

  override async handle(): Promise<number> {
    const migrator = await this.newMigrator()
    if (!migrator) return 1

    const migrations = await this.resolveMigrations()
    const options: RollbackOptions = { pretend: this.isPretending() }
    const step = this.option('step')
    const batch = this.option('batch')
    if (typeof step === 'string' && step !== '') options.step = Number(step)
    if (typeof batch === 'string' && batch !== '') options.batch = Number(batch)

    const rolledBack = await this.reportingQueries(() => migrator.rollback(migrations, options))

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
