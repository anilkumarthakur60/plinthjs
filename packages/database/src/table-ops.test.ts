/**
 * Table-level schema operations: adding a foreign key to an existing table (the port's worst
 * silent-failure gap — see the regression test below), table rename, composite primary keys, and
 * the composite/named foreign-key + full eight-shorthand widening of `ForeignKeyDefinition`.
 *
 * Compile-only assertions go straight through a grammar instance or a `RecordingDriver`-backed
 * `Connection`, matching `mariadb-schema.test.ts`'s/`mysql-grammar.test.ts`'s style. The
 * silent-failure regression and the composite-primary-key enforcement round trip run against the
 * real `node:sqlite` driver, because a round trip proves the constraint is actually there (or
 * actually refused) far more than an asserted string does.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Connection } from './connection'
import {
  Blueprint,
  MySqlSchemaGrammar,
  PostgresSchemaGrammar,
  Schema,
  SqliteSchemaGrammar,
  SqlServerSchemaGrammar,
} from './schema'

import { sqliteConnection } from '.'

import type { Binding, Driver, Row, StatementResult } from './driver'

/** A {@link Driver} that records every statement run against it, in order, instead of touching a database. */
class RecordingDriver implements Driver {
  statements: string[] = []

  constructor(readonly dialect: string) {}

  select(sql: string, _bindings: readonly Binding[]): Promise<Row[]> {
    this.statements.push(sql)
    return Promise.resolve([])
  }

  statement(sql: string, _bindings: readonly Binding[]): Promise<StatementResult> {
    this.statements.push(sql)
    return Promise.resolve({ changes: 0, lastInsertId: 0 })
  }

  close(): Promise<void> {
    return Promise.resolve()
  }
}

describe('Blueprint — collected data for the new table-level operations', () => {
  it('foreign() accepts a single column (unchanged) and a composite array, plus an explicit name', () => {
    const single = new Blueprint('posts')
    single.foreign('user_id').references('id').on('users')
    expect(single.foreignKeys[0]).toMatchObject({
      columns: ['user_id'],
      referencesColumns: ['id'],
      onTable: 'users',
      name: 'posts_user_id_foreign',
    })

    const composite = new Blueprint('role_user')
    composite
      .foreign(['role_id', 'user_id'], 'role_user_composite_fk')
      .references(['a', 'b'])
      .on('x')
    expect(composite.foreignKeys[0]).toMatchObject({
      columns: ['role_id', 'user_id'],
      referencesColumns: ['a', 'b'],
      onTable: 'x',
      name: 'role_user_composite_fk',
    })
  })

  it('foreign() without an explicit name defaults it the same way dropForeign()/index() do', () => {
    const blueprint = new Blueprint('role_user')
    blueprint.foreign(['role_id', 'user_id']).references(['id']).on('x')
    expect(blueprint.foreignKeys[0]?.name).toBe('role_user_role_id_user_id_foreign')
  })

  it('all eight ON DELETE/ON UPDATE shorthands set the right action — the port used to have only four', () => {
    const blueprint = new Blueprint('posts')
    blueprint.foreign('a').references('id').on('x').restrictOnUpdate()
    blueprint.foreign('b').references('id').on('x').nullOnUpdate()
    blueprint.foreign('c').references('id').on('x').noActionOnUpdate()
    blueprint.foreign('d').references('id').on('x').noActionOnDelete()
    expect(blueprint.foreignKeys.map((f) => f.onUpdateAction)).toEqual([
      'restrict',
      'set null',
      'no action',
      undefined,
    ])
    expect(blueprint.foreignKeys[3]?.onDeleteAction).toBe('no action')
  })

  it('primary() declares a table-level index of type "primary", excluded from collectIndexes()', () => {
    const blueprint = new Blueprint('role_user')
    blueprint.primary(['role_id', 'user_id'])
    expect(blueprint.primaryKeys()).toEqual([
      {
        type: 'primary',
        columns: ['role_id', 'user_id'],
        name: 'role_user_role_id_user_id_primary',
      },
    ])
    expect(blueprint.collectIndexes()).toEqual([])
  })

  it('rename() records the target table name; Schema.table() runs it first', () => {
    const blueprint = new Blueprint('posts')
    expect(blueprint.renameToTable).toBeUndefined()
    blueprint.rename('articles')
    expect(blueprint.renameToTable).toBe('articles')
  })
})

