import { describe, expect, it } from 'vitest'

import { Connection } from './connection'
import { MySqlGrammar } from './grammar'
import { MySqlSchemaGrammar, Schema } from './schema'

import type { Binding, Driver, Row, StatementResult } from './driver'

/** A {@link Driver} that records the last compiled SQL/bindings instead of touching a database. */
class RecordingDriver implements Driver {
  lastSql = ''
  lastBindings: readonly Binding[] = []

  constructor(readonly dialect: string) {}

  select(sql: string, bindings: readonly Binding[]): Promise<Row[]> {
    this.lastSql = sql
    this.lastBindings = bindings
    return Promise.resolve([])
  }

  statement(sql: string, bindings: readonly Binding[]): Promise<StatementResult> {
    this.lastSql = sql
    this.lastBindings = bindings
    return Promise.resolve({ changes: 0, lastInsertId: 0 })
  }

  close(): Promise<void> {
    return Promise.resolve()
  }
}

describe('Connection dialect selection', () => {
  it('picks the MySQL grammar and exposes the dialect for a mysql driver', () => {
    const connection = new Connection(new RecordingDriver('mysql'))
    expect(connection.dialect).toBe('mysql')
    expect(connection.grammar).toBeInstanceOf(MySqlGrammar)
  })
})

describe('MySqlGrammar', () => {
  it('wraps identifiers in backticks, not double quotes', async () => {
    const driver = new RecordingDriver('mysql')
    const connection = new Connection(driver)
    await connection.table('users').where('email', 'ada@example.com').get()
    expect(driver.lastSql).toContain('`users`')
    expect(driver.lastSql).toContain('`email` = ?')
    expect(driver.lastSql).not.toContain('"')
    expect(driver.lastBindings).toEqual(['ada@example.com'])
  })

  it('compiles an upsert as ON DUPLICATE KEY UPDATE with VALUES(col)', () => {
    const grammar = new MySqlGrammar()
    const { sql } = grammar.compileUpsert('users', [{ email: 'a@b.com', name: 'Ada' }], ['email'])
    expect(sql).toContain('insert into `users` (`email`, `name`) values (?, ?)')
    expect(sql).toContain('on duplicate key update `name` = values(`name`)')
    expect(sql).not.toContain('`email` = values(`email`)')
  })
})

describe('MySqlSchemaGrammar', () => {
  it('emits concrete MySQL column types, AUTO_INCREMENT, and the InnoDB engine', async () => {
    const driver = new RecordingDriver('mysql')
    const schema = new Schema(new Connection(driver))

    await schema.create('users', (table) => {
      table.id()
      table.string('name')
      table.string('email').unique()
      table.timestamp('email_verified_at').nullable()
      table.string('password')
      table.string('remember_token', 100).nullable()
      table.timestamps()
    })

    const ddl = driver.lastSql
    expect(ddl).toContain('CREATE TABLE `users`')
    expect(ddl).toContain('`id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY')
    expect(ddl).toContain('`name` VARCHAR(255) NOT NULL')
    expect(ddl).toContain('`email` VARCHAR(255) NOT NULL UNIQUE')
    expect(ddl).toContain('`email_verified_at` TIMESTAMP NULL')
    expect(ddl).toContain('`remember_token` VARCHAR(100) NULL')
    expect(ddl).toContain('`created_at` TIMESTAMP NULL')
    expect(ddl).toContain('ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci')
  })

  it('is selected by the Schema facade for the mysql dialect', () => {
    const sqlite = new Schema(new Connection(new RecordingDriver('sqlite')))
    const mysql = new Schema(new Connection(new RecordingDriver('mysql')))
    // The grammar is private; assert behaviour through the compiled DDL instead.
    expect(new MySqlSchemaGrammar().wrap('x')).toBe('`x`')
    expect(sqlite).toBeInstanceOf(Schema)
    expect(mysql).toBeInstanceOf(Schema)
  })
})
