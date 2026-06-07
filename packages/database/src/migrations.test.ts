import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Migration, Migrator } from './migrations'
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
