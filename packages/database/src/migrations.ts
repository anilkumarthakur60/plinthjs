/**
 * Migrations — the `Illuminate\Database\Migrations` equivalent. A {@link Migration} declares its
 * forward (`up`) and reverse (`down`) schema changes; the {@link Migrator} runs pending migrations
 * in order (each in a transaction), records them in a `migrations` table with a batch number, and
 * rolls back the most recent batch(es).
 */
import { Schema } from './schema'

import type { Connection } from './connection'

/**
 * A single migration (the `Illuminate\Database\Migrations\Migration` equivalent). Implement `up`
 * to apply the change and `down` to reverse it; both receive a {@link Schema} bound to the active
 * (transactional) connection.
 */
export abstract class Migration {
  abstract up(schema: Schema): Promise<void>
  abstract down(schema: Schema): Promise<void>
}

/** A migration paired with the unique name under which it is recorded. */
export interface MigrationEntry {
  name: string
  migration: Migration
}

/**
 * `Migrator` — runs and rolls back {@link Migration}s, tracking applied migrations in a
 * `migrations` table (the `Illuminate\Database\Migrations\Migrator` equivalent).
 */
export class Migrator {
  constructor(private readonly connection: Connection) {}

  /** Create the `migrations` bookkeeping table if it does not yet exist. */
  private async ensureMigrationsTable(): Promise<void> {
    const schema = new Schema(this.connection)
    if (!(await schema.hasTable('migrations'))) {
      await schema.create('migrations', (table) => {
        table.increments('id')
        table.string('name').unique()
        table.integer('batch')
      })
    }
  }

  /** The names of every migration already applied, in application order. */
  async ran(): Promise<string[]> {
    await this.ensureMigrationsTable()
    return this.connection.table('migrations').orderBy('batch').orderBy('id').pluck<string>('name')
  }

  /** The subset of `migrations` that have not yet been applied. */
  async pending(migrations: MigrationEntry[]): Promise<MigrationEntry[]> {
    const applied = new Set(await this.ran())
    return migrations.filter((entry) => !applied.has(entry.name))
  }

  /** The next batch number — one greater than the highest recorded batch (1 when empty). */
  private async nextBatchNumber(): Promise<number> {
    const max = await this.connection.table('migrations').max('batch')
    return max + 1
  }

  /**
   * Apply every pending migration in order, each inside its own transaction, recording it under
   * the next batch number. Returns the names actually run. The `migrate` command equivalent.
   */
  async run(migrations: MigrationEntry[]): Promise<string[]> {
    await this.ensureMigrationsTable()
    const pending = await this.pending(migrations)
    if (pending.length === 0) return []

    const batch = await this.nextBatchNumber()
    const ran: string[] = []
    for (const { name, migration } of pending) {
      await this.connection.transaction(async (tx) => {
        await migration.up(new Schema(tx))
        await tx.table('migrations').insert({ name, batch })
      })
      ran.push(name)
    }
    return ran
  }

  /**
   * Reverse the most recent `steps` batch(es) by calling each migration's `down` in reverse order
   * and removing its record. Returns the names rolled back. The `migrate:rollback` equivalent.
   */
  async rollback(migrations: MigrationEntry[], steps = 1): Promise<string[]> {
    await this.ensureMigrationsTable()
    const byName = new Map(migrations.map((entry) => [entry.name, entry.migration]))

    const batches = await this.connection
      .table('migrations')
      .distinct()
      .orderByDesc('batch')
      .limit(steps)
      .pluck<number>('batch')
    if (batches.length === 0) return []

    const rolledBack: string[] = []
    for (const batch of batches) {
      const names = await this.connection
        .table('migrations')
        .where('batch', batch)
        .orderByDesc('id')
        .pluck<string>('name')
      for (const name of names) {
        const migration = byName.get(name)
        if (!migration) continue
        await this.connection.transaction(async (tx) => {
          await migration.down(new Schema(tx))
          await tx.table('migrations').where('name', name).delete()
        })
        rolledBack.push(name)
      }
    }
    return rolledBack
  }

  /**
   * Roll back *every* applied migration, newest first, by calling each `down` and removing its
   * record. Returns the names rolled back in that order. The `migrate:reset` equivalent.
   */
  async reset(migrations: MigrationEntry[]): Promise<string[]> {
    await this.ensureMigrationsTable()
    const byName = new Map(migrations.map((entry) => [entry.name, entry.migration]))

    const names = await this.connection
      .table('migrations')
      .orderByDesc('batch')
      .orderByDesc('id')
      .pluck<string>('name')

    const rolledBack: string[] = []
    for (const name of names) {
      const migration = byName.get(name)
      if (!migration) continue
      await this.connection.transaction(async (tx) => {
        await migration.down(new Schema(tx))
        await tx.table('migrations').where('name', name).delete()
      })
      rolledBack.push(name)
    }
    return rolledBack
  }
}
