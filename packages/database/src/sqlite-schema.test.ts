/* eslint-disable unicorn/no-await-expression-member -- tests read one property off a awaited result */
/**
 * `SqliteSchemaGrammar` - the real SQLite DDL compiler, as opposed to the base `SchemaGrammar`
 * (which throws on anything beyond a plain `ALTER TABLE`). Exact-string assertions throughout:
 * this grammar's whole reason to exist is the exact shape of the SQL it emits, especially the
 * rebuild sequence, where the reference implementation's own comments warn a port is most likely to break.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Blueprint, Schema, SqliteSchemaGrammar } from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('SqliteSchemaGrammar - column types', () => {
  const grammar = new SqliteSchemaGrammar()

  it('maps every ColumnType to its concrete SQLite keyword', () => {
    const b = new Blueprint('t')
    b.integer('a')
    b.bigInteger('b')
    b.tinyInteger('c')
    b.smallInteger('d')
    b.mediumInteger('e')
    b.increments('f')
    b.boolean('g')
    b.string('h')
    b.char('i', 10)
    b.text('j')
    b.tinyText('k')
    b.mediumText('l')
    b.longText('m')
    b.uuid('n')
    b.ulid('o')
    b.json('p')
    b.jsonb('q')
    b.date('r')
    b.dateTime('s')
    b.timestamp('u')
    b.time('v')
    b.year('w')
    b.binary('x')
    b.float('y')
    b.double('z')
    b.decimal('aa')
    b.ipAddress('bb')
    b.macAddress('cc')
    b.enum('dd', ['one', 'two'])
    b.set('ee', ['one', 'two'])
    const sql = grammar.compileCreate('t', b)

    expect(sql).toContain('"a" INTEGER NOT NULL')
    expect(sql).toContain('"b" INTEGER NOT NULL')
    expect(sql).toContain('"c" INTEGER NOT NULL')
    expect(sql).toContain('"d" INTEGER NOT NULL')
    expect(sql).toContain('"e" INTEGER NOT NULL')
    expect(sql).toContain('"f" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL')
    expect(sql).toContain('"g" TINYINT(1) NOT NULL')
    expect(sql).toContain('"h" VARCHAR NOT NULL')
    expect(sql).toContain('"i" VARCHAR NOT NULL')
    expect(sql).toContain('"j" TEXT NOT NULL')
    expect(sql).toContain('"k" TEXT NOT NULL')
    expect(sql).toContain('"l" TEXT NOT NULL')
    expect(sql).toContain('"m" TEXT NOT NULL')
    expect(sql).toContain('"n" VARCHAR NOT NULL')
    expect(sql).toContain('"o" VARCHAR NOT NULL')
    expect(sql).toContain('"p" TEXT NOT NULL')
    expect(sql).toContain('"q" TEXT NOT NULL')
    expect(sql).toContain('"r" DATE NOT NULL')
    expect(sql).toContain('"s" DATETIME NOT NULL')
    expect(sql).toContain('"u" DATETIME NOT NULL')
    expect(sql).toContain('"v" TIME NOT NULL')
    expect(sql).toContain('"w" INTEGER NOT NULL')
    expect(sql).toContain('"x" BLOB NOT NULL')
    expect(sql).toContain('"y" FLOAT NOT NULL')
    expect(sql).toContain('"z" DOUBLE NOT NULL')
    expect(sql).toContain('"aa" NUMERIC NOT NULL')
    expect(sql).toContain('"bb" VARCHAR NOT NULL')
    expect(sql).toContain('"cc" VARCHAR NOT NULL')
    expect(sql).toContain(`"dd" VARCHAR NOT NULL CHECK ("dd" in ('one', 'two'))`)
    expect(sql).toContain('"ee" TEXT NOT NULL')
  })

  it('a decimal column is NUMERIC affinity, not REAL - SQLite does not silently float it', () => {
    const b = new Blueprint('t')
    b.decimal('price', 8, 2)
    expect(grammar.compileCreate('t', b)).toBe('CREATE TABLE "t" ("price" NUMERIC NOT NULL)')
  })

  it('nullable columns and defaults compile alongside the concrete type', () => {
    const b = new Blueprint('t')
    b.string('nickname').nullable()
    b.integer('rank').default(0)
    b.timestamp('created_at').useCurrent()
    expect(grammar.compileCreate('t', b)).toBe(
      'CREATE TABLE "t" (' +
        '"nickname" VARCHAR, ' +
        '"rank" INTEGER NOT NULL DEFAULT 0, ' +
        '"created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)',
    )
  })

  it('generated columns compile as GENERATED ALWAYS ... STORED/VIRTUAL', () => {
    const b = new Blueprint('t')
    b.integer('total').storedAs('"a" + "b"')
    b.integer('display').virtualAs('"a" * 2')
    const sql = grammar.compileCreate('t', b)
    expect(sql).toContain('"total" INTEGER NOT NULL GENERATED ALWAYS AS ("a" + "b") STORED')
    expect(sql).toContain('"display" INTEGER NOT NULL GENERATED ALWAYS AS ("a" * 2) VIRTUAL')
  })
})

describe('SqliteSchemaGrammar - the auto-increment footgun', () => {
  const grammar = new SqliteSchemaGrammar()

  it('id()/increments() declare INTEGER PRIMARY KEY AUTOINCREMENT inline, not as a separate clause', () => {
    const b = new Blueprint('users')
    b.id()
    expect(grammar.compileCreate('users', b)).toBe(
      'CREATE TABLE "users" ("id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL)',
    )
  })

  it('every integer flavour collapses to plain INTEGER, so autoincrement always finds the exact required form', () => {
    const b = new Blueprint('t')
    b.unsignedBigInteger('id').primary().autoIncrement()
    expect(grammar.compileCreate('t', b)).toBe(
      'CREATE TABLE "t" ("id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL)',
    )
  })

  it('a non-autoincrementing primary column gets a table-level PRIMARY KEY clause, not an inline one', () => {
    const b = new Blueprint('t')
    b.string('code').primary()
    expect(grammar.compileCreate('t', b)).toBe(
      'CREATE TABLE "t" ("code" VARCHAR NOT NULL, PRIMARY KEY ("code"))',
    )
  })

  it('a composite primary key lists every primary column, in declaration order', () => {
    const b = new Blueprint('t')
    b.string('a').primary()
    b.string('b').primary()
    b.string('c')
    expect(grammar.compileCreate('t', b)).toBe(
      'CREATE TABLE "t" (' +
        '"a" VARCHAR NOT NULL, ' +
        '"b" VARCHAR NOT NULL, ' +
        '"c" VARCHAR NOT NULL, ' +
        'PRIMARY KEY ("a", "b"))',
    )
  })

  it('an autoincrement column suppresses the table-level clause even alongside other primary flags', () => {
    // Not a realistic schema (SQLite allows only one rowid alias), but proves the guard really
    // keys off "is there an autoincrement column", not "is there more than one primary column".
    const b = new Blueprint('t')
    b.id()
    b.string('code').primary()
    expect(grammar.compileCreate('t', b)).toBe(
      'CREATE TABLE "t" (' +
        '"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, ' +
        '"code" VARCHAR NOT NULL)',
    )
  })
})

describe('SqliteSchemaGrammar - refusing what SQLite cannot ALTER', () => {
  const grammar = new SqliteSchemaGrammar()

  it('compileChange refuses in-place alteration and points at compileRebuild', () => {
    const column = new Blueprint('users').string('name').change()
    expect(() => grammar.compileChange('users', column)).toThrow(/SQLite cannot alter a column/)
    expect(() => grammar.compileChange('users', column)).toThrow(/compileRebuild/)
  })

  it('compileCommand refuses dropPrimary, naming the limitation and pointing at compileRebuild', () => {
    expect(() => grammar.compileCommand('users', { type: 'dropPrimary', name: null })).toThrow(
      /SQLite cannot drop a primary key/,
    )
    expect(() => grammar.compileCommand('users', { type: 'dropPrimary', name: null })).toThrow(
      /compileRebuild/,
    )
  })

  it('compileCommand refuses dropForeign, naming the limitation and pointing at compileRebuild', () => {
    expect(() =>
      grammar.compileCommand('posts', { type: 'dropForeign', name: 'posts_user_id_foreign' }),
    ).toThrow(/SQLite cannot drop a foreign key/)
    expect(() =>
      grammar.compileCommand('posts', { type: 'dropForeign', name: 'posts_user_id_foreign' }),
    ).toThrow(/compileRebuild/)
  })

  it('dropColumn/renameColumn still take the native ALTER TABLE path (SQLite 3.35+)', () => {
    expect(grammar.compileCommand('users', { type: 'dropColumn', columns: ['a', 'b'] })).toEqual([
      'ALTER TABLE "users" DROP COLUMN "a"',
      'ALTER TABLE "users" DROP COLUMN "b"',
    ])
    expect(
      grammar.compileCommand('users', { type: 'renameColumn', from: 'old', to: 'new' }),
    ).toEqual(['ALTER TABLE "users" RENAME COLUMN "old" TO "new"'])
  })

  it('dropIndex/dropUnique are unaffected - SQLite drops an index natively', () => {
    expect(
      grammar.compileCommand('users', { type: 'dropIndex', name: 'users_email_index' }),
    ).toEqual(['DROP INDEX "users_email_index"'])
  })

  it('compileAddForeignKey refuses to retrofit a foreign key onto an existing table', () => {
    expect(() =>
      grammar.compileAddForeignKey('posts', {
        columns: ['user_id'],
        referencesColumns: ['id'],
        onTable: 'users',
        name: 'posts_user_id_foreign',
      }),
    ).toThrow(/SQLite cannot add a foreign key to an existing table/)
    expect(() =>
      grammar.compileAddForeignKey('posts', {
        columns: ['user_id'],
        referencesColumns: ['id'],
        onTable: 'users',
        name: 'posts_user_id_foreign',
      }),
    ).toThrow(/"posts", column "user_id"/)
  })

  it('inherits the foreign_keys pragma toggle from the base grammar', () => {
    expect(grammar.compileEnableForeignKeyConstraints()).toBe('PRAGMA foreign_keys = ON')
    expect(grammar.compileDisableForeignKeyConstraints()).toBe('PRAGMA foreign_keys = OFF')
  })
})

describe('SqliteSchemaGrammar - partial indexes', () => {
  const grammar = new SqliteSchemaGrammar()

  it('compiles a WHERE predicate onto a plain index', () => {
    const b = new Blueprint('users')
    b.index('email')
    const [index] = b.collectIndexes()
    expect(grammar.compilePartialIndex('users', index!, '"deleted_at" is null')).toBe(
      'CREATE INDEX "users_email_index" ON "users" ("email") WHERE "deleted_at" is null',
    )
  })

  it('compiles a WHERE predicate onto a unique index', () => {
    const b = new Blueprint('users')
    b.unique('email')
    const [index] = b.collectIndexes()
    expect(grammar.compilePartialIndex('users', index!, '"active" = 1')).toBe(
      'CREATE UNIQUE INDEX "users_email_unique" ON "users" ("email") WHERE "active" = 1',
    )
  })
})

describe('SqliteSchemaGrammar - compileRebuild, statement by statement', () => {
  const grammar = new SqliteSchemaGrammar()

  it('changing a column: exact sequence, in order, including the recreated index', () => {
    const target = new Blueprint('users')
    target.id()
    target.string('name', 100)
    target.string('email').nullable()
    target.unique('email')

    expect(grammar.compileRebuild('users', target)).toEqual([
      'PRAGMA defer_foreign_keys = ON',
      'CREATE TABLE "__temp__users" (' +
        '"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, ' +
        '"name" VARCHAR NOT NULL, ' +
        '"email" VARCHAR)',
      'INSERT INTO "__temp__users" ("id", "name", "email") SELECT "id", "name", "email" FROM "users"',
      'DROP TABLE "users"',
      'ALTER TABLE "__temp__users" RENAME TO "users"',
      'CREATE UNIQUE INDEX "users_email_unique" ON "users" ("email")',
    ])
  })

  it('dropping a foreign key: the target simply omits it - exact sequence, no leftover FK', () => {
    const target = new Blueprint('posts')
    target.id()
    target.unsignedBigInteger('user_id')
    // The foreign key is intentionally absent: this is the *post-drop* target shape.

    expect(grammar.compileRebuild('posts', target)).toEqual([
      'PRAGMA defer_foreign_keys = ON',
      'CREATE TABLE "__temp__posts" (' +
        '"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, ' +
        '"user_id" INTEGER NOT NULL)',
      'INSERT INTO "__temp__posts" ("id", "user_id") SELECT "id", "user_id" FROM "posts"',
      'DROP TABLE "posts"',
      'ALTER TABLE "__temp__posts" RENAME TO "posts"',
    ])
  })

  it('dropping a primary key: the target simply omits `.primary()` - exact sequence, no PRIMARY KEY clause', () => {
    const target = new Blueprint('t')
    target.string('code')
    target.string('label')

    expect(grammar.compileRebuild('t', target)).toEqual([
      'PRAGMA defer_foreign_keys = ON',
      'CREATE TABLE "__temp__t" ("code" VARCHAR NOT NULL, "label" VARCHAR NOT NULL)',
      'INSERT INTO "__temp__t" ("code", "label") SELECT "code", "label" FROM "t"',
      'DROP TABLE "t"',
      'ALTER TABLE "__temp__t" RENAME TO "t"',
    ])
  })

  it('keeps a retained foreign key inline and appends the table-level PRIMARY KEY after it', () => {
    const target = new Blueprint('posts')
    target.string('slug').primary()
    target.unsignedBigInteger('user_id')
    target.foreign('user_id').references('id').on('users').onDelete('cascade')

    const sql = grammar.compileRebuild('posts', target)
    expect(sql[1]).toBe(
      'CREATE TABLE "__temp__posts" (' +
        '"slug" VARCHAR NOT NULL, ' +
        '"user_id" INTEGER NOT NULL, ' +
        'FOREIGN KEY("user_id") REFERENCES "users"("id") ON DELETE cascade, ' +
        'PRIMARY KEY ("slug"))',
    )
  })

  it('excludes generated columns from the copied column list, but still creates them', () => {
    const target = new Blueprint('t')
    target.id()
    target.integer('a').default(2)
    target.integer('doubled').virtualAs('"a" * 2')

    const sql = grammar.compileRebuild('t', target)
    expect(sql[1]).toContain('"doubled" INTEGER NOT NULL GENERATED ALWAYS AS ("a" * 2) VIRTUAL')
    expect(sql[2]).toBe('INSERT INTO "__temp__t" ("id", "a") SELECT "id", "a" FROM "t"')
  })

  it('a target with no indexes omits the index-recreation step entirely (still 5 statements)', () => {
    const target = new Blueprint('t')
    target.string('code')
    const sql = grammar.compileRebuild('t', target)
    expect(sql).toHaveLength(5)
    expect(sql[4]).toBe('ALTER TABLE "__temp__t" RENAME TO "t"')
  })
})

describe('SqliteSchemaGrammar - rebuild executed end-to-end against node:sqlite', () => {
  let db: Connection
  const grammar = new SqliteSchemaGrammar()

  beforeEach(() => {
    db = sqliteConnection()
  })
  afterEach(async () => {
    await db.close()
  })

  it('rebuilds a live table, preserving existing rows and applying the new shape going forward', async () => {
    const schema = new Schema(db)
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
      t.string('nickname').nullable()
    })
    await db.table('users').insert({ name: 'Ada', nickname: null })
    await db.table('users').insert({ name: 'Grace', nickname: 'Hopper' })

    // Simulate `->string('nickname')->default('anon')->change()`: `target` is the whole table,
    // with `nickname` now carrying a default (still nullable, so existing NULLs stay valid).
    const target = new Blueprint('users')
    target.id()
    target.string('name')
    target.string('nickname').nullable().default('anon')
    for (const sql of grammar.compileRebuild('users', target)) {
      await db.statement(sql)
    }

    const rows = await db.table('users').orderBy('id').get()
    expect(rows).toHaveLength(2)
    expect(rows[0]!['nickname']).toBe(null)
    expect(rows[1]!['nickname']).toBe('Hopper')

    // The new default really is live: a fresh insert that omits `nickname` now gets 'anon'.
    await db.statement('insert into "users" ("name") values (?)', ['Alan'])
    const alan = await db.table('users').where('name', 'Alan').sole()
    expect(alan['nickname']).toBe('anon')
  })

  it('a dropped foreign key is really gone afterward - the constraint stops firing', async () => {
    await db.statement('PRAGMA foreign_keys = ON')
    const schema = new Schema(db)
    await schema.create('users', (t) => t.id())
    await schema.create('posts', (t) => {
      t.id()
      t.unsignedBigInteger('user_id')
      t.foreign('user_id').references('id').on('users')
    })
    await expect(db.table('posts').insert({ user_id: 99 })).rejects.toThrow(/FOREIGN KEY/i)

    const target = new Blueprint('posts')
    target.id()
    target.unsignedBigInteger('user_id') // the foreign key is omitted - the post-drop shape
    for (const sql of grammar.compileRebuild('posts', target)) {
      await db.statement(sql)
    }

    await db.table('posts').insert({ user_id: 99 })
    expect(await db.table('posts').count()).toBe(1)
  })

  it('a dropped primary key no longer enforces uniqueness afterward', async () => {
    const schema = new Schema(db)
    await schema.create('t', (b) => {
      b.string('code').primary()
      b.string('label')
    })
    await db.table('t').insert({ code: 'a', label: 'one' })
    await expect(db.table('t').insert({ code: 'a', label: 'two' })).rejects.toThrow()

    const target = new Blueprint('t')
    target.string('code') // no longer primary - the post-drop shape
    target.string('label')
    for (const sql of grammar.compileRebuild('t', target)) {
      await db.statement(sql)
    }

    await db.table('t').insert({ code: 'a', label: 'two' })
    expect(await db.table('t').count()).toBe(2)
  })
})

describe('Schema resolves the sqlite dialect to SqliteSchemaGrammar', () => {
  let db: Connection

  beforeEach(() => {
    db = sqliteConnection()
  })
  afterEach(async () => {
    await db.close()
  })

  it('a decimal column is declared NUMERIC on the live table (not REAL)', async () => {
    const schema = new Schema(db)
    await schema.create('t', (b) => {
      b.decimal('price')
    })
    const columns = await db.select('PRAGMA table_info("t")')
    const price = columns.find((c) => c['name'] === 'price')
    expect(price?.['type']).toBe('NUMERIC')
  })

  it('change() still surfaces the SqliteSchemaGrammar error through Schema.table', async () => {
    const schema = new Schema(db)
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
    })
    await expect(schema.table('users', (t) => t.string('name', 100).change())).rejects.toThrow(
      /SQLite cannot alter a column/,
    )
  })
})

describe('SqliteSchemaGrammar - defects the verifier caught', () => {
  it('defers foreign keys rather than disabling them, because the rebuild runs in a transaction', () => {
    const target = new Blueprint('users')
    target.id()
    target.string('email')

    const sql = new SqliteSchemaGrammar().compileRebuild('users', target)

    // `PRAGMA foreign_keys` is a documented no-op while a transaction is open, and the migrator
    // runs every migration inside one. Emitting it meant foreign keys stayed enforced through the
    // DROP and RENAME - a cascade could delete child rows, or the drop could simply fail.
    expect(sql[0]).toBe('PRAGMA defer_foreign_keys = ON')
    expect(sql.some((s) => s.includes('PRAGMA foreign_keys'))).toBe(false)
    // Nothing to re-enable: SQLite clears the deferral at COMMIT by itself.
    expect(sql.at(-1)).not.toContain('PRAGMA')
  })

  it('never emits DEFAULT on a generated column', () => {
    const b = new Blueprint('t')
    b.integer('doubled').default(2).virtualAs('"a" * 2')

    const sql = new SqliteSchemaGrammar().compileCreate('t', b)

    // Both are reasonable-looking fluent calls, and together they produced DDL that SQLite,
    // MySQL and Postgres all reject.
    expect(sql).toContain('GENERATED ALWAYS AS ("a" * 2) VIRTUAL')
    expect(sql).not.toContain('DEFAULT')
  })
})

describe('Schema on SQLite - comments and renamed-column indexes', () => {
  let db: Connection
  beforeEach(() => {
    db = sqliteConnection()
  })
  afterEach(async () => {
    await db.close()
  })

  it('ignores Blueprint.comment() silently, like after()', async () => {
    const schema = new Schema(db)
    await schema.create('notes', (t) => {
      t.id()
      t.string('body').comment('column comment').after('id')
      t.comment('table comment')
    })
    expect(await schema.hasTable('notes')).toBe(true)
  })

  it('dropIndex(columns) finds the index under its old generated name after renameColumn', async () => {
    const schema = new Schema(db)
    await schema.create('users', (t) => {
      t.id()
      t.string('old_name')
      t.index('old_name')
      t.string('mail')
      t.unique('mail')
    })
    await schema.table('users', (t) => t.renameColumn('old_name', 'name'))
    expect((await schema.getIndexes('users')).some((i) => i.name === 'users_old_name_index')).toBe(
      true,
    )
    await schema.table('users', (t) => {
      t.dropIndex(['name'])
    })
    expect((await schema.getIndexes('users')).some((i) => i.columns[0] === 'name')).toBe(false)
  })

  it('resolves a drop queued after a rename in the same blueprint', async () => {
    const schema = new Schema(db)
    await schema.create('users', (t) => {
      t.id()
      t.string('a')
      t.unique('a')
    })
    await schema.table('users', (t) => {
      t.renameColumn('a', 'b')
      t.dropUnique(['b'])
    })
    expect((await schema.getIndexes('users')).some((i) => i.unique && !i.primary)).toBe(false)
  })
})
