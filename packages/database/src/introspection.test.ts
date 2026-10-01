import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { SchemaInspector } from './introspection'
import { Schema } from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'
import type { Binding, Driver, Row, StatementResult } from './driver'

/**
 * A `Driver` stub for the three dialects this package cannot execute in tests. It records every
 * `select` call (SQL + bindings) so a test can assert on the compiled query, and returns a fixed
 * set of fixture rows shaped like the real catalog — MySQL's `information_schema`, Postgres'
 * `pg_catalog`, or SQL Server's `sys.*` views — so the row-processing logic gets real coverage too.
 */
class FakeDriver implements Driver {
  readonly calls: { sql: string; bindings: readonly Binding[] }[] = []

  constructor(
    readonly dialect: string,
    private readonly rows: Row[] = [],
  ) {}

  async select(sql: string, bindings: readonly Binding[]): Promise<Row[]> {
    this.calls.push({ sql, bindings })
    return this.rows
  }

  async statement(): Promise<StatementResult> {
    throw new Error('FakeDriver.statement is not used by SchemaInspector')
  }

  async close(): Promise<void> {}
}

describe('SchemaInspector — SQLite, against a real node:sqlite database', () => {
  let db: Connection
  let schema: Schema
  let inspector: SchemaInspector

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
    inspector = new SchemaInspector(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('getTables/getViews list real relations and exclude sqlite_ internals', async () => {
    // `id()` is PRIMARY KEY AUTOINCREMENT, which makes SQLite create a `sqlite_sequence` table —
    // exercising the `not like 'sqlite_%'` exclusion for real rather than by assertion alone.
    await schema.create('accounts', (t) => {
      t.id()
      t.string('name')
    })
    await db.statement('create view active_accounts as select "id", "name" from "accounts"')

    const tables = await inspector.getTables()
    const names = tables.map((t) => t.name)
    expect(names).toContain('accounts')
    expect(names).not.toContain('sqlite_sequence')
    expect(tables.find((t) => t.name === 'accounts')).toEqual({
      name: 'accounts',
      schema: null,
      size: null,
      comment: null,
    })

    const views = await inspector.getViews()
    expect(views).toHaveLength(1)
    expect(views[0]?.name).toBe('active_accounts')
    expect(views[0]?.schema).toBeNull()
    expect(views[0]?.definition).toContain('select')
  })

  it('getColumns reports nullability, defaults, and the rowid auto-increment', async () => {
    await schema.create('posts', (t) => {
      t.id()
      t.string('slug')
      t.integer('views').default(0)
      t.string('title').nullable()
    })

    const columns = await inspector.getColumns('posts')
    expect(columns).toEqual([
      // `PRAGMA table_info` reports `notnull` as 0 for a bare `INTEGER PRIMARY KEY`, because the
      // rowid alias is implicitly non-null without the keyword. Our grammar writes the keyword
      // anyway — the emitted DDL is `"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL` — so the
      // pragma reports 1 and the column reads as non-nullable, which is the truth either way.
      {
        name: 'id',
        type: 'INTEGER',
        nullable: false,
        default: null,
        autoIncrement: true,
        comment: null,
      },
      // `VARCHAR`, not `TEXT`. `PRAGMA table_info` reports the DECLARED type verbatim, and the
      // SQLite grammar declares a string as `varchar` — which is what Laravel's `typeString()`
      // does too. The affinity of a `varchar` column is TEXT, but affinity is not what the
      // pragma returns, and reporting affinity here would be inventing a value SQLite never gave us.
      {
        name: 'slug',
        type: 'VARCHAR',
        nullable: false,
        default: null,
        autoIncrement: false,
        comment: null,
      },
      {
        name: 'views',
        type: 'INTEGER',
        nullable: false,
        default: '0',
        autoIncrement: false,
        comment: null,
      },
      {
        name: 'title',
        type: 'VARCHAR',
        nullable: true,
        default: null,
        autoIncrement: false,
        comment: null,
      },
    ])
  })

  it('getIndexes reports the primary key, a unique index, and a composite index', async () => {
    await schema.create('posts', (t) => {
      t.id()
      t.string('slug')
      t.integer('views').default(0)
      t.string('title').nullable()
      t.unique('slug')
      t.index(['views', 'title'])
    })

    const indexes = await inspector.getIndexes('posts')
    expect(indexes).toEqual(
      expect.arrayContaining([
        { name: 'primary', columns: ['id'], unique: true, primary: true },
        { name: 'posts_slug_unique', columns: ['slug'], unique: true, primary: false },
        {
          name: 'posts_views_title_index',
          columns: ['views', 'title'],
          unique: false,
          primary: false,
        },
      ]),
    )
    expect(indexes).toHaveLength(3)
  })

  it('a table-constraint composite primary key is not double-reported', async () => {
    // `t.id()`'s `INTEGER PRIMARY KEY` is a rowid alias with no backing index; a *composite*
    // primary key is a table constraint that SQLite backs with a real auto-index — the case
    // `SQLiteProcessor::processIndexes` dedupes by dropping the synthesized `primary` row.
    await db.statement('create table targets ("a" integer, "b" integer, primary key ("a", "b"))')

    const indexes = await inspector.getIndexes('targets')
    expect(indexes).toHaveLength(1)
    expect(indexes[0]?.primary).toBe(true)
    expect(indexes[0]?.name).not.toBe('primary')
    expect(new Set(indexes[0]?.columns)).toEqual(new Set(['a', 'b']))

    // Composite key columns never auto-increment, even though both are INTEGER.
    const columns = await inspector.getColumns('targets')
    expect(columns.every((c) => !c.autoIncrement)).toBe(true)
  })

  it('getForeignKeys groups a composite key and normalises its actions', async () => {
    await db.statement('create table targets ("a" integer, "b" integer, primary key ("a", "b"))')
    await db.statement(
      'create table refs ("x" integer, "y" integer, ' +
        'foreign key ("x", "y") references "targets" ("a", "b") on delete cascade)',
    )

    const foreignKeys = await inspector.getForeignKeys('refs')
    expect(foreignKeys).toEqual([
      {
        name: null,
        columns: ['x', 'y'],
        foreignTable: 'targets',
        foreignColumns: ['a', 'b'],
        onDelete: 'cascade',
        // SQLite reports its implicit default as the literal text 'NO ACTION' when unspecified.
        onUpdate: 'no action',
      },
    ])
  })

  it('foreignId().constrained() round-trips through getForeignKeys', async () => {
    await schema.create('accounts', (t) => t.id())
    await schema.create('posts', (t) => {
      t.id()
      t.foreignId('account_id').constrained().cascadeOnDelete()
    })

    const foreignKeys = await inspector.getForeignKeys('posts')
    expect(foreignKeys).toEqual([
      {
        name: null,
        columns: ['account_id'],
        foreignTable: 'accounts',
        foreignColumns: ['id'],
        onDelete: 'cascade',
        onUpdate: 'no action',
      },
    ])
  })

  it('hasTable/hasColumn/hasColumns are case-insensitive', async () => {
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
    })
    expect(await inspector.hasTable('USERS')).toBe(true)
    expect(await inspector.hasTable('missing')).toBe(false)
    expect(await inspector.hasColumn('users', 'NAME')).toBe(true)
    expect(await inspector.hasColumns('users', ['id', 'NAME'])).toBe(true)
    expect(await inspector.hasColumns('users', ['id', 'missing'])).toBe(false)
  })

  it('hasIndex matches by name, by column list, and by primary/unique type', async () => {
    await schema.create('posts', (t) => {
      t.id()
      t.string('slug')
      t.unique('slug')
    })
    expect(await inspector.hasIndex('posts', 'posts_slug_unique')).toBe(true)
    expect(await inspector.hasIndex('posts', ['slug'])).toBe(true)
    expect(await inspector.hasIndex('posts', ['slug'], 'unique')).toBe(true)
    expect(await inspector.hasIndex('posts', ['slug'], 'primary')).toBe(false)
    expect(await inspector.hasIndex('posts', ['id'], 'primary')).toBe(true)
    expect(await inspector.hasIndex('posts', 'nope')).toBe(false)
  })

  it('an unrecognised dialect falls back to the PRAGMA-based path', async () => {
    const driver = new FakeDriver('some-future-dialect', [])
    const oddInspector = new SchemaInspector(driver)
    await oddInspector.getColumns('widgets')
    expect(driver.calls).toHaveLength(1)
    expect(driver.calls[0]?.sql).toContain('PRAGMA table_info')
  })
})

