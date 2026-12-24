/**
 * `MigrateStatusCommand`. Lists every migration with its batch
 * and whether it has run. Read-only: no confirmation gate.
 */
import { MigrationCommand } from './migration-command'

export class MigrateStatusCommand extends MigrationCommand {
  static override signature = 'migrate:status {--path= : Folder to use instead of the default}'
  static override description = 'Show the status of each migration'

  override async handle(): Promise<number> {
    const migrator = await this.newMigrator()
    if (!migrator) return 1

    const migrations = await this.resolveMigrations()
    const statuses = await migrator.status(migrations)

    if (statuses.length === 0) {
      this.info('No migrations found.')
      return 0
    }

    this.table(
      ['Migration', 'Batch / Status'],
      statuses.map((status) => [
        status.name,
        status.ran ? `[${String(status.batch)}] Ran` : 'Pending',
      ]),
    )
    return 0
  }
}
