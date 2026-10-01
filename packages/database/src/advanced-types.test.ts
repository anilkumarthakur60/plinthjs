import { describe, expect, it } from 'vitest'

import { Connection } from './connection'
import {
  Blueprint,
  MariaDbSchemaGrammar,
  MySqlSchemaGrammar,
  PostgresSchemaGrammar,
  Schema,
  SqlServerSchemaGrammar,
  SqliteSchemaGrammar,
} from './schema'

import type { Binding, Driver, Row, StatementResult } from './driver'

/** A {@link Driver} that records every statement instead of touching a database. */
class RecordingDriver implements Driver {
  readonly statements: { sql: string; bindings: readonly Binding[] }[] = []

  constructor(readonly dialect: string) {}

  async select(): Promise<Row[]> {
    return []
  }

  async statement(sql: string, bindings: readonly Binding[] = []): Promise<StatementResult> {
    this.statements.push({ sql, bindings })
    return { changes: 0, lastInsertId: 0 }
  }

  async close(): Promise<void> {}
}

describe('geometry() / geography() — spatial column types', () => {
  it('MySQL/MariaDB: a bare geometry, a whitelisted subtype, an unrecognised one, and an SRID suffix', () => {
    const mysql = new MySqlSchemaGrammar()

    const bare = new Blueprint('t')
    bare.geometry('shape')
    expect(mysql.compileCreate('t', bare)).toContain('`shape` geometry NOT NULL')

    const subtype = new Blueprint('t')
    subtype.geometry('shape', 'point')
    expect(mysql.compileCreate('t', subtype)).toContain('`shape` point NOT NULL')

    // An unrecognised subtype falls back to the bare `geometry` keyword, matching Laravel.
    const unknownSubtype = new Blueprint('t')
    unknownSubtype.geometry('shape', 'not-a-real-subtype')
    expect(mysql.compileCreate('t', unknownSubtype)).toContain('`shape` geometry NOT NULL')

    const withSrid = new Blueprint('t')
    withSrid.geometry('shape', 'point', 4326)
    expect(mysql.compileCreate('t', withSrid)).toContain('`shape` point srid 4326 NOT NULL')

    // geography() compiles identically to geometry() on MySQL/MariaDB — there is no separate type.
    // Its default SRID is 4326 (WGS 84), unlike geometry()'s 0 ("unspecified").
    const geography = new Blueprint('t')
    geography.geography('shape', 'polygon')
    expect(mysql.compileCreate('t', geography)).toContain('`shape` polygon srid 4326 NOT NULL')
  })

  it("MariaDB spells the SRID option ref_system_id=, not MySQL's srid", () => {
    const mariadb = new MariaDbSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.geometry('shape', 'point', 4326)
    expect(mariadb.compileCreate('t', blueprint)).toContain(
      '`shape` point ref_system_id=4326 NOT NULL',
    )
  })

  it('Postgres/PostGIS: bare geometry, geometry(subtype), geometry(subtype,srid), and geography', () => {
    const pg = new PostgresSchemaGrammar()

    const bare = new Blueprint('t')
    bare.geometry('shape')
    expect(pg.compileCreate('t', bare)).toContain('"shape" geometry NOT NULL')

    const subtype = new Blueprint('t')
    subtype.geometry('shape', 'Point')
    expect(pg.compileCreate('t', subtype)).toContain('"shape" geometry(point) NOT NULL')

    const withSrid = new Blueprint('t')
    withSrid.geometry('shape', 'point', 4326)
    expect(pg.compileCreate('t', withSrid)).toContain('"shape" geometry(point,4326) NOT NULL')

    const geography = new Blueprint('t')
    geography.geography('shape')
    expect(pg.compileCreate('t', geography)).toContain('"shape" geography NOT NULL')

    // geography()'s default SRID is 4326 (WGS 84), unlike geometry()'s 0 ("unspecified").
    const geographyWithSubtype = new Blueprint('t')
    geographyWithSubtype.geography('shape', 'point')
    expect(pg.compileCreate('t', geographyWithSubtype)).toContain(
      '"shape" geography(point,4326) NOT NULL',
    )
  })

  it('SQLite: a bare "geometry" keyword regardless of subtype/SRID (no spatial type system)', () => {
    const sqlite = new SqliteSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.geometry('shape', 'point', 4326)
    expect(sqlite.compileCreate('t', blueprint)).toContain('"shape" geometry NOT NULL')
  })

  it('SQL Server: a single GEOMETRY/GEOGRAPHY CLR type; subtype/SRID are accepted and ignored', () => {
    const sqlServer = new SqlServerSchemaGrammar()

    const geometry = new Blueprint('t')
    geometry.geometry('shape', 'point', 4326)
    expect(sqlServer.compileCreate('t', geometry)).toContain('[shape] GEOMETRY NOT NULL')

    const geography = new Blueprint('t')
    geography.geography('shape')
    expect(sqlServer.compileCreate('t', geography)).toContain('[shape] GEOGRAPHY NOT NULL')
  })
})

