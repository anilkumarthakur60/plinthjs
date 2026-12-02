/**
 * Migrations. A {@link Migration} declares its
 * forward (`up`) and reverse (`down`) schema changes; the {@link Migrator} runs pending migrations
 * in order (each in a transaction), records them in a `migrations` table with a batch number, and
 * rolls back the most recent batch(es) - plus the `migrate:refresh`/`migrate:fresh`/`migrate:status`
 * verbs and a `pretend` dry-run shared by every mutating one.
 */
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { Schema } from './schema'

import type { Connection } from './connection'

/**
 * A single migration. Implement `up`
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

/** Options shared by every verb that can dry-run instead of executing. */
export interface PretendOption {
  /**
   * Capture the SQL each affected migration would issue instead of running it - no row is written
   * or removed from the `migrations` ledger either. Backed by {@link Connection.pretend}; a caller
   * that wants the captured SQL text itself subscribes with {@link Connection.listen} before
   * calling, since every pretended statement still fires the usual query-executed event.
   */
  pretend?: boolean
}

/** {@link Migrator.run} options. */
export type RunOptions = PretendOption

/** {@link Migrator.rollback} options - the `migrate:rollback` command's `--step`/`--batch`. */
export interface RollbackOptions extends PretendOption {
  /**
   * Roll back this many individual migrations, most recent first across batch boundaries - the
   * `--step` equivalent. Takes priority over {@link batch} when both are set.
   */
  step?: number
  /** Roll back every migration in this specific batch number instead of counting back steps. */
  batch?: number
}

/** {@link Migrator.reset} options. */
export type ResetOptions = PretendOption

/** {@link Migrator.refresh} options - the `migrate:refresh` command's `--step`. */
export interface RefreshOptions extends PretendOption {
  /** Roll back only this many migrations then re-run them; `0` (the default) resets everything. */
  step?: number
}

/** {@link Migrator.fresh} options. */
export type FreshOptions = PretendOption

/** One migration's row in {@link Migrator.status} - the `migrate:status` table's equivalent. */
export interface MigrationStatusEntry {
  name: string
  /** The batch it ran under, or `null` when it has not run. */
  batch: number | null
  ran: boolean
}

/** Options for {@link Migrator}. */
export interface MigratorOptions {
  /**
   * The table that records which migrations ran. Defaults to `migrations`. Set it to share a
   * database with another tool that already owns a `migrations` table.
   */
  table?: string
}

/**
 * Thrown when the migrations table already exists but is not one this migrator created: another
 * application or tool that shares the database owns a table of the same name with a different
 * shape. Nothing has been changed when this is thrown.
 */
export class MigrationsTableError extends Error {
  constructor(
    readonly table: string,
    readonly missing: readonly string[],
  ) {
    super(
      `The "${table}" table already exists in this database but has no ${missing
        .map((column) => `"${column}"`)
        .join(' or ')} column, so it was not created by Plinth. ` +
        'It most likely belongs to another application that shares this database. ' +
        'Use a database of its own for this app (DB_DATABASE), or record Plinth migrations in a ' +
        'different table (DB_MIGRATIONS_TABLE, or the `table` option of Migrator). ' +
        'No data has been changed.',
    )
    this.name = 'MigrationsTableError'
  }
}

/**
 * `Migrator` - runs and rolls back {@link Migration}s, tracking applied migrations in a
 * ledger table (`migrations` unless {@link MigratorOptions.table} says otherwise).
 */
export class Migrator {
  private readonly table: string

  constructor(
    private readonly connection: Connection,
    options: MigratorOptions = {},
  ) {
    this.table = options.table ?? 'migrations'
  }

  /**
   * Create the ledger table if it does not yet exist; if it does, check that it is ours, so a
   * `migrations` table left by another tool fails with an explanation instead of a SQL error.
   */
  private async ensureMigrationsTable(): Promise<void> {
    const schema = new Schema(this.connection)
    if (await schema.hasTable(this.table)) {
      const missing: string[] = []
      for (const column of ['name', 'batch']) {
        if (!(await schema.hasColumn(this.table, column))) missing.push(column)
      }
      if (missing.length > 0) throw new MigrationsTableError(this.table, missing)
      return
    }
    await schema.create(this.table, (table) => {
      table.increments('id')
      table.string('name').unique()
      table.integer('batch')
    })
  }

  /** The names of every migration already applied, in application order. */
  async ran(): Promise<string[]> {
    await this.ensureMigrationsTable()
    return this.connection.table(this.table).orderBy('batch').orderBy('id').pluck<string>('name')
  }

