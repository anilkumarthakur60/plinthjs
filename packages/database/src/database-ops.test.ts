import { describe, expect, it } from 'vitest'

import { Connection } from './connection'
import { Schema } from './schema'

import { sqliteConnection } from '.'

import type { Binding, Driver, Row, StatementResult } from './driver'

/**
 * A {@link Driver} stub for the three dialects this package cannot execute in tests. It records
 * every `select`/`statement` call and returns a queued row set per `select` call, in order - one
 * entry per query the code under test is expected to issue.
 */
class FakeDriver implements Driver {
  readonly selects: { sql: string; bindings: readonly Binding[] }[] = []
  readonly statements: { sql: string; bindings: readonly Binding[] }[] = []
  private readonly queue: Row[][]

  constructor(
    readonly dialect: string,
    ...responses: Row[][]
  ) {
    this.queue = responses
  }

  async select(sql: string, bindings: readonly Binding[] = []): Promise<Row[]> {
    this.selects.push({ sql, bindings })
    return this.queue.shift() ?? []
  }

  async statement(sql: string, bindings: readonly Binding[] = []): Promise<StatementResult> {
    this.statements.push({ sql, bindings })
    return { changes: 0, lastInsertId: 0 }
  }

  async close(): Promise<void> {}
}

describe('Schema.createDatabase / dropDatabaseIfExists', () => {
  it('compiles CREATE DATABASE / DROP DATABASE IF EXISTS per dialect', async () => {
    const mysql = new FakeDriver('mysql')
    await new Schema(new Connection(mysql)).createDatabase('shop')
    await new Schema(new Connection(mysql)).dropDatabaseIfExists('shop')
    expect(mysql.statements[0]?.sql).toBe('CREATE DATABASE `shop`')
    expect(mysql.statements[1]?.sql).toBe('DROP DATABASE IF EXISTS `shop`')

    const pgsql = new FakeDriver('pgsql')
    await new Schema(new Connection(pgsql)).createDatabase('shop')
    await new Schema(new Connection(pgsql)).dropDatabaseIfExists('shop')
    expect(pgsql.statements[0]?.sql).toBe('CREATE DATABASE "shop"')
    expect(pgsql.statements[1]?.sql).toBe('DROP DATABASE IF EXISTS "shop"')

    const sqlsrv = new FakeDriver('sqlsrv')
    await new Schema(new Connection(sqlsrv)).createDatabase('shop')
    await new Schema(new Connection(sqlsrv)).dropDatabaseIfExists('shop')
    expect(sqlsrv.statements[0]?.sql).toBe('CREATE DATABASE [shop]')
    expect(sqlsrv.statements[1]?.sql).toBe("IF DB_ID(N'shop') IS NOT NULL DROP DATABASE [shop]")
  })

  it('SQLite has no CREATE/DROP DATABASE statement - both throw a clear, dialect-specific error', async () => {
    const db = sqliteConnection()
    const schema = new Schema(db)
    await expect(schema.createDatabase('shop')).rejects.toThrow(/CREATE DATABASE/)
    await expect(schema.dropDatabaseIfExists('shop')).rejects.toThrow(/DROP DATABASE/)
    await db.close()
  })
})

describe('Schema.getSchemas', () => {
  it('MySQL/MariaDB: lists sibling databases, flagging the current one', async () => {
    const driver = new FakeDriver('mysql', [
      { name: 'app', default: 1 },
      { name: 'shop', default: 0 },
    ])
    const schema = new Schema(new Connection(driver))
    expect(await schema.getSchemas()).toEqual([
      { name: 'app', path: null, default: true },
      { name: 'shop', path: null, default: false },
    ])
  })

  it('Postgres: lists non-system schemas, flagging current_schema()', async () => {
    const driver = new FakeDriver('pgsql', [
      { name: 'public', default: true },
      { name: 'reporting', default: false },
    ])
    const schema = new Schema(new Connection(driver))
    expect(await schema.getSchemas()).toEqual([
      { name: 'public', path: null, default: true },
      { name: 'reporting', path: null, default: false },
    ])
  })

  it('SQL Server: lists schemas, flagging the session default', async () => {
    const driver = new FakeDriver('sqlsrv', [
      { name: 'dbo', default: 1 },
      { name: 'sales', default: 0 },
    ])
    const schema = new Schema(new Connection(driver))
    expect(await schema.getSchemas()).toEqual([
      { name: 'dbo', path: null, default: true },
      { name: 'sales', path: null, default: false },
    ])
  })

  it('SQLite: lists the attached databases via PRAGMA database_list (a real connection)', async () => {
    const db = sqliteConnection()
    const schema = new Schema(db)
    expect(await schema.getSchemas()).toEqual([{ name: 'main', path: null, default: true }])
    await db.close()
  })
})