function vectorBlueprint(): Blueprint {
  const blueprint = new Blueprint('t')
  blueprint.vector('embedding')
  return blueprint
}

function tsvectorBlueprint(): Blueprint {
  const blueprint = new Blueprint('t')
  blueprint.tsvector('body')
  return blueprint
}

describe('vector() / tsvector() — pgvector embeddings and Postgres full-text', () => {
  it('Postgres: a bare vector, a fixed dimension, and tsvector', () => {
    const pg = new PostgresSchemaGrammar()

    const bare = new Blueprint('t')
    bare.vector('embedding')
    expect(pg.compileCreate('t', bare)).toContain('"embedding" vector NOT NULL')

    const sized = new Blueprint('t')
    sized.vector('embedding', 1536)
    expect(pg.compileCreate('t', sized)).toContain('"embedding" vector(1536) NOT NULL')

    const searchable = new Blueprint('t')
    searchable.tsvector('body')
    expect(pg.compileCreate('t', searchable)).toContain('"body" tsvector NOT NULL')
  })

  it('MySQL/MariaDB, SQL Server, and SQLite have no vector or tsvector type and throw a clear error', () => {
    expect(() => new MySqlSchemaGrammar().compileCreate('t', vectorBlueprint())).toThrow(
      /no native vector type/,
    )
    expect(() => new MySqlSchemaGrammar().compileCreate('t', tsvectorBlueprint())).toThrow(
      /tsvector type/,
    )
    expect(() => new MariaDbSchemaGrammar().compileCreate('t', vectorBlueprint())).toThrow(
      /no native vector type/,
    )
    expect(() => new SqlServerSchemaGrammar().compileCreate('t', vectorBlueprint())).toThrow(
      /no native vector/,
    )
    expect(() => new SqliteSchemaGrammar().compileCreate('t', vectorBlueprint())).toThrow(
      /no native vector/,
    )
  })
})

function vectorIndexBlueprint(): Blueprint {
  const blueprint = new Blueprint('t')
  blueprint.string('embedding')
  blueprint.vectorIndex('embedding')
  return blueprint
}

describe('vectorIndex() — HNSW approximate-nearest-neighbour index', () => {
  it('Postgres compiles CREATE INDEX ... USING hnsw (col vector_cosine_ops)', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('embeddings')
    blueprint.vector('embedding', 1536)
    blueprint.vectorIndex('embedding')
    expect(pg.compileIndexes('embeddings', blueprint)).toEqual([
      'CREATE INDEX "embeddings_embedding_vectorindex" ON "embeddings" USING hnsw ("embedding" vector_cosine_ops)',
    ])
  })

  it('an explicit name is honoured', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('embeddings')
    blueprint.vector('embedding', 1536)
    blueprint.vectorIndex('embedding', 'embeddings_ann_idx')
    expect(pg.compileIndexes('embeddings', blueprint)).toEqual([
      'CREATE INDEX "embeddings_ann_idx" ON "embeddings" USING hnsw ("embedding" vector_cosine_ops)',
    ])
  })

  it('MySQL/MariaDB, SQL Server, and SQLite have no pgvector-style vector index and throw', () => {
    expect(() => new MySqlSchemaGrammar().compileIndexes('t', vectorIndexBlueprint())).toThrow(
      /pgvector/,
    )
    expect(() => new SqlServerSchemaGrammar().compileIndexes('t', vectorIndexBlueprint())).toThrow(
      /pgvector/,
    )
    expect(() => new SqliteSchemaGrammar().compileIndexes('t', vectorIndexBlueprint())).toThrow(
      /pgvector/,
    )
  })
})