describe('Schema — introspection methods delegate to SchemaInspector', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('getColumns/getIndexes/getForeignKeys/hasColumns/hasIndex match a direct inspector', async () => {
    await schema.create('accounts', (t) => t.id())
    await schema.create('posts', (t) => {
      t.id()
      t.string('slug')
      t.unique('slug')
      t.foreignId('account_id').constrained().cascadeOnDelete()
    })

    const inspector = new SchemaInspector(db)
    expect(await schema.getColumns('posts')).toEqual(await inspector.getColumns('posts'))
    expect(await schema.getIndexes('posts')).toEqual(await inspector.getIndexes('posts'))
    expect(await schema.getForeignKeys('posts')).toEqual(await inspector.getForeignKeys('posts'))
    expect(await schema.hasColumns('posts', ['id', 'slug'])).toBe(true)
    expect(await schema.hasColumns('posts', ['id', 'missing'])).toBe(false)
    expect(await schema.hasIndex('posts', ['slug'], 'unique')).toBe(true)

    const tables = await schema.getTables()
    expect(tables.map((t) => t.name)).toContain('posts')
    expect(await schema.getViews()).toEqual([])
  })
})

describe('SchemaInspector — MySQL/MariaDB catalog queries (information_schema, mocked)', () => {
  it('getColumns compiles information_schema.columns and normalises auto_increment/comment', async () => {
    const driver = new FakeDriver('mysql', [
      {
        name: 'id',
        type: 'bigint unsigned',
        nullable: 'NO',
        default: null,
        extra: 'auto_increment',
        comment: '',
      },
      {
        name: 'email',
        type: 'varchar(255)',
        nullable: 'YES',
        default: null,
        extra: '',
        comment: 'the email',
      },
    ])
    const inspector = new SchemaInspector(driver)

    const columns = await inspector.getColumns('users')

    expect(driver.calls).toHaveLength(1)
    expect(driver.calls[0]?.sql).toContain('information_schema.columns')
    expect(driver.calls[0]?.sql).toContain('table_schema = database()')
    expect(driver.calls[0]?.bindings).toEqual(['users'])
    expect(columns).toEqual([
      {
        name: 'id',
        type: 'bigint unsigned',
        nullable: false,
        default: null,
        autoIncrement: true,
        comment: null,
      },
      {
        name: 'email',
        type: 'varchar(255)',
        nullable: true,
        default: null,
        autoIncrement: false,
        comment: 'the email',
      },
    ])
  })

  it('getIndexes compiles information_schema.statistics and lower-cases the primary key name', async () => {
    const driver = new FakeDriver('mysql', [
      { name: 'PRIMARY', columns: 'id', unique: 1 },
      { name: 'users_email_unique', columns: 'email', unique: 1 },
    ])
    const inspector = new SchemaInspector(driver)

    const indexes = await inspector.getIndexes('users')

    expect(driver.calls[0]?.sql).toContain('information_schema.statistics')
    expect(indexes).toEqual([
      { name: 'primary', columns: ['id'], unique: true, primary: true },
      { name: 'users_email_unique', columns: ['email'], unique: true, primary: false },
    ])
  })

  it('getForeignKeys compiles key_column_usage/referential_constraints and lower-cases actions', async () => {
    const driver = new FakeDriver('mysql', [
      {
        name: 'posts_account_id_foreign',
        columns: 'account_id',
        foreign_table: 'accounts',
        foreign_columns: 'id',
        on_update: 'CASCADE',
        on_delete: 'SET NULL',
      },
    ])
    const inspector = new SchemaInspector(driver)

    const foreignKeys = await inspector.getForeignKeys('posts')

    expect(driver.calls[0]?.sql).toContain('information_schema.key_column_usage')
    expect(driver.calls[0]?.sql).toContain('information_schema.referential_constraints')
    expect(foreignKeys).toEqual([
      {
        name: 'posts_account_id_foreign',
        columns: ['account_id'],
        foreignTable: 'accounts',
        foreignColumns: ['id'],
        onUpdate: 'cascade',
        onDelete: 'set null',
      },
    ])
  })

  it('getTables/getViews compile information_schema.tables/.views scoped to database()', async () => {
    const driver = new FakeDriver('mysql', [
      { name: 'users', schema: 'app', size: 16_384, comment: '' },
    ])
    const inspector = new SchemaInspector(driver)
    const tables = await inspector.getTables()
    expect(driver.calls[0]?.sql).toContain("table_type in ('BASE TABLE', 'SYSTEM VERSIONED')")
    // Unlike a column comment, a table's `table_comment` is MySQL's empty string by default, not
    // SQL NULL — `processTables` only maps an actual null/undefined through, so it stays `''`.
    expect(tables).toEqual([{ name: 'users', schema: 'app', size: 16_384, comment: '' }])

    const viewsDriver = new FakeDriver('mysql', [
      { name: 'active_users', schema: 'app', definition: 'select 1' },
    ])
    const viewInspector = new SchemaInspector(viewsDriver)
    const views = await viewInspector.getViews()
    expect(viewsDriver.calls[0]?.sql).toContain('information_schema.views')
    expect(views).toEqual([{ name: 'active_users', schema: 'app', definition: 'select 1' }])
  })

  it('mariadb reuses the exact same MySQL queries', async () => {
    const mysqlDriver = new FakeDriver('mysql', [])
    const mariadbDriver = new FakeDriver('mariadb', [])
    await new SchemaInspector(mysqlDriver).getColumns('t')
    await new SchemaInspector(mariadbDriver).getColumns('t')
    expect(mariadbDriver.calls[0]?.sql).toBe(mysqlDriver.calls[0]?.sql)
  })
})