  /** The subset of `migrations` that have not yet been applied. */
  async pending(migrations: MigrationEntry[]): Promise<MigrationEntry[]> {
    const applied = new Set(await this.ran())
    return migrations.filter((entry) => !applied.has(entry.name))
  }

  /**
   * Every migration's status: its recorded batch and whether it has run - the `migrate:status`
   * equivalent. Ordered exactly as `migrations` is given (the caller sorts by filename, i.e.
   * chronologically), not by ledger order, so an unrun migration still shows up in place.
   */
  async status(migrations: MigrationEntry[]): Promise<MigrationStatusEntry[]> {
    await this.ensureMigrationsTable()
    const rows = await this.connection.table(this.table).select('name', 'batch').get()
    const batches = new Map(rows.map((row) => [String(row['name']), Number(row['batch'])]))
    return migrations.map(({ name }) => ({
      name,
      batch: batches.get(name) ?? null,
      ran: batches.has(name),
    }))
  }

  /** The next batch number - one greater than the highest recorded batch (1 when empty). */
  private async nextBatchNumber(): Promise<number> {
    const max = await this.connection.table(this.table).max('batch')
    return max + 1
  }

  /**
   * Apply every pending migration in order, each inside its own transaction, recording it under
   * the next batch number. Returns the names actually run (or, under `pretend`, the names that
   * *would* run). The `migrate` command equivalent.
   */
  async run(migrations: MigrationEntry[], options: RunOptions = {}): Promise<string[]> {
    await this.ensureMigrationsTable()
    const pending = await this.pending(migrations)
    if (pending.length === 0) return []

    const batch = await this.nextBatchNumber()
    const ran: string[] = []
    const execute = async (): Promise<void> => {
      for (const { name, migration } of pending) {
        await this.connection.transaction(async (tx) => {
          await migration.up(new Schema(tx))
          // A dry run shows the migration's own SQL, not the ledger's bookkeeping.
          if (!options.pretend) await tx.table(this.table).insert({ name, batch })
        })
        ran.push(name)
      }
    }

    await (options.pretend ? this.connection.pretend(execute) : execute())
    return ran
  }

  /**
   * The migration names to roll back, most-recent-first - the `Migrator::getMigrationsForRollback`
   * equivalent. `options.step` wins when set (a row-count cut across batch boundaries); otherwise
   * an explicit `options.batch` rolls back that whole batch; with neither, only the single most
   * recent batch is returned (an empty ledger yields `[]`).
   */
  private async migrationsForRollback(options: RollbackOptions): Promise<string[]> {
    if (options.step !== undefined && options.step > 0) {
      return this.connection
        .table(this.table)
        .where('batch', '>=', 1)
        .orderByDesc('batch')
        .orderByDesc('name')
        .limit(options.step)
        .pluck<string>('name')
    }
    if (options.batch !== undefined && options.batch > 0) {
      return this.connection
        .table(this.table)
        .where('batch', options.batch)
        .orderByDesc('name')
        .pluck<string>('name')
    }
    const lastBatch = await this.connection.table(this.table).max('batch')
    if (!lastBatch) return []
    return this.connection
      .table(this.table)
      .where('batch', lastBatch)
      .orderByDesc('name')
      .pluck<string>('name')
  }

  /**
   * Reverse the most recent batch (or `steps` batches, or a specific `batch`) by calling each
   * migration's `down` in reverse order and removing its record. Returns the names rolled back.
   * The `migrate:rollback` equivalent.
   *
   * The second parameter also accepts a plain number - kept for the original `rollback(m, steps)`
   * call shape - meaning "roll back this many individual migrations", equivalent to
   * `{ step: steps }`.
   */
  async rollback(
    migrations: MigrationEntry[],
    stepsOrOptions: number | RollbackOptions = {},
  ): Promise<string[]> {
    const options: RollbackOptions =
      typeof stepsOrOptions === 'number' ? { step: stepsOrOptions } : stepsOrOptions

    await this.ensureMigrationsTable()
    const byName = new Map(migrations.map((entry) => [entry.name, entry.migration]))

    const targets = await this.migrationsForRollback(options)
    if (targets.length === 0) return []

    const rolledBack: string[] = []
    const execute = async (): Promise<void> => {
      for (const name of targets) {
        const migration = byName.get(name)
        if (!migration) continue
        await this.connection.transaction(async (tx) => {
          await migration.down(new Schema(tx))
          if (!options.pretend) await tx.table(this.table).where('name', name).delete()
        })
        rolledBack.push(name)
      }
    }

    await (options.pretend ? this.connection.pretend(execute) : execute())
    return rolledBack
  }

