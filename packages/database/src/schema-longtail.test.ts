import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Blueprint, Schema, SchemaGrammar } from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('SchemaGrammar (SQLite) — long-tail column types', () => {
  const grammar = new SchemaGrammar()

  it('maps the new types onto SQLite affinities', () => {
    const blueprint = new Blueprint('t')
    blueprint.char('code', 4)
    blueprint.tinyText('a')
    blueprint.mediumText('b')
    blueprint.longText('c')
    blueprint.tinyInteger('d')
    blueprint.smallInteger('e')
    blueprint.mediumInteger('f')
    blueprint.unsignedTinyInteger('g')
    blueprint.unsignedBigInteger('h')
    blueprint.binary('blob')
    blueprint.year('y')
    blueprint.time('tm')
    blueprint.ipAddress()
    blueprint.macAddress()
    blueprint.ulid()
    blueprint.double('dbl')
    blueprint.unsignedDecimal('money')
    blueprint.jsonb('doc')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('"code" TEXT NOT NULL')
    expect(sql).toContain('"a" TEXT NOT NULL')
    expect(sql).toContain('"d" INTEGER NOT NULL')
    expect(sql).toContain('"g" INTEGER NOT NULL')
    expect(sql).toContain('"blob" BLOB NOT NULL')
    expect(sql).toContain('"y" INTEGER NOT NULL')
    expect(sql).toContain('"tm" TEXT NOT NULL')
    expect(sql).toContain('"ip_address" TEXT NOT NULL')
    expect(sql).toContain('"mac_address" TEXT NOT NULL')
    expect(sql).toContain('"ulid" TEXT NOT NULL')
    expect(sql).toContain('"dbl" REAL NOT NULL')
    expect(sql).toContain('"money" REAL NOT NULL')
    expect(sql).toContain('"doc" TEXT NOT NULL')
  })

  it('compiles enum as TEXT with a CHECK constraint, set as plain TEXT', () => {
    const blueprint = new Blueprint('posts')
    blueprint.enum('status', ['draft', 'published'])
    blueprint.set('flags', ['a', 'b'])
    const sql = grammar.compileCreate('posts', blueprint)
    expect(sql).toContain(`"status" TEXT NOT NULL CHECK ("status" in ('draft', 'published'))`)
    expect(sql).toContain('"flags" TEXT NOT NULL')
  })

  it('compiles softDeletes, rememberToken, morphs, and foreign id/ulid/uuid helpers', () => {
    const blueprint = new Blueprint('posts')
    blueprint.softDeletes()
    blueprint.rememberToken()
    blueprint.morphs('taggable')
    blueprint.foreignUuid('author_id')
    blueprint.foreignUlid('editor_id')
    const sql = grammar.compileCreate('posts', blueprint)
    expect(sql).toContain('"deleted_at" TEXT')
    expect(sql).toContain('"remember_token" TEXT')
    expect(sql).toContain('"taggable_type" TEXT NOT NULL')
    expect(sql).toContain('"taggable_id" INTEGER NOT NULL')
    expect(sql).toContain('"author_id" TEXT NOT NULL')
    expect(sql).toContain('"editor_id" TEXT NOT NULL')
    expect(grammar.compileIndexes('posts', blueprint)).toEqual([
      'CREATE INDEX "posts_taggable_type_taggable_id_index" ON "posts" ("taggable_type", "taggable_id")',
    ])
  })

  it('dateTimeTz/timestampTz/softDeletesTz alias their non-tz forms', () => {
    const blueprint = new Blueprint('t')
    blueprint.dateTimeTz('a')
    blueprint.timestampTz('b')
    blueprint.softDeletesTz()
    expect(grammar.compileCreate('t', blueprint)).toBe(
      'CREATE TABLE "t" ("a" TEXT NOT NULL, "b" TEXT NOT NULL, "deleted_at" TEXT)',
    )
  })

  it('useCurrent compiles a CURRENT_TIMESTAMP default; generated columns compile', () => {
    const blueprint = new Blueprint('t')
    blueprint.timestamp('created_at').useCurrent()
    blueprint.integer('total').storedAs('"a" + "b"')
    blueprint.integer('display').virtualAs('"a" * 2')
    const sql = grammar.compileCreate('t', blueprint)
    expect(sql).toContain('"created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP')
    expect(sql).toContain('"total" INTEGER NOT NULL GENERATED ALWAYS AS ("a" + "b") STORED')
    expect(sql).toContain('"display" INTEGER NOT NULL GENERATED ALWAYS AS ("a" * 2) VIRTUAL')
  })

  it('comment/after/first/charset/collation are no-ops on SQLite', () => {
    const blueprint = new Blueprint('t')
    blueprint.string('name').comment('the name').after('id').charset('utf8').collation('binary')
    expect(grammar.compileCreate('t', blueprint)).toBe('CREATE TABLE "t" ("name" TEXT NOT NULL)')
  })

  it('temporary() compiles CREATE TEMPORARY TABLE', () => {
    const blueprint = new Blueprint('t')
    blueprint.temporary()
    blueprint.id()
    expect(grammar.compileCreate('t', blueprint)).toContain('CREATE TEMPORARY TABLE "t"')
  })

  it('table-level indexes use the conventional default names; fullText/spatial throw on SQLite', () => {
    const blueprint = new Blueprint('users')
    blueprint.index(['a', 'b'])
    blueprint.unique('email')
    expect(grammar.compileIndexes('users', blueprint)).toEqual([
      'CREATE INDEX "users_a_b_index" ON "users" ("a", "b")',
      'CREATE UNIQUE INDEX "users_email_unique" ON "users" ("email")',
    ])

    const fullText = new Blueprint('users')
    fullText.fullText('bio')
    expect(() => grammar.compileIndexes('users', fullText)).toThrow(/FULLTEXT/)

    const spatial = new Blueprint('users')
    spatial.spatialIndex('location')
    expect(() => grammar.compileIndexes('users', spatial)).toThrow(/SPATIAL/)
  })

  it('column-level index() registers a default-named index', () => {
    const blueprint = new Blueprint('users')
    blueprint.string('email').index()
    blueprint.string('handle').index('custom_name')
    expect(grammar.compileIndexes('users', blueprint)).toEqual([
      'CREATE INDEX "users_email_index" ON "users" ("email")',
      'CREATE INDEX "custom_name" ON "users" ("handle")',
    ])
  })

  it('structural commands compile (and unsupported ones throw clearly)', () => {
    const blueprint = new Blueprint('users')
    blueprint.dropColumn(['a', 'b'])
    blueprint.renameColumn('old', 'new')
    blueprint.dropIndex('users_email_index')
    blueprint.dropUnique(['email'])
    expect(grammar.compileCommands('users', blueprint)).toEqual([
      'ALTER TABLE "users" DROP COLUMN "a"',
      'ALTER TABLE "users" DROP COLUMN "b"',
      'ALTER TABLE "users" RENAME COLUMN "old" TO "new"',
      'DROP INDEX "users_email_index"',
      'DROP INDEX "users_email_unique"',
    ])

    for (const setup of [
      (b: Blueprint) => b.dropPrimary(),
      (b: Blueprint) => b.dropForeign('users_user_id_foreign'),
      (b: Blueprint) => b.renameIndex('a', 'b'),
    ]) {
      const failing = new Blueprint('users')
      setup(failing)
      expect(() => grammar.compileCommands('users', failing)).toThrow(/SQLite cannot/)
    }
  })

  it('change() throws a clear error on SQLite', () => {
    const blueprint = new Blueprint('users')
    const column = blueprint.string('name').change()
    expect(() => grammar.compileChange('users', column)).toThrow(/SQLite cannot alter/)
  })

  it('foreignId().constrained() guesses the table and applies action shorthands', () => {
    const blueprint = new Blueprint('posts')
    blueprint.foreignId('user_id').constrained().cascadeOnDelete().cascadeOnUpdate()
    blueprint.foreignId('owner_id').constrained('people', 'uid').nullOnDelete()
    blueprint.foreignId('category_id').constrained().restrictOnDelete()
    const sql = grammar.compileCreate('posts', blueprint)
    expect(sql).toContain(
      'FOREIGN KEY("user_id") REFERENCES "users"("id") ON DELETE cascade ON UPDATE cascade',
    )
    expect(sql).toContain('FOREIGN KEY("owner_id") REFERENCES "people"("uid") ON DELETE set null')
    expect(sql).toContain(
      'FOREIGN KEY("category_id") REFERENCES "categories"("id") ON DELETE restrict',
    )
  })
})