describe('compileAddForeignKey — the ALTER TABLE ... ADD CONSTRAINT this port was missing', () => {
  const foreign = {
    columns: ['user_id'],
    referencesColumns: ['id'],
    onTable: 'users',
    name: 'posts_user_id_foreign',
    onDeleteAction: 'cascade' as const,
  }

  it('MySQL', () => {
    expect(new MySqlSchemaGrammar().compileAddForeignKey('posts', foreign)).toBe(
      'ALTER TABLE `posts` ADD CONSTRAINT `posts_user_id_foreign` FOREIGN KEY (`user_id`) ' +
        'REFERENCES `users` (`id`) ON DELETE cascade',
    )
  })

  it('Postgres', () => {
    expect(new PostgresSchemaGrammar().compileAddForeignKey('posts', foreign)).toBe(
      'ALTER TABLE "posts" ADD CONSTRAINT "posts_user_id_foreign" FOREIGN KEY ("user_id") ' +
        'REFERENCES "users" ("id") ON DELETE cascade',
    )
  })

  it('SQL Server', () => {
    expect(new SqlServerSchemaGrammar().compileAddForeignKey('posts', foreign)).toBe(
      'ALTER TABLE [posts] ADD CONSTRAINT [posts_user_id_foreign] FOREIGN KEY ([user_id]) ' +
        'REFERENCES [users] ([id]) ON DELETE cascade',
    )
  })

  it('a composite foreign key columnizes both sides', () => {
    const composite = {
      columns: ['order_id', 'product_id'],
      referencesColumns: ['order_id', 'product_id'],
      onTable: 'orders_products',
      name: 'order_items_order_id_product_id_foreign',
    }
    expect(new MySqlSchemaGrammar().compileAddForeignKey('order_items', composite)).toBe(
      'ALTER TABLE `order_items` ADD CONSTRAINT `order_items_order_id_product_id_foreign` ' +
        'FOREIGN KEY (`order_id`, `product_id`) REFERENCES `orders_products` (`order_id`, `product_id`)',
    )
  })

  it('SQLite refuses — it can only declare a foreign key inline at CREATE TABLE time', () => {
    const grammar = new SqliteSchemaGrammar()
    expect(() => grammar.compileAddForeignKey('posts', foreign)).toThrow(
      /SQLite cannot add a foreign key to an existing table/,
    )
    expect(() => grammar.compileAddForeignKey('posts', foreign)).toThrow(
      /"posts", column "user_id"/,
    )
  })
})

describe('compileAddPrimaryKey — the ALTER TABLE ... ADD PRIMARY KEY counterpart', () => {
  const index = {
    type: 'primary' as const,
    columns: ['role_id', 'user_id'],
    name: 'role_user_role_id_user_id_primary',
  }

  it('MySQL/Postgres add an unnamed primary key', () => {
    expect(new MySqlSchemaGrammar().compileAddPrimaryKey('role_user', index)).toBe(
      'ALTER TABLE `role_user` ADD PRIMARY KEY (`role_id`, `user_id`)',
    )
    expect(new PostgresSchemaGrammar().compileAddPrimaryKey('role_user', index)).toBe(
      'ALTER TABLE "role_user" ADD PRIMARY KEY ("role_id", "user_id")',
    )
  })

  it('SQL Server names the constraint explicitly', () => {
    expect(new SqlServerSchemaGrammar().compileAddPrimaryKey('role_user', index)).toBe(
      'ALTER TABLE [role_user] ADD CONSTRAINT [role_user_role_id_user_id_primary] ' +
        'PRIMARY KEY ([role_id], [user_id])',
    )
  })

  it('SQLite refuses — a primary key is part of the table’s declared shape, never ALTERed on', () => {
    const grammar = new SqliteSchemaGrammar()
    expect(() => grammar.compileAddPrimaryKey('role_user', index)).toThrow(
      /SQLite cannot add a primary key to an existing table/,
    )
  })
})

describe('compileRename — table rename, bread-and-butter DDL with no workaround before this', () => {
  it('MySQL uses RENAME TABLE ... TO ..., not ALTER TABLE', () => {
    expect(new MySqlSchemaGrammar().compileRename('posts', 'articles')).toBe(
      'RENAME TABLE `posts` TO `articles`',
    )
  })

  it('Postgres and SQLite both use ALTER TABLE ... RENAME TO ...', () => {
    expect(new PostgresSchemaGrammar().compileRename('posts', 'articles')).toBe(
      'ALTER TABLE "posts" RENAME TO "articles"',
    )
    expect(new SqliteSchemaGrammar().compileRename('posts', 'articles')).toBe(
      'ALTER TABLE "posts" RENAME TO "articles"',
    )
  })

  it('SQL Server uses sp_rename, quoting the old (bracketed) name as a string literal', () => {
    expect(new SqlServerSchemaGrammar().compileRename('posts', 'articles')).toBe(
      "sp_rename N'[posts]', [articles]",
    )
  })
})

