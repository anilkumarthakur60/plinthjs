/**
 * The reversing half of several composite `Blueprint` adders (`dropTimestamps`, `dropSoftDeletes`,
 * `dropRememberToken`, `dropMorphs`, `dropConstrainedForeignId`), `dropFullText`/`dropSpatialIndex`,
 * the helpers this port was missing
 * (`dropColumns`/`dropAllViews`/`hasView`/`getColumnListing`/`getColumnType`/`getIndexListing`,
 * `withoutForeignKeyConstraints`), and the `whenTable*` conditional guards.
 *
 * Compile-only assertions (no dialect but SQLite has a real driver here) go straight through a
 * grammar instance, matching `mariadb-schema.test.ts`'s style. The guards and
 * `withoutForeignKeyConstraints` run against the real `node:sqlite` driver - a round trip proves
 * far more than an asserted string, and `withoutForeignKeyConstraints`'s whole reason to exist
 * (deferring via `PRAGMA defer_foreign_keys` instead of the no-op `PRAGMA foreign_keys` mid
 * transaction) is only provable by actually running inside one.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  Blueprint,
  MySqlSchemaGrammar,
  PostgresSchemaGrammar,
  Schema,
  SchemaGrammar,
  SqliteSchemaGrammar,
  SqlServerSchemaGrammar,
} from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('Blueprint composite drop helpers - commands queued', () => {
  it('dropTimestamps/dropTimestampsTz queue a single dropColumn for both columns', () => {
    const a = new Blueprint('posts')
    a.dropTimestamps()
    expect(a.commands).toEqual([{ type: 'dropColumn', columns: ['created_at', 'updated_at'] }])

    const b = new Blueprint('posts')
    b.dropTimestampsTz()
    expect(b.commands).toEqual(a.commands)
  })

  it('dropSoftDeletes/dropSoftDeletesTz default to "deleted_at" but take an explicit column', () => {
    const a = new Blueprint('posts')
    a.dropSoftDeletes()
    expect(a.commands).toEqual([{ type: 'dropColumn', columns: ['deleted_at'] }])

    const b = new Blueprint('posts')
    b.dropSoftDeletesTz('removed_at')
    expect(b.commands).toEqual([{ type: 'dropColumn', columns: ['removed_at'] }])
  })

  it('dropRememberToken queues dropColumn("remember_token")', () => {
    const blueprint = new Blueprint('users')
    blueprint.dropRememberToken()
    expect(blueprint.commands).toEqual([{ type: 'dropColumn', columns: ['remember_token'] }])
  })

  it('dropMorphs drops the composite index before the two columns, using the default index name', () => {
    const blueprint = new Blueprint('posts')
    blueprint.dropMorphs('taggable')
    expect(blueprint.commands).toEqual([
      {
        type: 'dropIndex',
        name: 'posts_taggable_type_taggable_id_index',
        columns: ['taggable_type', 'taggable_id'],
      },
      { type: 'dropColumn', columns: ['taggable_type', 'taggable_id'] },
    ])
  })

  it('dropMorphs accepts an explicit index name', () => {
    const blueprint = new Blueprint('posts')
    blueprint.dropMorphs('taggable', 'custom_morph_index')
    expect(blueprint.commands[0]).toEqual({ type: 'dropIndex', name: 'custom_morph_index' })
  })

  it('dropConstrainedForeignId drops the foreign key before the column, in that order', () => {
    const blueprint = new Blueprint('posts')
    blueprint.dropConstrainedForeignId('user_id')
    expect(blueprint.commands).toEqual([
      { type: 'dropForeign', name: 'posts_user_id_foreign' },
      { type: 'dropColumn', columns: ['user_id'] },
    ])
  })

  it('dropFullText/dropSpatialIndex resolve a default name matching how fullText()/spatialIndex() name theirs', () => {
    // A string names the index directly (matching dropIndex/dropUnique/dropForeign); an array of
    // columns computes the same default name fullText()/spatialIndex() themselves would use.
    const created = new Blueprint('articles')
    created.fullText(['title', 'body'])
    created.spatialIndex(['location'])
    expect(created.indexes.map((i) => i.name)).toEqual([
      'articles_title_body_fulltext',
      'articles_location_spatialindex',
    ])

    const dropped = new Blueprint('articles')
    dropped.dropFullText(['title', 'body'])
    dropped.dropSpatialIndex(['location'])
    expect(dropped.commands).toEqual([
      { type: 'dropFullText', name: 'articles_title_body_fulltext' },
      { type: 'dropSpatialIndex', name: 'articles_location_spatialindex' },
    ])
  })
})

describe('compileCommands - exact SQL per dialect for the new composite drops', () => {
  it('SQLite: dropColumn-backed drops emit one ALTER TABLE ... DROP COLUMN per column', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.dropTimestamps()
    blueprint.dropRememberToken()
    expect(grammar.compileCommands('posts', blueprint)).toEqual([
      'ALTER TABLE "posts" DROP COLUMN "created_at"',
      'ALTER TABLE "posts" DROP COLUMN "updated_at"',
      'ALTER TABLE "posts" DROP COLUMN "remember_token"',
    ])
  })

  it('SQLite: dropMorphs drops the index natively, then both columns natively', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.dropMorphs('taggable')
    expect(grammar.compileCommands('posts', blueprint)).toEqual([
      'DROP INDEX "posts_taggable_type_taggable_id_index"',
      'ALTER TABLE "posts" DROP COLUMN "taggable_type"',
      'ALTER TABLE "posts" DROP COLUMN "taggable_id"',
    ])
  })

  it('SQLite: dropConstrainedForeignId throws on the foreign-key half, pointing at compileRebuild', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.dropConstrainedForeignId('user_id')
    expect(() => grammar.compileCommands('posts', blueprint)).toThrow(/compileRebuild/)
  })

  it('SQLite: dropFullText/dropSpatialIndex both throw - neither index kind can exist there', () => {
    const grammar = new SqliteSchemaGrammar()
    expect(() => grammar.compileCommand('articles', { type: 'dropFullText', name: 'x' })).toThrow(
      /FULLTEXT/,
    )
    expect(() =>
      grammar.compileCommand('articles', { type: 'dropSpatialIndex', name: 'x' }),
    ).toThrow(/SPATIAL/)
  })

  it('the base SchemaGrammar throws the same way (the SqliteSchemaGrammar delegates to it)', () => {
    const grammar = new SchemaGrammar()
    expect(() => grammar.compileCommand('articles', { type: 'dropFullText', name: 'x' })).toThrow(
      /FULLTEXT/,
    )
    expect(() =>
      grammar.compileCommand('articles', { type: 'dropSpatialIndex', name: 'x' }),
    ).toThrow(/SPATIAL/)
  })

  it('MySQL: dropConstrainedForeignId drops the constraint then the column, in that order', () => {
    const grammar = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.dropConstrainedForeignId('user_id')
    expect(grammar.compileCommands('posts', blueprint)).toEqual([
      'ALTER TABLE `posts` DROP FOREIGN KEY `posts_user_id_foreign`',
      'ALTER TABLE `posts` DROP COLUMN `user_id`',
    ])
  })

  it('MySQL: dropMorphs drops the composite index (ALTER TABLE ... DROP INDEX) then both columns', () => {
    const grammar = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.dropMorphs('taggable')
    expect(grammar.compileCommands('posts', blueprint)).toEqual([
      'ALTER TABLE `posts` DROP INDEX `posts_taggable_type_taggable_id_index`',
      'ALTER TABLE `posts` DROP COLUMN `taggable_type`',
      'ALTER TABLE `posts` DROP COLUMN `taggable_id`',
    ])
  })

  it('MySQL: dropFullText/dropSpatialIndex both compile to ALTER TABLE ... DROP INDEX', () => {
    const grammar = new MySqlSchemaGrammar()
    expect(
      grammar.compileCommand('articles', { type: 'dropFullText', name: 'articles_x' }),
    ).toEqual(['ALTER TABLE `articles` DROP INDEX `articles_x`'])
    expect(
      grammar.compileCommand('articles', { type: 'dropSpatialIndex', name: 'articles_y' }),
    ).toEqual(['ALTER TABLE `articles` DROP INDEX `articles_y`'])
  })

  it('Postgres: dropConstrainedForeignId drops the constraint then the column, in that order', () => {
    const grammar = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.dropConstrainedForeignId('user_id')
    expect(grammar.compileCommands('posts', blueprint)).toEqual([
      'ALTER TABLE "posts" DROP CONSTRAINT "posts_user_id_foreign"',
      'ALTER TABLE "posts" DROP COLUMN "user_id"',
    ])
  })

  it('Postgres: dropFullText/dropSpatialIndex both compile to a plain DROP INDEX', () => {
    const grammar = new PostgresSchemaGrammar()
    expect(
      grammar.compileCommand('articles', { type: 'dropFullText', name: 'articles_x' }),
    ).toEqual(['DROP INDEX "articles_x"'])
    expect(
      grammar.compileCommand('articles', { type: 'dropSpatialIndex', name: 'articles_y' }),
    ).toEqual(['DROP INDEX "articles_y"'])
  })

  it('SQL Server: dropConstrainedForeignId drops the constraint then the column, in that order', () => {
    const grammar = new SqlServerSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.dropConstrainedForeignId('user_id')
    expect(grammar.compileCommands('posts', blueprint)).toEqual([
      'ALTER TABLE [posts] DROP CONSTRAINT [posts_user_id_foreign]',
      "DECLARE @sql NVARCHAR(MAX) = ''; SELECT @sql += 'ALTER TABLE [posts] DROP CONSTRAINT ' + " +
        "OBJECT_NAME([default_object_id]) + ';' FROM sys.columns WHERE [object_id] = " +
        "OBJECT_ID(N'[posts]') AND [name] in ('user_id') AND [default_object_id] <> 0; EXEC(@sql)",
      'ALTER TABLE [posts] DROP COLUMN [user_id]',
    ])
  })

  it('SQL Server: dropSpatialIndex compiles to DROP INDEX ... ON ...; dropFullText refuses', () => {
    const grammar = new SqlServerSchemaGrammar()
    expect(
      grammar.compileCommand('articles', { type: 'dropSpatialIndex', name: 'articles_y' }),
    ).toEqual(['DROP INDEX [articles_y] ON [articles]'])
    expect(() =>
      grammar.compileCommand('articles', { type: 'dropFullText', name: 'articles_x' }),
    ).toThrow(/full-text catalog/)
  })
})

describe('Schema builder-level helpers - round trip against node:sqlite', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('getColumnListing/getColumnType/getIndexListing read back what create() declared', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
      t.string('email')
      // A table-level unique() (unlike the column-modifier `.unique()`, an inline constraint with
      // no tracked name) registers a real named index - the one this test reads back.
      t.unique('email')
    })

    expect(await schema.getColumnListing('users')).toEqual(['id', 'name', 'email'])
    expect(await schema.getColumnType('users', 'name')).toBe('VARCHAR')
    expect(await schema.getColumnType('users', 'id')).toBe('INTEGER')

    const indexes = await schema.getIndexListing('users')
    expect(indexes).toContain('primary')
    expect(indexes).toContain('users_email_unique')
  })

  it('getColumnType throws a clear error for a column that does not exist, matching the reference framework', async () => {
    await schema.create('users', (t) => t.id())
    await expect(schema.getColumnType('users', 'nope')).rejects.toThrow(
      `There is no column with name 'nope' on table 'users'.`,
    )
  })

  it('dropColumns drops several columns from a live table in one call', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
      t.string('bio').nullable()
      t.string('nickname').nullable()
    })

    await schema.dropColumns('users', ['bio', 'nickname'])

    expect(await schema.getColumnListing('users')).toEqual(['id', 'name'])
  })

  it('hasView finds a real view case-insensitively and misses one that does not exist', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
    })
    await db.statement('CREATE VIEW "user_names" AS SELECT "name" FROM "users"')

    expect(await schema.hasView('user_names')).toBe(true)
    expect(await schema.hasView('USER_NAMES')).toBe(true)
    expect(await schema.hasView('nonexistent')).toBe(false)
  })

  it('dropAllViews removes every view but leaves the tables behind', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
    })
    await db.statement('CREATE VIEW "v1" AS SELECT * FROM "users"')
    await db.statement('CREATE VIEW "v2" AS SELECT * FROM "users"')
    expect(await schema.getViews()).toHaveLength(2)

    await schema.dropAllViews()

    expect(await schema.getViews()).toHaveLength(0)
    expect(await schema.hasTable('users')).toBe(true)
  })

  it('the composite drop helpers actually remove their columns through Schema.table()', async () => {
    await schema.create('posts', (t) => {
      t.id()
      t.string('title')
      t.timestamps()
      t.softDeletes()
      t.rememberToken()
      t.morphs('taggable')
    })
    expect(await schema.getColumnListing('posts')).toEqual([
      'id',
      'title',
      'created_at',
      'updated_at',
      'deleted_at',
      'remember_token',
      'taggable_type',
      'taggable_id',
    ])
    expect(await schema.getIndexListing('posts')).toContain('posts_taggable_type_taggable_id_index')

    await schema.table('posts', (t) => {
      t.dropTimestamps()
      t.dropSoftDeletes()
      t.dropRememberToken()
      t.dropMorphs('taggable')
    })

    expect(await schema.getColumnListing('posts')).toEqual(['id', 'title'])
    expect(await schema.getIndexListing('posts')).not.toContain(
      'posts_taggable_type_taggable_id_index',
    )
  })
})

describe('Schema.withoutForeignKeyConstraints - round trip against node:sqlite', () => {
  let db: Connection
  let schema: Schema

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement('PRAGMA foreign_keys = ON')
    schema = new Schema(db)
    await schema.create('users', (t) => t.id())
    await schema.create('posts', (t) => {
      t.id()
      t.unsignedBigInteger('user_id')
      t.foreign('user_id').references('id').on('users')
    })
  })
  afterEach(async () => {
    await db.close()
  })

  it('bypasses enforcement for the duration of the callback, then restores it', async () => {
    await expect(db.table('posts').insert({ user_id: 999 })).rejects.toThrow(/FOREIGN KEY/i)

    await schema.withoutForeignKeyConstraints(async () => {
      await db.table('posts').insert({ user_id: 999 })
    })
    expect(await db.table('posts').count()).toBe(1)

    // Constraints are back on afterward.
    await expect(db.table('posts').insert({ user_id: 1000 })).rejects.toThrow(/FOREIGN KEY/i)
  })

  it('re-enables constraints in a `finally` even when the callback throws', async () => {
    await expect(
      schema.withoutForeignKeyConstraints(async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    await expect(db.table('posts').insert({ user_id: 1001 })).rejects.toThrow(/FOREIGN KEY/i)
  })

  it('inside an open transaction, defers via PRAGMA defer_foreign_keys - the plain pragma is a documented no-op there', async () => {
    // If this used the plain enable/disable pragma pair instead, the insert below would still
    // throw: `PRAGMA foreign_keys` is a no-op once a transaction is already open (see the comment
    // on SqliteSchemaGrammar.compileRebuild), so enforcement would never actually lift.
    await db.transaction(async (tx) => {
      const txSchema = new Schema(tx)
      await txSchema.withoutForeignKeyConstraints(async () => {
        await tx.table('posts').insert({ user_id: 999 })
      })
    })

    expect(await db.table('posts').count()).toBe(1)
  })
})

describe('Schema conditional guards - round trip against node:sqlite', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('whenTableHasColumn/whenTableDoesntHaveColumn only run the callback when the guard matches', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
    })

    // 'name' exists: whenTableHasColumn runs, whenTableDoesntHaveColumn does not.
    await schema.whenTableHasColumn('users', 'name', (t) => t.string('nickname').nullable())
    await schema.whenTableDoesntHaveColumn('users', 'name', (t) =>
      t.string('should_not_add').nullable(),
    )
    expect(await schema.getColumnListing('users')).toEqual(['id', 'name', 'nickname'])

    // Re-running the same migration step is safe: 'nickname' now exists, so a second
    // `whenTableDoesntHaveColumn('users', 'nickname', ...)` must not try to add it again (which
    // would throw "duplicate column name" and prove the guard didn't fire).
    await schema.whenTableDoesntHaveColumn('users', 'nickname', (t) =>
      t.string('nickname').nullable(),
    )
    expect(await schema.getColumnListing('users')).toEqual(['id', 'name', 'nickname'])

    await schema.whenTableDoesntHaveColumn('users', 'bio', (t) => t.text('bio').nullable())
    expect(await schema.getColumnListing('users')).toEqual(['id', 'name', 'nickname', 'bio'])
  })

  it('whenTableEmpty/whenTableNotEmpty only run the callback when the guard matches, so seeding is safe to re-run', async () => {
    await schema.create('logs', (t) => {
      t.id()
      t.string('message')
    })

    let notEmptyRan = false
    await schema.whenTableNotEmpty('logs', () => {
      notEmptyRan = true
    })
    expect(notEmptyRan).toBe(false)

    await schema.whenTableEmpty('logs', async () => {
      await db.table('logs').insert({ message: 'seeded' })
    })
    expect(await db.table('logs').count()).toBe(1)

    // Re-running the seed step: the table is no longer empty, so this must not insert again.
    await schema.whenTableEmpty('logs', async () => {
      await db.table('logs').insert({ message: 'seeded again' })
    })
    expect(await db.table('logs').count()).toBe(1)

    await schema.whenTableNotEmpty('logs', async () => {
      await db.table('logs').insert({ message: 'noted' })
    })
    expect(await db.table('logs').count()).toBe(2)
  })
})
