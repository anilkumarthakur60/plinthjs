import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Blueprint, Schema, SchemaGrammar } from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('SchemaGrammar — DDL compilation', () => {
  const grammar = new SchemaGrammar()

  it('compiles a create table with a primary key and columns', () => {
    const blueprint = new Blueprint('users')
    blueprint.id()
    blueprint.string('name')
    blueprint.string('email').unique()
    blueprint.boolean('active').default(true)
    blueprint.integer('age').nullable()
    expect(grammar.compileCreate('users', blueprint)).toBe(
      'CREATE TABLE "users" (' +
        '"id" INTEGER PRIMARY KEY AUTOINCREMENT, ' +
        '"name" TEXT NOT NULL, ' +
        '"email" TEXT NOT NULL UNIQUE, ' +
        '"active" INTEGER NOT NULL DEFAULT 1, ' +
        '"age" INTEGER)',
    )
  })

  it('compiles foreign keys', () => {
    const blueprint = new Blueprint('posts')
    blueprint.id()
    blueprint.foreignId('user_id')
    blueprint.foreign('user_id').references('id').on('users').onDelete('cascade')
    const sql = grammar.compileCreate('posts', blueprint)
    expect(sql).toContain('FOREIGN KEY("user_id") REFERENCES "users"("id") ON DELETE cascade')
  })

  it('compiles timestamps as nullable text columns', () => {
    const blueprint = new Blueprint('t')
    blueprint.timestamps()
    expect(grammar.compileCreate('t', blueprint)).toBe(
      'CREATE TABLE "t" ("created_at" TEXT, "updated_at" TEXT)',
    )
  })

  it('compiles drop and add-column', () => {
    expect(grammar.compileDropIfExists('users')).toBe('DROP TABLE IF EXISTS "users"')
    const blueprint = new Blueprint('users')
    blueprint.string('nickname').nullable()
    expect(grammar.compileAdd('users', blueprint)).toBe(
      'ALTER TABLE "users" ADD COLUMN "nickname" TEXT',
    )
  })
})

describe('Schema — execution against node:sqlite', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('creates a usable table', async () => {
    await schema.create('users', (table) => {
      table.id()
      table.string('name')
      table.integer('age').nullable()
    })
    await db.table('users').insert({ name: 'Ada', age: 36 })
    const rows = await db.table('users').get()
    expect(rows).toHaveLength(1)
    expect(rows[0]!['name']).toBe('Ada')
  })

  it('hasTable / hasColumn reflect reality', async () => {
    expect(await schema.hasTable('users')).toBe(false)
    await schema.create('users', (table) => {
      table.id()
      table.string('name')
    })
    expect(await schema.hasTable('users')).toBe(true)
    expect(await schema.hasColumn('users', 'name')).toBe(true)
    expect(await schema.hasColumn('users', 'missing')).toBe(false)
  })

  it('drop / dropIfExists', async () => {
    await schema.create('temp', (table) => table.id())
    expect(await schema.hasTable('temp')).toBe(true)
    await schema.drop('temp')
    expect(await schema.hasTable('temp')).toBe(false)
    await schema.dropIfExists('temp') // no throw on missing
  })

  it('createIfNotExists is idempotent', async () => {
    await schema.createIfNotExists('users', (table) => table.id())
    await schema.createIfNotExists('users', (table) => table.id())
    expect(await schema.hasTable('users')).toBe(true)
  })

  it('table() adds columns via ALTER TABLE', async () => {
    await schema.create('users', (table) => {
      table.id()
      table.string('name')
    })
    await schema.table('users', (table) => {
      table.string('nickname').nullable()
    })
    expect(await schema.hasColumn('users', 'nickname')).toBe(true)
  })

  it('enforces a default value', async () => {
    await schema.create('flags', (table) => {
      table.id()
      table.boolean('active').default(true)
    })
    await db.statement('insert into "flags" ("id") values (1)')
    const flag = await db.table('flags').first()
    expect(flag?.['active']).toBe(1)
  })
})