function pivotBlueprint(): Blueprint {
  const blueprint = new Blueprint('role_user')
  blueprint.unsignedBigInteger('role_id')
  blueprint.unsignedBigInteger('user_id')
  blueprint.primary(['role_id', 'user_id'])
  return blueprint
}

describe('Blueprint.primary() — one table-level PRIMARY KEY clause per dialect, the pivot-table fix', () => {
  it('SQLite inlines it into CREATE TABLE — there is no ALTER form to add one later', () => {
    const sql = new SqliteSchemaGrammar().compileCreate('role_user', pivotBlueprint())
    expect(sql).toBe(
      'CREATE TABLE "role_user" (' +
        '"role_id" INTEGER NOT NULL, "user_id" INTEGER NOT NULL, ' +
        'PRIMARY KEY ("role_id", "user_id"))',
    )
  })

  it('MySQL inlines an unnamed table-level PRIMARY KEY, alongside the ENGINE/CHARSET suffix', () => {
    const sql = new MySqlSchemaGrammar().compileCreate('role_user', pivotBlueprint())
    expect(sql).toBe(
      'CREATE TABLE `role_user` (' +
        '`role_id` BIGINT UNSIGNED NOT NULL, `user_id` BIGINT UNSIGNED NOT NULL, ' +
        'PRIMARY KEY (`role_id`, `user_id`)) ' +
        'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
    )
  })

  it('Postgres inlines an unnamed table-level PRIMARY KEY too', () => {
    const sql = new PostgresSchemaGrammar().compileCreate('role_user', pivotBlueprint())
    expect(sql).toBe(
      'CREATE TABLE "role_user" (' +
        '"role_id" BIGINT NOT NULL, "user_id" BIGINT NOT NULL, ' +
        'PRIMARY KEY ("role_id", "user_id"))',
    )
  })

  it('SQL Server names the constraint explicitly, matching compileAddPrimaryKey', () => {
    const sql = new SqlServerSchemaGrammar().compileCreate('role_user', pivotBlueprint())
    expect(sql).toBe(
      'CREATE TABLE [role_user] (' +
        '[role_id] BIGINT NOT NULL, [user_id] BIGINT NOT NULL, ' +
        'CONSTRAINT [role_user_role_id_user_id_primary] PRIMARY KEY ([role_id], [user_id]))',
    )
  })

  it('a column-level .primary() on two columns (SQLite’s existing merge) is untouched by the new table-level path', () => {
    const blueprint = new Blueprint('t')
    blueprint.string('a').primary()
    blueprint.string('b').primary()
    const grammar = new SqliteSchemaGrammar()
    // No table-level `.primary()` call here, so `primaryKeys()` is empty and this exercises only
    // the pre-existing `primaryKeyClause()` (column-flag) merge path, not `explicitPrimaryKeyClause`.
    expect(blueprint.primaryKeys()).toEqual([])
    expect(grammar.compileCreate('t', blueprint)).toBe(
      'CREATE TABLE "t" ("a" VARCHAR NOT NULL, "b" VARCHAR NOT NULL, PRIMARY KEY ("a", "b"))',
    )
  })
})