describe('SchemaInspector — Postgres catalog queries (pg_catalog, mocked)', () => {
  it('getColumns compiles pg_attribute/pg_attrdef and detects a nextval() identity default', async () => {
    const driver = new FakeDriver('pgsql', [
      {
        name: 'id',
        type: 'bigint',
        nullable: false,
        default: "nextval('users_id_seq'::regclass)",
        generated: '',
        comment: null,
      },
      {
        name: 'email',
        type: 'character varying(255)',
        nullable: false,
        default: null,
        generated: '',
        comment: null,
      },
    ])
    const inspector = new SchemaInspector(driver)

    const columns = await inspector.getColumns('users')

    expect(driver.calls[0]?.sql).toContain('pg_attribute')
    expect(driver.calls[0]?.sql).toContain('current_schema()')
    expect(driver.calls[0]?.bindings).toEqual(['users'])
    expect(columns).toEqual([
      {
        name: 'id',
        type: 'bigint',
        nullable: false,
        default: "nextval('users_id_seq'::regclass)",
        autoIncrement: true,
        comment: null,
      },
      {
        name: 'email',
        type: 'character varying(255)',
        nullable: false,
        default: null,
        autoIncrement: false,
        comment: null,
      },
    ])
  })

  it('a generated column reports no default even though pg_get_expr returns its expression', async () => {
    const driver = new FakeDriver('pgsql', [
      {
        name: 'total',
        type: 'integer',
        nullable: true,
        default: '(a + b)',
        generated: 's',
        comment: null,
      },
    ])
    const columns = await new SchemaInspector(driver).getColumns('t')
    expect(columns[0]?.default).toBeNull()
  })

  it('getIndexes compiles pg_index and reports unique/primary as real booleans', async () => {
    const driver = new FakeDriver('pgsql', [
      { name: 'users_pkey', columns: 'id', unique: true, primary: true },
      { name: 'users_email_unique', columns: 'email', unique: true, primary: false },
    ])
    const indexes = await new SchemaInspector(driver).getIndexes('users')
    expect(driver.calls[0]?.sql).toContain('pg_index')
    expect(indexes).toEqual([
      { name: 'users_pkey', columns: ['id'], unique: true, primary: true },
      { name: 'users_email_unique', columns: ['email'], unique: true, primary: false },
    ])
  })

  it('getForeignKeys maps confupdtype/confdeltype single-letter codes', async () => {
    const driver = new FakeDriver('pgsql', [
      {
        name: 'posts_account_id_foreign',
        columns: 'account_id',
        foreign_table: 'accounts',
        foreign_columns: 'id',
        on_update: 'c',
        on_delete: 'n',
      },
    ])
    const foreignKeys = await new SchemaInspector(driver).getForeignKeys('posts')
    expect(driver.calls[0]?.sql).toContain('pg_constraint')
    expect(foreignKeys).toEqual([
      {
        name: 'posts_account_id_foreign',
        columns: ['account_id'],
        foreignTable: 'accounts',
        foreignColumns: ['id'],
        onUpdate: 'cascade',
        onDelete: 'set null',
      },
    ])
  })
})

