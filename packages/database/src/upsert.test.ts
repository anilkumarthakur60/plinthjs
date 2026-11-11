import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('upsert - SQL compilation', () => {
  const db = sqliteConnection()
  const grammar = db.grammar

  it('defaults the update set to every non-unique column', () => {
    const { sql, bindings } = grammar.compileUpsert(
      'users',
      [{ email: 'a@b.com', name: 'Ada', hits: 1 }],
      ['email'],
    )
    expect(sql).toBe(
      'insert into "users" ("email", "name", "hits") values (?, ?, ?) ' +
        'on conflict ("email") do update set "name" = excluded."name", "hits" = excluded."hits"',
    )
    expect(bindings).toEqual(['a@b.com', 'Ada', 1])
  })

  it('honours an explicit update column list', () => {
    const { sql } = grammar.compileUpsert(
      'users',
      [{ email: 'a@b.com', name: 'Ada', hits: 1 }],
      ['email'],
      ['hits'],
    )
    expect(sql).toBe(
      'insert into "users" ("email", "name", "hits") values (?, ?, ?) ' +
        'on conflict ("email") do update set "hits" = excluded."hits"',
    )
  })

  it('supports a composite conflict target and multiple rows', () => {
    const { sql, bindings } = grammar.compileUpsert(
      'stats',
      [
        { day: '2026-01-01', metric: 'views', total: 1 },
        { day: '2026-01-02', metric: 'views', total: 2 },
      ],
      ['day', 'metric'],
    )
    expect(sql).toBe(
      'insert into "stats" ("day", "metric", "total") values (?, ?, ?), (?, ?, ?) ' +
        'on conflict ("day", "metric") do update set "total" = excluded."total"',
    )
    expect(bindings).toEqual(['2026-01-01', 'views', 1, '2026-01-02', 'views', 2])
  })
})

describe('upsert - execution against node:sqlite', () => {
  let db: Connection

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement(
      'create table users (id integer primary key autoincrement, email text not null unique, name text, hits integer default 0)',
    )
    await db.table('users').insert({ email: 'a@b.com', name: 'Ada', hits: 1 })
  })

  afterEach(async () => {
    await db.close()
  })

  it('inserts a new row when there is no conflict', async () => {
    const affected = await db
      .table('users')
      .upsert({ email: 'c@d.com', name: 'Grace', hits: 5 }, 'email')
    expect(affected).toBeGreaterThan(0)
    expect(await db.table('users').count()).toBe(2)
    const grace = await db.table('users').where('email', 'c@d.com').first()
    expect(grace?.['name']).toBe('Grace')
  })

  it('updates the existing row on a unique conflict', async () => {
    await db.table('users').upsert({ email: 'a@b.com', name: 'Ada Lovelace', hits: 9 }, 'email')
    expect(await db.table('users').count()).toBe(1)
    const ada = await db.table('users').where('email', 'a@b.com').first()
    expect(ada?.['name']).toBe('Ada Lovelace')
    expect(ada?.['hits']).toBe(9)
  })

  it('only updates the named columns, leaving others intact', async () => {
    // Update `hits` only; the existing `name` (Ada) must survive.
    await db
      .table('users')
      .upsert({ email: 'a@b.com', name: 'IGNORED', hits: 42 }, 'email', ['hits'])
    const ada = await db.table('users').where('email', 'a@b.com').first()
    expect(ada?.['name']).toBe('Ada')
    expect(ada?.['hits']).toBe(42)
  })

  it('handles a batch mixing inserts and conflict-updates', async () => {
    await db.table('users').upsert(
      [
        { email: 'a@b.com', name: 'Ada II', hits: 2 },
        { email: 'e@f.com', name: 'Linus', hits: 3 },
      ],
      'email',
    )
    expect(await db.table('users').count()).toBe(2)
    const ada = await db.table('users').where('email', 'a@b.com').first()
    const linus = await db.table('users').where('email', 'e@f.com').first()
    expect(ada?.['name']).toBe('Ada II')
    expect(linus?.['name']).toBe('Linus')
  })

  it('returns 0 affected for an empty row set without executing', async () => {
    expect(await db.table('users').upsert([], 'email')).toBe(0)
    expect(await db.table('users').count()).toBe(1)
  })
})
