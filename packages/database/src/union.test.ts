import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

const db = sqliteConnection()
const table = (name = 'users'): ReturnType<Connection['table']> => db.table(name)

describe('union - SQL compilation', () => {
  // The SQLite grammar wraps each compound operand as `select * from (...)` (SQLite rejects a bare
  // `(select ...) union (select ...)`); the resulting query combines the two as expected.
  it('wraps both sides and merges bindings', () => {
    const first = table().where('active', 1)
    const second = db.table('archived_users').where('active', 0)
    expect(first.union(second).toSql()).toEqual({
      sql:
        'select * from (select * from "users" where "active" = ?) ' +
        'union select * from (select * from "archived_users" where "active" = ?)',
      bindings: [1, 0],
    })
  })

  it('emits union all', () => {
    const first = table().select('id')
    const second = db.table('archived_users').select('id')
    expect(first.unionAll(second).toSql().sql).toBe(
      'select * from (select "id" from "users") ' +
        'union all select * from (select "id" from "archived_users")',
    )
  })

  it('places an outer order by / limit after the unions', () => {
    const first = table().select('id')
    const second = db.table('archived_users').select('id')
    const { sql } = first.union(second).orderBy('id').limit(5).toSql()
    expect(sql).toBe(
      'select * from (select "id" from "users") ' +
        'union select * from (select "id" from "archived_users") order by "id" asc limit 5',
    )
  })

  it('chains multiple unions, keeping binding order', () => {
    const a = table().where('n', 1)
    const b = db.table('b').where('n', 2)
    const c = db.table('c').where('n', 3)
    const { sql, bindings } = a.union(b).union(c).toSql()
    expect(sql).toBe(
      'select * from (select * from "users" where "n" = ?) ' +
        'union select * from (select * from "b" where "n" = ?) ' +
        'union select * from (select * from "c" where "n" = ?)',
    )
    expect(bindings).toEqual([1, 2, 3])
  })
})

describe('union - execution against node:sqlite', () => {
  let conn: Connection

  beforeEach(async () => {
    conn = sqliteConnection()
    await conn.statement('create table a (id integer primary key, label text)')
    await conn.statement('create table b (id integer primary key, label text)')
    await conn.table('a').insert([
      { id: 1, label: 'x' },
      { id: 2, label: 'y' },
    ])
    await conn.table('b').insert([
      { id: 2, label: 'y' },
      { id: 3, label: 'z' },
    ])
  })

  afterEach(async () => {
    await conn.close()
  })

  it('union de-duplicates across both queries', async () => {
    const rows = await conn
      .table('a')
      .select('label')
      .union(conn.table('b').select('label'))
      .orderBy('label')
      .get()
    expect(rows.map((r) => r['label'])).toEqual(['x', 'y', 'z'])
  })

  it('union all keeps duplicates', async () => {
    const rows = await conn
      .table('a')
      .select('label')
      .unionAll(conn.table('b').select('label'))
      .orderBy('label')
      .get()
    expect(rows.map((r) => r['label'])).toEqual(['x', 'y', 'y', 'z'])
  })

  it('applies the where filter on each side before combining', async () => {
    const rows = await conn
      .table('a')
      .select('id')
      .where('id', 1)
      .unionAll(conn.table('b').select('id').where('id', 3))
      .orderBy('id')
      .get()
    expect(rows.map((r) => r['id'])).toEqual([1, 3])
  })
})