describe('Schema long tail — execution against node:sqlite', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('creates tables using the new column types and enum CHECK enforcement', async () => {
    await schema.create('posts', (t) => {
      t.id()
      t.enum('status', ['draft', 'published'])
      t.unsignedSmallInteger('rank').default(0)
      t.ulidMorphs('taggable')
    })
    await db.table('posts').insert({
      status: 'draft',
      rank: 1,
      taggable_type: String.raw`App\Models\Post`,
      taggable_id: '01HZX5YBE0LE0Y6ZQW9XGJ7T4S',
    })
    expect(await db.table('posts').count()).toBe(1)
    await expect(
      db.table('posts').insert({
        status: 'bogus',
        rank: 1,
        taggable_type: 'x',
        taggable_id: 'y',
      }),
    ).rejects.toThrow(/CHECK/)
  })

  it('creates real indexes (verified via sqlite_master) and drops them', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('email')
      t.string('handle').index()
      t.unique('email')
    })
    const indexes = await db.select(`select "name" from "sqlite_master" where "type" = 'index'`)
    const names = indexes.map((r) => r['name'])
    expect(names).toContain('users_email_unique')
    expect(names).toContain('users_handle_index')

    await schema.table('users', (t) => t.dropIndex('users_handle_index'))
    const remaining = await db.select(`select "name" from "sqlite_master" where "type" = 'index'`)
    const after = remaining.map((r) => r['name'])
    expect(after).not.toContain('users_handle_index')
  })

  it('unique index enforces uniqueness at runtime', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('email')
      t.unique('email')
    })
    await db.table('users').insert({ email: 'a@b.com' })
    await expect(db.table('users').insert({ email: 'a@b.com' })).rejects.toThrow(/UNIQUE/i)
  })

  it('dropColumn and renameColumn alter a live table', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
      t.string('nickname').nullable()
    })
    await schema.table('users', (t) => {
      t.renameColumn('name', 'full_name')
      t.dropColumn('nickname')
    })
    expect(await schema.hasColumn('users', 'full_name')).toBe(true)
    expect(await schema.hasColumn('users', 'name')).toBe(false)
    expect(await schema.hasColumn('users', 'nickname')).toBe(false)
  })

  it('useCurrent provides a real default; generated columns compute', async () => {
    await schema.create('events', (t) => {
      t.id()
      t.string('label')
      t.timestamp('created_at').useCurrent()
      t.integer('a').default(2)
      t.integer('doubled').virtualAs('"a" * 2')
    })
    await db.statement(`insert into "events" ("label") values ('boot')`)
    const row = await db.table('events').sole()
    expect(typeof row['created_at']).toBe('string')
    expect((row['created_at'] as string).length).toBeGreaterThan(0)
    expect(row['doubled']).toBe(4)
  })

  it('temporary tables are real but vanish from sqlite_master', async () => {
    await schema.create('scratch', (t) => {
      t.temporary()
      t.id()
      t.string('note')
    })
    await db.table('scratch').insert({ note: 'hi' })
    expect(await db.table('scratch').count()).toBe(1)
    // Temporary tables live in sqlite_temp_master, not sqlite_master.
    expect(await schema.hasTable('scratch')).toBe(false)
  })

  it('change() surfaces the clear SQLite error through Schema.table', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
    })
    await expect(schema.table('users', (t) => t.string('name', 100).change())).rejects.toThrow(
      /SQLite cannot alter/,
    )
  })

  it('foreignId().constrained() enforces the constraint when FKs are on', async () => {
    await db.statement('PRAGMA foreign_keys = ON')
    await schema.create('users', (t) => t.id())
    await schema.create('posts', (t) => {
      t.id()
      t.foreignId('user_id').constrained().cascadeOnDelete()
    })
    await db.table('users').insert({})
    await db.table('posts').insert({ user_id: 1 })
    await expect(db.table('posts').insert({ user_id: 99 })).rejects.toThrow(/FOREIGN KEY/i)
    await db.table('users').where('id', 1).delete()
    expect(await db.table('posts').count()).toBe(0)
  })
})