describe('index modifiers — algorithm, online, language, nullsNotDistinct, deferrable, initiallyImmediate', () => {
  it('MySQL: index()/unique() take an algorithm and compile a USING clause', () => {
    const mysql = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('email')
    blueprint.index('email', undefined, 'hash')
    expect(mysql.compileIndexes('t', blueprint)).toEqual([
      'CREATE INDEX `t_email_index` USING hash ON `t` (`email`)',
    ])
  })

  it('an index with no algorithm compiles exactly as before this modifier existed', () => {
    const mysql = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('email')
    blueprint.index('email')
    expect(mysql.compileIndexes('t', blueprint)).toEqual([
      'CREATE INDEX `t_email_index` ON `t` (`email`)',
    ])
  })

  it('Postgres: online() compiles CONCURRENTLY, algorithm compiles a USING clause', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('email')
    blueprint.index('email', undefined, 'hash').online()
    expect(pg.compileIndexes('t', blueprint)).toEqual([
      'CREATE INDEX CONCURRENTLY "t_email_index" ON "t" USING hash ("email")',
    ])
  })

  it('Postgres: fullText().language() picks the tsvector search configuration', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.text('body')
    blueprint.fullText('body').language('french')
    expect(pg.compileIndexes('t', blueprint)).toEqual([
      `CREATE INDEX "t_body_fulltext" ON "t" USING GIN ((to_tsvector('french', "body")))`,
    ])
  })

  it('Postgres: unique().nullsNotDistinct() appends NULLS NOT DISTINCT to the plain index form', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('slug')
    blueprint.unique('slug').nullsNotDistinct()
    expect(pg.compileIndexes('t', blueprint)).toEqual([
      'CREATE UNIQUE INDEX "t_slug_unique" ON "t" ("slug") NULLS NOT DISTINCT',
    ])
  })

  it('Postgres: unique().deferrable() switches to an ADD CONSTRAINT ... UNIQUE DEFERRABLE form', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('slug')
    blueprint.unique('slug').deferrable().initiallyImmediate(false)
    expect(pg.compileIndexes('t', blueprint)).toEqual([
      'ALTER TABLE "t" ADD CONSTRAINT "t_slug_unique" UNIQUE ("slug") DEFERRABLE INITIALLY DEFERRED',
    ])
  })

  it('a plain unique() with no deferrable() keeps the existing CREATE UNIQUE INDEX form, unchanged', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('slug')
    blueprint.unique('slug')
    expect(pg.compileIndexes('t', blueprint)).toEqual([
      'CREATE UNIQUE INDEX "t_slug_unique" ON "t" ("slug")',
    ])
  })
})

describe('column DDL modifiers — invisible, lock, instant, persisted', () => {
  it('MySQL: invisible() adds an INVISIBLE column modifier', () => {
    const mysql = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('secret').invisible()
    expect(mysql.compileCreate('t', blueprint)).toContain(
      '`secret` VARCHAR(255) NOT NULL INVISIBLE',
    )
  })

  it('MySQL: instant()/lock() append ALGORITHM=INSTANT/LOCK=<mode> to an ADD COLUMN', () => {
    const mysql = new MySqlSchemaGrammar()
    const added = new Blueprint('t')
    const column = added.string('note').instant().lock('none')
    const single = new Blueprint('t')
    single.columns.push(column)
    expect(mysql.compileAdd('t', single)).toBe(
      'ALTER TABLE `t` ADD COLUMN `note` VARCHAR(255) NOT NULL, ALGORITHM=INSTANT, LOCK=NONE',
    )
  })

  it('an ADD COLUMN with neither instant() nor lock() compiles exactly as before either existed', () => {
    const mysql = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.string('note')
    expect(mysql.compileAdd('t', blueprint)).toBe(
      'ALTER TABLE `t` ADD COLUMN `note` VARCHAR(255) NOT NULL',
    )
  })

  it('MySQL: change() also honours instant()/lock()', () => {
    const mysql = new MySqlSchemaGrammar()
    const column = new Blueprint('t').string('note').instant().lock('shared').change()
    expect(mysql.compileChange('t', column)).toEqual([
      'ALTER TABLE `t` MODIFY `note` VARCHAR(255) NOT NULL, ALGORITHM=INSTANT, LOCK=SHARED',
    ])
  })

  it('MySQL: adding a foreign key honours lock()', () => {
    const mysql = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.foreign('user_id').references('id').on('users').lock('none')
    const foreign = blueprint.foreignKeys[0]!
    expect(mysql.compileAddForeignKey('posts', foreign)).toBe(
      'ALTER TABLE `posts` ADD CONSTRAINT `posts_user_id_foreign` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`), LOCK=NONE',
    )
  })

  it('Postgres: adding a foreign key honours deferrable()/initiallyImmediate()', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.foreign('user_id').references('id').on('users').deferrable().initiallyImmediate()
    const foreign = blueprint.foreignKeys[0]!
    expect(pg.compileAddForeignKey('posts', foreign)).toBe(
      'ALTER TABLE "posts" ADD CONSTRAINT "posts_user_id_foreign" FOREIGN KEY ("user_id") REFERENCES "users" ("id") DEFERRABLE INITIALLY IMMEDIATE',
    )
  })

  it('a foreign key with neither deferrable() nor lock() compiles exactly as before either existed', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('posts')
    blueprint.foreign('user_id').references('id').on('users')
    const foreign = blueprint.foreignKeys[0]!
    expect(pg.compileAddForeignKey('posts', foreign)).toBe(
      'ALTER TABLE "posts" ADD CONSTRAINT "posts_user_id_foreign" FOREIGN KEY ("user_id") REFERENCES "users" ("id")',
    )
  })

  it('SQL Server: persisted() upgrades a virtualAs() column to PERSISTED, matching storedAs()', () => {
    const sqlServer = new SqlServerSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.integer('a')
    blueprint.integer('b')
    blueprint.integer('total').virtualAs('a + b').persisted()
    expect(sqlServer.compileCreate('t', blueprint)).toContain('[total] AS (a + b) PERSISTED')
  })

  it('virtualAs() with no persisted() stays a non-persisted computed column, unchanged', () => {
    const sqlServer = new SqlServerSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.integer('a')
    blueprint.integer('total').virtualAs('a * 2')
    const sql = sqlServer.compileCreate('t', blueprint)
    expect(sql).toContain('[total] AS (a * 2)')
    expect(sql).not.toContain('PERSISTED')
  })
})