describe('Schema.getCurrentSchemaName / getCurrentSchemaListing', () => {
  it('MySQL/MariaDB and SQLite have no such concept - both null', async () => {
    const mysqlSchema = new Schema(new Connection(new FakeDriver('mysql')))
    expect(await mysqlSchema.getCurrentSchemaName()).toBeNull()
    expect(await mysqlSchema.getCurrentSchemaListing()).toBeNull()

    const db = sqliteConnection()
    const sqliteSchema = new Schema(db)
    expect(await sqliteSchema.getCurrentSchemaName()).toBeNull()
    expect(await sqliteSchema.getCurrentSchemaListing()).toBeNull()
    await db.close()
  })

  it('Postgres: getCurrentSchemaListing parses search_path, resolving $user via current_user', async () => {
    const listingDriver = new FakeDriver(
      'pgsql',
      [{ search_path: '"$user", public, reporting' }],
      [{ name: 'ada' }],
    )
    const listingSchema = new Schema(new Connection(listingDriver))
    expect(await listingSchema.getCurrentSchemaListing()).toEqual(['ada', 'public', 'reporting'])
    expect(listingDriver.selects[1]?.sql).toBe('select current_user as name')

    const nameDriver = new FakeDriver(
      'pgsql',
      [{ search_path: '"$user", public' }],
      [{ name: 'ada' }],
    )
    const nameSchema = new Schema(new Connection(nameDriver))
    expect(await nameSchema.getCurrentSchemaName()).toBe('ada')
  })

  it('Postgres: search_path with no $user needs no extra current_user query', async () => {
    const driver = new FakeDriver('pgsql', [{ search_path: 'public' }])
    const schema = new Schema(new Connection(driver))
    expect(await schema.getCurrentSchemaName()).toBe('public')
    expect(driver.selects).toHaveLength(1)
  })

  it('SQL Server: getCurrentSchemaName is whichever getSchemas() row is flagged default; no search-path listing', async () => {
    const driver = new FakeDriver('sqlsrv', [
      { name: 'dbo', default: 1 },
      { name: 'sales', default: 0 },
    ])
    const schema = new Schema(new Connection(driver))
    expect(await schema.getCurrentSchemaName()).toBe('dbo')
    expect(await schema.getCurrentSchemaListing()).toBeNull()
  })
})

describe('Schema.parseSchemaAndTable', () => {
  it('splits an explicit "schema.table" reference', async () => {
    const schema = new Schema(new Connection(new FakeDriver('pgsql')))
    expect(await schema.parseSchemaAndTable('reporting.events')).toEqual(['reporting', 'events'])
  })

  it('a bare table has no schema by default', async () => {
    const schema = new Schema(new Connection(new FakeDriver('pgsql')))
    expect(await schema.parseSchemaAndTable('events')).toEqual([null, 'events'])
  })

  it('withDefaultSchema as a literal string fills in a bare table', async () => {
    const schema = new Schema(new Connection(new FakeDriver('pgsql')))
    expect(await schema.parseSchemaAndTable('events', 'reporting')).toEqual(['reporting', 'events'])
  })

  it('an explicit schema in the reference wins over withDefaultSchema', async () => {
    const schema = new Schema(new Connection(new FakeDriver('pgsql')))
    expect(await schema.parseSchemaAndTable('reporting.events', 'other')).toEqual([
      'reporting',
      'events',
    ])
  })

  it('withDefaultSchema: true resolves the live current schema', async () => {
    const driver = new FakeDriver('pgsql', [{ search_path: 'public' }])
    const schema = new Schema(new Connection(driver))
    expect(await schema.parseSchemaAndTable('events', true)).toEqual(['public', 'events'])
  })

  it('withDefaultSchema: true resolves to null on a dialect with no current-schema concept', async () => {
    const schema = new Schema(new Connection(new FakeDriver('mysql')))
    expect(await schema.parseSchemaAndTable('events', true)).toEqual([null, 'events'])
  })

  it('rejects a three-part reference', async () => {
    const schema = new Schema(new Connection(new FakeDriver('pgsql')))
    await expect(schema.parseSchemaAndTable('db.schema.table')).rejects.toThrow(/three-part/)
  })
})

describe('Schema.getTables / getViews with an explicit schema filter', () => {
  it('Postgres: a single schema compiles n.nspname = ..., several compile an IN-list', async () => {
    const driver = new FakeDriver('pgsql', [], [])
    const schema = new Schema(new Connection(driver))
    await schema.getTables('reporting')
    expect(driver.selects[0]?.sql).toContain("n.nspname = 'reporting'")
    await schema.getViews(['a', 'b'])
    expect(driver.selects[1]?.sql).toContain("schemaname in ('a', 'b')")
  })

  it('omitting schema keeps the pre-existing current_schema() default, unchanged', async () => {
    const driver = new FakeDriver('pgsql', [])
    const schema = new Schema(new Connection(driver))
    await schema.getTables()
    expect(driver.selects[0]?.sql).toContain('n.nspname = current_schema()')
  })

  it('SQL Server: filters by schema_name(...), appended to the existing unfiltered query', async () => {
    const driver = new FakeDriver('sqlsrv', [])
    const schema = new Schema(new Connection(driver))
    await schema.getTables('dbo')
    expect(driver.selects[0]?.sql).toContain("and schema_name(t.schema_id) = 'dbo'")
  })

  it('SQL Server: omitting schema keeps listing every schema, unchanged', async () => {
    const driver = new FakeDriver('sqlsrv', [])
    const schema = new Schema(new Connection(driver))
    await schema.getTables()
    expect(driver.selects[0]?.sql).not.toContain('schema_name(t.schema_id) =')
  })

  it('MySQL/MariaDB: filters by table_schema - a plain database-server query, not exotic here', async () => {
    const driver = new FakeDriver('mysql', [])
    const schema = new Schema(new Connection(driver))
    await schema.getTables('other_db')
    expect(driver.selects[0]?.sql).toContain("table_schema = 'other_db'")
  })

  it('SQLite: rejects an array schema - it can only query one attached database at a time', async () => {
    const db = sqliteConnection()
    const schema = new Schema(db)
    await expect(schema.getTables(['a', 'b'])).rejects.toThrow(/one attached schema at a time/)
    await db.close()
  })
})
