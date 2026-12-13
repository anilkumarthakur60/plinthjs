import { beforeEach, describe, expect, it } from 'vitest'

import { paginate, simplePaginate } from './paginator'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('paginate() tolerates untrusted page input (?page=0, -5, abc, 1e300)', () => {
  let db: Connection

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement('create table posts (id integer primary key autoincrement, title text)')
    await db
      .table('posts')
      .insert(Array.from({ length: 25 }, (_, i) => ({ title: `p${String(i)}` })))
  })

  it.each([0, -5, Number.NaN, 2.7])(
    'page %s is read as a valid page, never a negative offset',
    async (page) => {
      const sql: string[] = []
      db.listen((event) => sql.push(event.sql))
      const p = await paginate(db.table('posts').orderBy('id'), page, 10)
      expect(p.currentPage()).toBeGreaterThanOrEqual(1)
      expect(p.firstItem()).toBeGreaterThanOrEqual(1)
      expect(sql.join(' ')).not.toMatch(/offset -/i)
    },
  )

  it('a huge page is clamped and stays a plain integer offset', async () => {
    const sql: string[] = []
    db.listen((event) => sql.push(event.sql))
    const p = await paginate(db.table('posts').orderBy('id'), 1e300, 10)
    expect(p.items()).toEqual([])
    expect(sql.join(' ')).not.toMatch(/e\+/i)
  })

  it('perPage of 0 or negative falls back to at least one row per page', async () => {
    const p = await simplePaginate(db.table('posts').orderBy('id'), 1, 0)
    expect(p.perPage()).toBeGreaterThanOrEqual(1)
    expect(p.items().length).toBeGreaterThanOrEqual(1)
  })

  it('forPage normalises its arguments too', () => {
    const { sql } = db.table('posts').forPage(-3, 10).toSql()
    expect(sql).not.toMatch(/offset -/i)
  })
})