describe('Schema.table() wiring — foreignKeys and primaryKeys are no longer dropped on the floor', () => {
  it(
    'THE REGRESSION TEST: a constrained foreignId added via Schema.table() actually emits ' +
      'ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY (MySQL) — it used to add the column and ' +
      'throw nothing, creating no constraint at all',
    async () => {
      const driver = new RecordingDriver('mysql')
      const schema = new Schema(new Connection(driver))

      await schema.table('posts', (t) => {
        t.foreignId('user_id').constrained().cascadeOnDelete()
      })

      expect(driver.statements).toEqual([
        'ALTER TABLE `posts` ADD COLUMN `user_id` BIGINT UNSIGNED NOT NULL',
        'ALTER TABLE `posts` ADD CONSTRAINT `posts_user_id_foreign` FOREIGN KEY (`user_id`) ' +
          'REFERENCES `users` (`id`) ON DELETE cascade',
      ])
    },
  )

  it('the same wiring holds for Postgres and SQL Server', async () => {
    const pg = new RecordingDriver('pgsql')
    await new Schema(new Connection(pg)).table('posts', (t) => {
      t.foreignId('user_id').constrained()
    })
    expect(pg.statements[1]).toBe(
      'ALTER TABLE "posts" ADD CONSTRAINT "posts_user_id_foreign" FOREIGN KEY ("user_id") ' +
        'REFERENCES "users" ("id")',
    )

    const mssql = new RecordingDriver('sqlsrv')
    await new Schema(new Connection(mssql)).table('posts', (t) => {
      t.foreignId('user_id').constrained()
    })
    expect(mssql.statements[1]).toBe(
      'ALTER TABLE [posts] ADD CONSTRAINT [posts_user_id_foreign] FOREIGN KEY ([user_id]) ' +
        'REFERENCES [users] ([id])',
    )
  })

  it("SQLite's refusal surfaces through Schema.table() instead of being swallowed — the same bug, SQLite side", async () => {
    const db = sqliteConnection()
    const schema = new Schema(db)
    await schema.create('users', (t) => t.id())
    await schema.create('posts', (t) => t.id())

    await expect(
      schema.table('posts', (t) => t.foreignId('user_id').constrained()),
    ).rejects.toThrow(/SQLite cannot add a foreign key to an existing table/)

    // And NOTHING was applied — not even the column. `compileTableStatements` builds the whole
    // statement list before `table()` executes any of it, so SQLite's refusal happens at compile
    // time and the loop never starts. That is the better of the two behaviours: adding the column
    // and then refusing the constraint would leave the table in a shape the migration never
    // intended and its own down() would not expect.
    expect(await schema.hasColumn('posts', 'user_id')).toBe(false)
    await db.close()
  })

  it('Schema.table() with .primary() emits ALTER TABLE ... ADD PRIMARY KEY (MySQL)', async () => {
    const driver = new RecordingDriver('mysql')
    await new Schema(new Connection(driver)).table('role_user', (t) => {
      t.primary(['role_id', 'user_id'])
    })
    expect(driver.statements).toEqual([
      'ALTER TABLE `role_user` ADD PRIMARY KEY (`role_id`, `user_id`)',
    ])
  })

  it('Schema.table() compiles Blueprint.rename() through the same grammar.compileRename() Schema.rename() uses', async () => {
    const driver = new RecordingDriver('mysql')
    await new Schema(new Connection(driver)).table('posts', (t) => {
      t.rename('articles')
    })
    expect(driver.statements).toEqual(['RENAME TABLE `posts` TO `articles`'])
  })
})

describe('Schema.rename() — round trip against node:sqlite', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('renames a live table; the old name is gone, the new one has the same data', async () => {
    await schema.create('posts', (t) => {
      t.id()
      t.string('title')
    })
    await db.table('posts').insert({ title: 'hello' })

    await schema.rename('posts', 'articles')

    expect(await schema.hasTable('posts')).toBe(false)
    expect(await schema.hasTable('articles')).toBe(true)
    expect(await db.table('articles').count()).toBe(1)
  })
})

describe('composite primary key — round trip against node:sqlite', () => {
  let db: Connection
  let schema: Schema

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('a pivot table enforces the composite key as a real UNIQUE constraint', async () => {
    await schema.create('role_user', (t) => {
      t.unsignedBigInteger('role_id')
      t.unsignedBigInteger('user_id')
      t.primary(['role_id', 'user_id'])
    })

    await db.table('role_user').insert({ role_id: 1, user_id: 1 })
    await expect(db.table('role_user').insert({ role_id: 1, user_id: 1 })).rejects.toThrow(
      /UNIQUE|PRIMARY KEY/i,
    )
    // A different pairing sharing one column with the first row is not a duplicate.
    await db.table('role_user').insert({ role_id: 1, user_id: 2 })
    expect(await db.table('role_user').count()).toBe(2)
  })

  it('Schema.table() refuses to retrofit one onto a live table — there is no ALTER form', async () => {
    await schema.create('role_user', (t) => {
      t.unsignedBigInteger('role_id')
      t.unsignedBigInteger('user_id')
    })
    await expect(
      schema.table('role_user', (t) => t.primary(['role_id', 'user_id'])),
    ).rejects.toThrow(/SQLite cannot add a primary key to an existing table/)
  })
})

describe('defects the second verifier pass caught', () => {
  it('a rename rebinds the table name for every statement after it', async () => {
    const db = sqliteConnection()
    const schema = new Schema(db)
    await schema.create('posts', (t) => t.id())

    // The rename runs first, so the ALTER after it has to address the new name. Without
    // rebinding, this tried to alter a table that no longer existed under the old one.
    await schema.table('posts', (t) => {
      t.rename('articles')
      t.string('slug').nullable()
    })

    expect(await schema.hasTable('articles')).toBe(true)
    expect(await schema.hasTable('posts')).toBe(false)
    expect(await schema.hasColumn('articles', 'slug')).toBe(true)
    await db.close()
  })

  it('createIfNotExists builds the indexes too, not just the table', async () => {
    const db = sqliteConnection()
    const schema = new Schema(db)

    await schema.createIfNotExists('users', (t) => {
      t.id()
      t.string('email')
      t.index('email')
    })

    // It used to run CREATE and the table comment and nothing else, so the table came out with
    // none of its indexes — and looked perfectly fine until someone queried it.
    expect(await schema.hasIndex('users', ['email'])).toBe(true)
    await db.close()
  })
})
