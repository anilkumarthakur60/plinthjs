import { describe, expect, it } from 'vitest'
import { raw } from './expression'
import { sqliteConnection } from './index'

// toSql() compiles without touching the database, so a real connection is fine here.
const db = sqliteConnection()
const table = () => db.table('users')

describe('QueryBuilder — SQL compilation', () => {
  it('selects all by default', () => {
    expect(table().toSql()).toEqual({ sql: 'select * from "users"', bindings: [] })
  })

  it('select with explicit, dotted, and aliased columns', () => {
    expect(table().select('id', 'users.name as n').toSql().sql).toBe(
      'select "id", "users"."name" as "n" from "users"',
    )
  })

  it('distinct', () => {
    expect(table().select('id').distinct().toSql().sql).toBe('select distinct "id" from "users"')
  })

  it('basic where and operator where', () => {
    expect(table().where('id', 1).toSql()).toEqual({
      sql: 'select * from "users" where "id" = ?',
      bindings: [1],
    })
    expect(table().where('age', '>', 18).where('active', true).toSql()).toEqual({
      sql: 'select * from "users" where "age" > ? and "active" = ?',
      bindings: [18, true],
    })
  })

  it('orWhere', () => {
    expect(table().where('a', 1).orWhere('b', 2).toSql().sql).toBe(
      'select * from "users" where "a" = ? or "b" = ?',
    )
  })

  it('where(col, null) becomes is null', () => {
    expect(table().where('deleted_at', null).toSql()).toEqual({
      sql: 'select * from "users" where "deleted_at" is null',
      bindings: [],
    })
  })

  it('whereIn, whereNotIn, and empty whereIn', () => {
    expect(table().whereIn('id', [1, 2, 3]).toSql()).toEqual({
      sql: 'select * from "users" where "id" in (?, ?, ?)',
      bindings: [1, 2, 3],
    })
    expect(table().whereNotIn('id', [1]).toSql().sql).toBe(
      'select * from "users" where "id" not in (?)',
    )
    expect(table().whereIn('id', []).toSql().sql).toBe('select * from "users" where 0 = 1')
  })

  it('whereNull / whereNotNull / whereBetween', () => {
    expect(table().whereNotNull('email').toSql().sql).toBe(
      'select * from "users" where "email" is not null',
    )
    expect(table().whereBetween('age', [18, 30]).toSql()).toEqual({
      sql: 'select * from "users" where "age" between ? and ?',
      bindings: [18, 30],
    })
  })

  it('nested where groups', () => {
    const { sql, bindings } = table()
      .where('a', 1)
      .where((q) => q.where('b', 2).orWhere('c', 3))
      .toSql()
    expect(sql).toBe('select * from "users" where "a" = ? and ("b" = ? or "c" = ?)')
    expect(bindings).toEqual([1, 2, 3])
  })

  it('joins', () => {
    expect(table().join('posts', 'users.id', '=', 'posts.user_id').toSql().sql).toBe(
      'select * from "users" inner join "posts" on "users"."id" = "posts"."user_id"',
    )
    expect(table().leftJoin('posts', 'users.id', '=', 'posts.user_id').toSql().sql).toBe(
      'select * from "users" left join "posts" on "users"."id" = "posts"."user_id"',
    )
  })

  it('group by + having', () => {
    expect(table().groupBy('status').having('total', '>', 5).toSql()).toEqual({
      sql: 'select * from "users" group by "status" having "total" > ?',
      bindings: [5],
    })
  })

  it('order by, limit, offset, forPage', () => {
    expect(table().orderBy('name').orderByDesc('id').toSql().sql).toBe(
      'select * from "users" order by "name" asc, "id" desc',
    )
    expect(table().limit(10).offset(5).toSql().sql).toBe('select * from "users" limit 10 offset 5')
    expect(table().forPage(3, 15).toSql().sql).toBe('select * from "users" limit 15 offset 30')
  })

  it('raw expressions are emitted verbatim', () => {
    expect(table().select(raw('count(*) as c')).toSql().sql).toBe(
      'select count(*) as c from "users"',
    )
    expect(table().whereRaw('lower(email) = ?', ['a@b.com']).toSql()).toEqual({
      sql: 'select * from "users" where lower(email) = ?',
      bindings: ['a@b.com'],
    })
  })

  it('clone does not mutate the original', () => {
    const base = table().where('a', 1)
    const branched = base.clone().where('b', 2)
    expect(base.toSql().bindings).toEqual([1])
    expect(branched.toSql().bindings).toEqual([1, 2])
  })
})