describe('SchemaInspector — SQL Server catalog queries (sys.*, mocked)', () => {
  it('getColumns compiles sys.columns and renders a sized type for varchar-like columns', async () => {
    const driver = new FakeDriver('sqlsrv', [
      {
        name: 'id',
        type_name: 'bigint',
        length: 8,
        nullable: false,
        default: null,
        autoincrement: true,
        comment: null,
      },
      {
        name: 'name',
        type_name: 'nvarchar',
        length: 100,
        nullable: false,
        default: "('anonymous')",
        autoincrement: false,
        comment: 'the display name',
      },
    ])
    const inspector = new SchemaInspector(driver)

    const columns = await inspector.getColumns('users')

    expect(driver.calls[0]?.sql).toContain('sys.columns')
    expect(driver.calls[0]?.sql).toContain('schema_name()')
    expect(driver.calls[0]?.bindings).toEqual(['users'])
    expect(columns).toEqual([
      {
        name: 'id',
        type: 'bigint',
        nullable: false,
        default: null,
        autoIncrement: true,
        comment: null,
      },
      {
        name: 'name',
        type: 'nvarchar(100)',
        nullable: false,
        default: "('anonymous')",
        autoIncrement: false,
        comment: 'the display name',
      },
    ])
  })

  it('getIndexes compiles sys.indexes with real unique/primary booleans', async () => {
    const driver = new FakeDriver('sqlsrv', [
      { name: 'PK_users', columns: 'id', unique: true, primary: true },
    ])
    const indexes = await new SchemaInspector(driver).getIndexes('users')
    expect(driver.calls[0]?.sql).toContain('sys.indexes')
    expect(indexes).toEqual([{ name: 'pk_users', columns: ['id'], unique: true, primary: true }])
  })

  it('getForeignKeys compiles sys.foreign_keys and normalises underscored action descriptors', async () => {
    const driver = new FakeDriver('sqlsrv', [
      {
        name: 'FK_posts_accounts',
        columns: 'account_id',
        foreign_table: 'accounts',
        foreign_columns: 'id',
        on_update: 'NO_ACTION',
        on_delete: 'SET_NULL',
      },
    ])
    const foreignKeys = await new SchemaInspector(driver).getForeignKeys('posts')
    expect(driver.calls[0]?.sql).toContain('sys.foreign_keys')
    expect(foreignKeys).toEqual([
      {
        name: 'FK_posts_accounts',
        columns: ['account_id'],
        foreignTable: 'accounts',
        foreignColumns: ['id'],
        onUpdate: 'no action',
        onDelete: 'set null',
      },
    ])
  })
})
