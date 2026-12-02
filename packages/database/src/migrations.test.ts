import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Migration, MigrationsTableError, Migrator } from './migrations'
import { Schema } from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'
import type { MigrationEntry } from './migrations'

class CreateUsers extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('users', (table) => {
      table.id()
      table.string('name')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('users')
  }
}

class CreatePosts extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('posts', (table) => {
      table.id()
      table.string('title')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('posts')
  }
}

describe('Migrator', () => {
  let db: Connection
  let schema: Schema
  let migrator: Migrator
  const users: MigrationEntry = { name: 'create_users', migration: new CreateUsers() }
  const posts: MigrationEntry = { name: 'create_posts', migration: new CreatePosts() }

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
    migrator = new Migrator(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('runs pending migrations and is idempotent', async () => {
    expect(await migrator.run([users])).toEqual(['create_users'])
    expect(await schema.hasTable('users')).toBe(true)
    expect(await migrator.run([users])).toEqual([]) // nothing pending the second time
  })

  it('records ran migrations and computes pending', async () => {
    await migrator.run([users])
    expect(await migrator.ran()).toEqual(['create_users'])
    const pending = await migrator.pending([users, posts])
    expect(pending.map((p) => p.name)).toEqual(['create_posts'])
  })

  it('applies only new migrations on a subsequent run, in a new batch', async () => {
    await migrator.run([users]) // batch 1
    expect(await migrator.run([users, posts])).toEqual(['create_posts']) // batch 2
    expect(await migrator.ran()).toEqual(['create_users', 'create_posts'])
  })

  it('rolls back the most recent batch only', async () => {
    await migrator.run([users]) // batch 1
    await migrator.run([users, posts]) // batch 2 (posts)

    expect(await migrator.rollback([users, posts], 1)).toEqual(['create_posts'])
    expect(await schema.hasTable('posts')).toBe(false)
    expect(await schema.hasTable('users')).toBe(true)

    expect(await migrator.rollback([users, posts], 1)).toEqual(['create_users'])
    expect(await schema.hasTable('users')).toBe(false)
  })

  it('rollback on an empty ledger is a no-op', async () => {
    expect(await migrator.rollback([users], 1)).toEqual([])
  })
})

/** A database whose `migrations` table has the shape another framework uses: migration, not name. */
async function sharedDatabase(): Promise<Connection> {
  const db = sqliteConnection()
  await db.statement(
    'create table migrations (id integer primary key, migration text, batch integer)',
  )
  await db.table('migrations').insert({ migration: '2020_01_01_000000_create_accounts', batch: 1 })
  return db
}

describe('a migrations table that another tool created', () => {
  const users: MigrationEntry = { name: 'create_users', migration: new CreateUsers() }

  it('fails with an explanation instead of a SQL error, for every operation that reads the ledger', async () => {
    const db = await sharedDatabase()
    const migrator = new Migrator(db)
    for (const operation of [
      () => migrator.run([users]),
      () => migrator.rollback([users]),
      () => migrator.rollback([users], { step: 5 }),
      () => migrator.status([users]),
      () => migrator.ran(),
    ]) {
      const failure = await operation().catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(MigrationsTableError)
      expect((failure as MigrationsTableError).table).toBe('migrations')
      expect((failure as MigrationsTableError).missing).toEqual(['name'])
      expect((failure as Error).message).toContain('not created by Plinth')
      expect((failure as Error).message).toContain('DB_MIGRATIONS_TABLE')
      expect((failure as Error).message).toContain('No data has been changed')
    }
  })

  it("changes nothing in the other tool's table or database", async () => {
    const db = await sharedDatabase()
    await new Migrator(db).run([users]).catch(() => 'refused')
    expect(await new Schema(db).hasTable('users')).toBe(false)
    const rows = await db.table('migrations').get()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ migration: '2020_01_01_000000_create_accounts', batch: 1 })
  })

  it('can share the database by recording Plinth migrations in a table of its own', async () => {
    const db = await sharedDatabase()
    const migrator = new Migrator(db, { table: 'plinth_migrations' })
    expect(await migrator.run([users])).toEqual(['create_users'])
    expect(await migrator.ran()).toEqual(['create_users'])
    expect(await new Schema(db).hasTable('users')).toBe(true)
    // The other tool's table is exactly as it was.
    const foreign = await db.table('migrations').get()
    expect(foreign).toHaveLength(1)
    expect(await db.table('plinth_migrations').pluck('name')).toEqual(['create_users'])
    expect(await migrator.rollback([users])).toEqual(['create_users'])
  })

  it('creates the ledger with the name it was given when the database is empty', async () => {
    const db = sqliteConnection()
    await new Migrator(db, { table: 'plinth_migrations' }).run([users])
    expect(await new Schema(db).hasTable('plinth_migrations')).toBe(true)
    expect(await new Schema(db).hasTable('migrations')).toBe(false)
  })

  it('still works on an ordinary database, where the table is ours', async () => {
    const db = sqliteConnection()
    const migrator = new Migrator(db)
    await migrator.run([users])
    await expect(migrator.run([users])).resolves.toEqual([])
    expect(await migrator.status([users])).toEqual([{ name: 'create_users', batch: 1, ran: true }])
  })
})
