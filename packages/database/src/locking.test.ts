import { describe, expect, it } from 'vitest'

import { Grammar } from './grammar'
import { emptySpec } from './types'

import { sqliteConnection } from '.'

// Locking is asserted via the compiled SQL string: SQLite ignores row locks at runtime, so there
// is nothing to observe by executing — only the emitted clause matters.
const db = sqliteConnection()
const table = (): ReturnType<typeof db.table> => db.table('users')

describe('locking — compiled into the select', () => {
  it('lockForUpdate appends `for update`', () => {
    expect(table().where('id', 1).lockForUpdate().toSql()).toEqual({
      sql: 'select * from "users" where "id" = ? for update',
      bindings: [1],
    })
  })

  it('sharedLock appends `for share`', () => {
    expect(table().sharedLock().toSql().sql).toBe('select * from "users" for share')
  })

  it('the lock comes after order by / limit / offset', () => {
    const { sql } = table().orderBy('id').limit(10).offset(5).lockForUpdate().toSql()
    expect(sql).toBe('select * from "users" order by "id" asc limit 10 offset 5 for update')
  })

  it('the most recent lock call wins', () => {
    expect(table().lockForUpdate().sharedLock().toSql().sql).toBe('select * from "users" for share')
  })

  it('no lock clause is emitted by default', () => {
    expect(table().toSql().sql).toBe('select * from "users"')
  })

  it('a dialect that omits row locks (e.g. a SQLite-only grammar) emits nothing', () => {
    // A subclass whose `compileLock` returns '' models a grammar with no lock support; the spec
    // still carries the lock, but the compiled SQL has no clause.
    class NoLockGrammar extends Grammar {
      protected override compileLock(): string {
        return ''
      }
    }
    const spec = emptySpec('users')
    spec.lock = 'update'
    expect(new NoLockGrammar().compileSelect(spec).sql).toBe('select * from "users"')
    // The default grammar, by contrast, does emit the clause for the same spec.
    expect(new Grammar().compileSelect(spec).sql).toBe('select * from "users" for update')
  })
})