describe('Postgres identity columns — generatedAs(), always(), startingValue()/from()', () => {
  it('bare generatedAs() compiles GENERATED BY DEFAULT AS IDENTITY', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.bigInteger('id').generatedAs()
    expect(pg.compileCreate('t', blueprint)).toContain(
      '"id" BIGINT NOT NULL GENERATED BY DEFAULT AS IDENTITY',
    )
  })

  it('always() switches to GENERATED ALWAYS AS IDENTITY', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.bigInteger('id').generatedAs().always()
    expect(pg.compileCreate('t', blueprint)).toContain(
      '"id" BIGINT NOT NULL GENERATED ALWAYS AS IDENTITY',
    )
  })

  it('a sequence-option string compiles inside the IDENTITY clause', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('t')
    blueprint.bigInteger('id').generatedAs('increment by 10 start with 1000')
    expect(pg.compileCreate('t', blueprint)).toContain(
      '"id" BIGINT NOT NULL GENERATED BY DEFAULT AS IDENTITY (increment by 10 start with 1000)',
    )
  })

  it('startingValue() compiles a setval() seed statement (Postgres)', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('accounts')
    blueprint.id().startingValue(1000)
    expect(pg.compileAutoIncrementStartingValues('accounts', blueprint)).toEqual([
      `select setval(pg_get_serial_sequence('"accounts"', 'id'), 1000, false)`,
    ])
  })

  it('from() is an alias for startingValue()', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('accounts')
    blueprint.id().from(1000)
    expect(pg.compileAutoIncrementStartingValues('accounts', blueprint)).toEqual([
      `select setval(pg_get_serial_sequence('"accounts"', 'id'), 1000, false)`,
    ])
  })

  it('startingValue() compiles ALTER TABLE ... AUTO_INCREMENT = <n> (MySQL)', () => {
    const mysql = new MySqlSchemaGrammar()
    const blueprint = new Blueprint('accounts')
    blueprint.id().startingValue(1000)
    expect(mysql.compileAutoIncrementStartingValues('accounts', blueprint)).toEqual([
      'ALTER TABLE `accounts` AUTO_INCREMENT = 1000',
    ])
  })

  it('a column with no startingValue() produces no seed statement', () => {
    const pg = new PostgresSchemaGrammar()
    const blueprint = new Blueprint('accounts')
    blueprint.id()
    expect(pg.compileAutoIncrementStartingValues('accounts', blueprint)).toEqual([])
  })

  it('SQLite/SQL Server have no compileAutoIncrementStartingValues override — always []', () => {
    const blueprint = new Blueprint('accounts')
    blueprint.id().startingValue(1000)
    expect(
      new SqliteSchemaGrammar().compileAutoIncrementStartingValues('accounts', blueprint),
    ).toEqual([])
    expect(
      new SqlServerSchemaGrammar().compileAutoIncrementStartingValues('accounts', blueprint),
    ).toEqual([])
  })

  it('Schema.create() runs the seed statement right after the table and its indexes', async () => {
    const driver = new RecordingDriver('mysql')
    const schema = new Schema(new Connection(driver))
    await schema.create('accounts', (t) => {
      t.id().startingValue(1000)
    })
    expect(driver.statements.at(-1)?.sql).toBe('ALTER TABLE `accounts` AUTO_INCREMENT = 1000')
  })
})