  /**
   * Roll back *every* applied migration, newest first, by calling each `down` and removing its
   * record. Returns the names rolled back in that order. The `migrate:reset` equivalent.
   */
  async reset(migrations: MigrationEntry[], options: ResetOptions = {}): Promise<string[]> {
    await this.ensureMigrationsTable()
    const byName = new Map(migrations.map((entry) => [entry.name, entry.migration]))

    const names = await this.connection
      .table(this.table)
      .orderByDesc('batch')
      .orderByDesc('id')
      .pluck<string>('name')
    if (names.length === 0) return []

    const rolledBack: string[] = []
    const execute = async (): Promise<void> => {
      for (const name of names) {
        const migration = byName.get(name)
        if (!migration) continue
        await this.connection.transaction(async (tx) => {
          await migration.down(new Schema(tx))
          if (!options.pretend) await tx.table(this.table).where('name', name).delete()
        })
        rolledBack.push(name)
      }
    }

    await (options.pretend ? this.connection.pretend(execute) : execute())
    return rolledBack
  }

  /**
   * Roll back then re-run: every migration when `step` is `0` (the default), or just the most
   * recent `step` migrations otherwise. Returns the names re-run. The `migrate:refresh` equivalent.
   */
  async refresh(migrations: MigrationEntry[], options: RefreshOptions = {}): Promise<string[]> {
    const { step = 0, pretend = false } = options
    await (step > 0
      ? this.rollback(migrations, { step, pretend })
      : this.reset(migrations, { pretend }))
    return this.run(migrations, { pretend })
  }

  /**
   * Drop every table, then run every migration from scratch (including recreating the `migrations`
   * ledger, which is itself among the dropped tables). Returns the names run. The `migrate:fresh`
   * equivalent.
   *
   * The table list is read once, for real, before any dropping - even under `pretend` - so a dry
   * run reports the tables that actually exist rather than nothing (a `pretend`-wrapped read would
   * otherwise come back empty, since {@link Connection.pretend} fakes every query inside it).
   *
   * Caveat for `pretend`: since the drop itself is faked, the real `migrations` ledger survives
   * untouched, so the trailing {@link run} still sees whatever had already run and only reports the
   * *incremental* migrations as pending - not literally every migration, the way a real `fresh`
   * would produce. Previewing the drop's SQL is exact; previewing the full post-fresh migration
   * list is not, and there is no honest way to get both without a real drop.
   */
  async fresh(migrations: MigrationEntry[], options: FreshOptions = {}): Promise<string[]> {
    const pretend = options.pretend ?? false
    const schema = new Schema(this.connection)
    const tables = await schema.getAllTables()

    if (tables.length > 0) {
      const drop = (): Promise<void> => schema.dropAllTables(tables)
      await (pretend ? this.connection.pretend(drop) : drop())
    }

    return this.run(migrations, { pretend })
  }
}

/**
 * Load every migration file in `directory`, sorted by filename - the
 * `Migrator::getMigrationFiles` equivalent. Each migration's conventional filename is prefixed
 * with a sortable `Y_MM_DD_HHmmss` timestamp (see `make:migration`), so filename order is
 * chronological; the name recorded in the `migrations` ledger is the filename without its
 * extension.
 *
 * Each file must `export default` a concrete {@link Migration} subclass (a constructor, not an
 * instance - the loader does `new`); this is a plain dynamic `import()`, so a `.ts` file only
 * loads under a TypeScript-aware runtime (e.g. `tsx`, `ts-node`, or Vitest's own transform) - a
 * compiled `.js` migration always works under plain Node. Missing `directory` yields `[]` rather
 * than throwing, matching a project with no migrations yet.
 */
export async function loadMigrations(directory: string): Promise<MigrationEntry[]> {
  let filenames: string[]
  try {
    filenames = await readdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }

  const files = filenames.filter((file) => file.endsWith('.ts') || file.endsWith('.js'))
  files.sort()
  const entries: MigrationEntry[] = []
  for (const file of files) {
    const name = file.replace(/\.(?:ts|js)$/, '')
    const moduleUrl = pathToFileURL(path.join(directory, file)).href
    const imported = (await import(moduleUrl)) as { default?: unknown }
    const MigrationClass = imported.default
    if (typeof MigrationClass !== 'function') {
      throw new TypeError(`Migration file "${file}" must have a default export.`)
    }
    const migration = new (MigrationClass as new () => Migration)()
    if (!(migration instanceof Migration)) {
      throw new TypeError(`Migration file "${file}"'s default export must extend Migration.`)
    }
    entries.push({ name, migration })
  }
  return entries
}
