import { describe, expect, it } from 'vitest'

import { Connection } from './connection'
import { Blueprint, MariaDbSchemaGrammar, MySqlSchemaGrammar, Schema } from './schema'

import type { Binding, Driver, Row, StatementResult } from './driver'

/** A {@link Driver} that records the last compiled SQL instead of touching a database. */
class RecordingDriver implements Driver {
  lastSql = ''

  constructor(readonly dialect: string) {}

  select(sql: string): Promise<Row[]> {
    this.lastSql = sql
    return Promise.resolve([])
  }

  statement(sql: string): Promise<StatementResult> {
    this.lastSql = sql
    return Promise.resolve({ changes: 0, lastInsertId: 0 })
  }

  close(): Promise<void> {
    return Promise.resolve()
  }
}

// `MariaDbSchemaGrammar` is a thin subclass of `MySqlSchemaGrammar` — these tests assert only on
// what actually differs between the two, per the brief: a subclass that just repeats its parent's
// output earns nothing.
describe('MariaDbSchemaGrammar — only the divergence from MySQL', () => {
  const maria = new MariaDbSchemaGrammar()
  const mysql = new MySqlSchemaGrammar()

  it('gives uuid() a native UUID type, unlike MySQL which stores it as CHAR(36)', () => {
    const blueprint = new Blueprint('sessions')
    blueprint.uuid('token')
    expect(maria.compileCreate('sessions', blueprint)).toContain('`token` UUID NOT NULL')

    const mysqlBlueprint = new Blueprint('sessions')
    mysqlBlueprint.uuid('token')
    expect(mysql.compileCreate('sessions', mysqlBlueprint)).toContain('`token` CHAR(36) NOT NULL')
  })

  it('foreignUuid() picks up the same native UUID type through the shared columnType() path', () => {
    const blueprint = new Blueprint('posts')
    blueprint.foreignUuid('author_id')
    expect(maria.compileCreate('posts', blueprint)).toContain('`author_id` UUID NOT NULL')
  })

  it('inherits everything else from MySqlSchemaGrammar unchanged', () => {
    const blueprint = new Blueprint('users')
    blueprint.id()
    blueprint.string('name')
    blueprint.string('email').unique()
    blueprint.boolean('active').default(true)
    blueprint.timestamps()

    const mariaBlueprint = new Blueprint('users')
    mariaBlueprint.id()
    mariaBlueprint.string('name')
    mariaBlueprint.string('email').unique()
    mariaBlueprint.boolean('active').default(true)
    mariaBlueprint.timestamps()

    expect(maria.compileCreate('users', mariaBlueprint)).toBe(
      mysql.compileCreate('users', blueprint),
    )
  })

  it('wraps identifiers in backticks, inherited unchanged from MySqlSchemaGrammar', () => {
    expect(maria.wrap('users')).toBe('`users`')
  })

  it('the Schema facade selects MariaDbSchemaGrammar (not plain MySqlSchemaGrammar) for "mariadb"', async () => {
    const driver = new RecordingDriver('mariadb')
    const schema = new Schema(new Connection(driver))
    await schema.create('sessions', (table) => {
      table.uuid('token')
    })
    // Only MariaDbSchemaGrammar emits a native UUID column; MySqlSchemaGrammar would emit CHAR(36).
    expect(driver.lastSql).toContain('`token` UUID NOT NULL')
  })
})
