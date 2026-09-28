/**
 * Tests for the schema "escape hatches" — the things people reach for when the fluent API doesn't
 * cover their case: raw/expression defaults, `rawColumn()`, `rawIndex()`, `computed()`, table
 * comments, named column-level index modifiers, and `Blueprint.toSql()`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { raw } from './expression'
import {
  Blueprint,
  MySqlSchemaGrammar,
  PostgresSchemaGrammar,
  Schema,
  SchemaGrammar,
  SqlServerSchemaGrammar,
  SqliteSchemaGrammar,
} from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('DefaultValue — raw Expression defaults', () => {
  it('SQLite emits a raw default unquoted, alongside an ordinary quoted string default', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('events')
    blueprint.timestamp('happened_at').default(raw('CURRENT_TIMESTAMP'))
    blueprint.string('label').default('pending')
    const sql = grammar.compileCreate('events', blueprint)
    expect(sql).toContain('"happened_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP')
    expect(sql).toContain(`"label" VARCHAR NOT NULL DEFAULT 'pending'`)
  })

  it('MySQL emits a JSON function default unquoted', () => {
    const grammar = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('widgets')
    blueprint.json('tags').default(raw('(JSON_ARRAY())'))
    const sql = grammar.compileCreate('widgets', blueprint)
    expect(sql).toContain('`tags` JSON NOT NULL DEFAULT (JSON_ARRAY())')
  })

  it('Postgres emits gen_random_uuid() unquoted, but still quotes/renders ordinary literals', () => {
    const grammar = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('sessions')
    blueprint.uuid('id').default(raw('gen_random_uuid()'))
    blueprint.boolean('active').default(true)
    const sql = grammar.compileCreate('sessions', blueprint)
    expect(sql).toContain('"id" UUID NOT NULL DEFAULT gen_random_uuid()')
    expect(sql).toContain('"active" BOOLEAN NOT NULL DEFAULT true')
  })

  it('SQL Server emits NEWID() unquoted, unlike every literal default which is always quoted', () => {
    const grammar = new SqlServerSchemaGrammar()
    const blueprint = new Blueprint('sessions')
    blueprint.uuid('id').default(raw('NEWID()'))
    blueprint.integer('attempts').default(3)
    const sql = grammar.compileCreate('sessions', blueprint)
    expect(sql).toContain('[id] UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID()')
    // Laravel's SqlServerGrammar quotes every literal default, numbers included.
    expect(sql).toContain(`[attempts] INT NOT NULL DEFAULT '3'`)
  })
})

describe('Blueprint.rawColumn()', () => {
  it('emits the definition verbatim as the column type, with ordinary modifiers still applied', () => {
    const grammar = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('documents')
    blueprint.rawColumn('body', 'LONGTEXT CHARACTER SET utf8mb4')
    const sql = grammar.compileCreate('documents', blueprint)
    expect(sql).toContain('`body` LONGTEXT CHARACTER SET utf8mb4 NOT NULL')
  })

  it('chains with nullable()/default() like any other column', () => {
    const grammar = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('items')
    blueprint.rawColumn('coordinates', 'point').nullable()
    const sql = grammar.compileCreate('items', blueprint)
    expect(sql).toBe('CREATE TABLE "items" ("coordinates" point)')
  })

  it('works on every dialect, including the SQLite grammar actually used at runtime', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.rawColumn('id', 'INTEGER PRIMARY KEY AUTOINCREMENT').nullable()
    expect(grammar.compileCreate('t', blueprint)).toBe(
      'CREATE TABLE "t" ("id" INTEGER PRIMARY KEY AUTOINCREMENT)',
    )
  })
})

describe('Blueprint.computed()', () => {
  it('compiles to a bare AS (expr) on SQL Server — no PERSISTED, no modifiers', () => {
    const grammar = new SqlServerSchemaGrammar()
    const blueprint = new Blueprint('people')
    blueprint.computed('full_name', "first_name + ' ' + last_name")
    const sql = grammar.compileCreate('people', blueprint)
    expect(sql).toContain(`[full_name] AS (first_name + ' ' + last_name)`)
    expect(sql).not.toContain('PERSISTED')
  })

  it('throws on MySQL, Postgres, and SQLite — computed() with no declared type is SQL Server only', () => {
    const expression = 'a + b'
    for (const grammar of [
      new MySqlSchemaGrammar(),
      new PostgresSchemaGrammar(),
      new SqliteSchemaGrammar(),
    ]) {
      const blueprint = new Blueprint('sums')
      blueprint.computed('total', expression)
      expect(() => grammar.compileCreate('sums', blueprint)).toThrow(/computed/)
    }
  })
})

describe('Blueprint.rawIndex()', () => {
  it('compiles a functional index — the expression is inlined, not quoted as an identifier', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('users')
    blueprint.string('email')
    blueprint.rawIndex('lower(email)', 'users_lower_email_index')
    const statements = grammar.compileIndexes('users', blueprint)
    expect(statements).toEqual([
      'CREATE INDEX "users_lower_email_index" ON "users" (lower(email))',
    ])
  })

  it('still wraps the table/index name normally on MySQL — only the expression itself is raw', () => {
    const grammar = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('users')
    blueprint.string('email')
    blueprint.rawIndex('LOWER(email)', 'users_lower_email_index')
    const statements = grammar.compileIndexes('users', blueprint)
    expect(statements).toEqual([
      'CREATE INDEX `users_lower_email_index` ON `users` (LOWER(email))',
    ])
  })
})

describe('Blueprint.comment() / SchemaGrammar.compileTableComment()', () => {
  it('compiles ALTER TABLE ... COMMENT = ... on MySQL, escaping an embedded quote', () => {
    const grammar = new MySqlSchemaGrammar()
    expect(grammar.compileTableComment('users', "Registered users' accounts")).toBe(
      "ALTER TABLE `users` COMMENT = 'Registered users'' accounts'",
    )
  })

  it('compiles COMMENT ON TABLE ... IS ... on Postgres — a separate statement, not an inline clause', () => {
    const grammar = new PostgresSchemaGrammar()
    expect(grammar.compileTableComment('users', 'Registered users')).toBe(
      `COMMENT ON TABLE "users" IS 'Registered users'`,
    )
  })

  it('throws on SQLite and SQL Server — neither dialect has table-comment DDL', () => {
    expect(() => new SqliteSchemaGrammar().compileTableComment('users', 'x')).toThrow(
      /table-comment/,
    )
    expect(() => new SqlServerSchemaGrammar().compileTableComment('users', 'x')).toThrow(
      /table-comment/,
    )
    expect(() => new SchemaGrammar().compileTableComment('users', 'x')).toThrow(/table-comment/)
  })

  it('Schema.create runs the comment as its own statement, right after CREATE and its indexes', () => {
    // SQLite has no table-comment DDL, so this exercises the "runs the statement Schema.create
    // hands it, right after CREATE and its indexes" plumbing (compileCreateStatements, shared with
    // Blueprint.toSql) against the MySQL grammar directly rather than a live connection.
    const grammar = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('users')
    blueprint.id()
    blueprint.string('email').unique('users_email_unique')
    blueprint.comment('Registered users')
    const statements = blueprint.toSql(grammar)
    expect(statements).toEqual([
      grammar.compileCreate('users', blueprint),
      'CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`)',
      "ALTER TABLE `users` COMMENT = 'Registered users'",
    ])
  })
})

describe('Blueprint.toSql()', () => {
  it("mode 'create' returns exactly what Schema.create would run — CREATE, then indexes", () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('users')
    blueprint.id()
    blueprint.string('email')
    blueprint.unique('email')
    const statements = blueprint.toSql(grammar)
    expect(statements).toEqual([
      grammar.compileCreate('users', blueprint),
      'CREATE UNIQUE INDEX "users_email_unique" ON "users" ("email")',
    ])
  })

  it("mode 'table' returns exactly what Schema.table would run — added columns, then indexes/commands", () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('users')
    blueprint.string('nickname').nullable()
    blueprint.dropColumn('legacy_flag')
    const statements = blueprint.toSql(grammar, 'table')
    expect(statements).toEqual([
      'ALTER TABLE "users" ADD COLUMN "nickname" VARCHAR',
      'ALTER TABLE "users" DROP COLUMN "legacy_flag"',
    ])
  })

  it('never executes anything — no Connection is involved at all', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.id()
    // If this needed a Connection, constructing it here without one would throw.
    expect(blueprint.toSql(grammar)).toEqual([grammar.compileCreate('t', blueprint)])
  })
})

describe('Named column-level index modifiers — unique()/fullText()/spatialIndex()', () => {
  it('a bare, unnamed unique() stays the existing inline UNIQUE constraint — unchanged', () => {
    const grammar = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('users')
    blueprint.string('email').unique()
    expect(grammar.compileColumn(blueprint.columns[0]!)).toBe('"email" VARCHAR NOT NULL UNIQUE')
    // Nothing named was requested, so there is nothing here for dropUnique() to ever find later —
    // this is the exact gap a named unique() closes below.
    expect(blueprint.collectIndexes()).toEqual([])
  })

  it(
    'the unique-name round trip: a named unique() compiles a named index, and dropUnique() by ' +
      'that same name (or by its columns, via the shared Laravel-style default naming) compiles ' +
      'a DROP that targets the exact same name',
    () => {
      const grammar = new SqliteSchemaGrammar()

      const create = new Blueprint('users')
      create.string('email').unique('users_email_unique')
      expect(grammar.compileColumn(create.columns[0]!)).toBe('"email" VARCHAR NOT NULL')
      expect(grammar.compileIndexes('users', create)).toEqual([
        'CREATE UNIQUE INDEX "users_email_unique" ON "users" ("email")',
      ])

      const dropByName = new Blueprint('users')
      dropByName.dropUnique('users_email_unique')
      expect(grammar.compileCommands('users', dropByName)).toEqual([
        'DROP INDEX "users_email_unique"',
      ])

      // Laravel's default naming convention (`{table}_{column}_unique`) names it identically, so
      // dropping by columns alone — without remembering the explicit name — also agrees.
      const dropByColumns = new Blueprint('users')
      dropByColumns.dropUnique(['email'])
      expect(grammar.compileCommands('users', dropByColumns)).toEqual([
        'DROP INDEX "users_email_unique"',
      ])
    },
  )

  it('a named unique() round-trips for real against node:sqlite: create, then drop, succeeds', async () => {
    const db = sqliteConnection()
    const schema = new Schema(db)
    try {
      await schema.create('users', (t) => {
        t.id()
        t.string('email').unique('users_email_unique')
      })
      const before = await db.select(`select "name" from "sqlite_master" where "type" = 'index'`)
      expect(before.map((r) => r['name'])).toContain('users_email_unique')

      // The bug this closes: before this change, the only way to name this index was the
      // table-level `t.unique('email')`; a column-level `.unique()` had no equivalent and its
      // inline constraint had no name a later dropUnique() could ever find.
      await schema.table('users', (t) => t.dropUnique('users_email_unique'))
      const after = await db.select(`select "name" from "sqlite_master" where "type" = 'index'`)
      expect(after.map((r) => r['name'])).not.toContain('users_email_unique')
    } finally {
      await db.close()
    }
  })

  it('column-level fullText()/spatialIndex() fold into collectIndexes with Laravel-style default names', () => {
    const blueprint = new Blueprint('posts')
    blueprint.string('body').fullText()
    blueprint.string('location').spatialIndex('posts_location_spatial')
    expect(blueprint.collectIndexes()).toEqual([
      { type: 'fullText', columns: ['body'], name: 'posts_body_fulltext' },
      { type: 'spatialIndex', columns: ['location'], name: 'posts_location_spatial' },
    ])
  })
})

describe('Escape hatches, exercised together against a live node:sqlite connection', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('rawColumn + rawIndex + a named unique() all create real, working DDL', async () => {
    await schema.create('accounts', (t) => {
      t.id()
      t.rawColumn('email', 'VARCHAR').unique('accounts_email_unique')
      t.rawIndex('lower(email)', 'accounts_lower_email_index')
    })
    await db.table('accounts').insert({ email: 'a@b.com' })
    expect(await db.table('accounts').count()).toBe(1)

    const indexes = await db.select(`select "name" from "sqlite_master" where "type" = 'index'`)
    const names = indexes.map((r) => r['name'])
    expect(names).toContain('accounts_email_unique')
    expect(names).toContain('accounts_lower_email_index')
  })
})
