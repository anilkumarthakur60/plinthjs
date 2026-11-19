import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { MultipleRecordsFoundError, RecordsNotFoundError } from './query-builder'
import { Schema } from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'
import type { Row } from './driver'

// toSql() compiles without touching the database, so a real connection is fine here.
const db = sqliteConnection()
const table = () => db.table('users')

describe('QueryBuilder - conditionals', () => {
  it('when applies the callback only for truthy values', () => {
    expect(
      table()
        .when(1, (q) => q.where('a', 1))
        .toSql().bindings,
    ).toEqual([1])
    expect(
      table()
        .when(0, (q) => q.where('a', 1))
        .toSql().bindings,
    ).toEqual([])
  })

  it('when falls back to the default callback and passes the value through', () => {
    const flag = null as number | null
    const { sql, bindings } = table()
      .when(
        flag,
        (q) => q.where('a', 1),
        (q, value) => q.whereNull('b').where('c', value === null),
      )
      .toSql()
    expect(sql).toBe('select * from "users" where "b" is null and "c" = ?')
    expect(bindings).toEqual([true])
  })

  it('unless is the inverse of when', () => {
    expect(
      table()
        .unless(false, (q) => q.where('a', 1))
        .toSql().bindings,
    ).toEqual([1])
    expect(
      table()
        .unless(true, (q) => q.where('a', 1))
        .toSql().bindings,
    ).toEqual([])
  })

  it('tap passes the builder through and keeps the chain', () => {
    const { sql } = table()
      .tap((q) => q.where('a', 1))
      .orderBy('id')
      .toSql()
    expect(sql).toBe('select * from "users" where "a" = ? order by "id" asc')
  })
})

describe('QueryBuilder - date-based wheres (SQLite strftime)', () => {
  it('whereDate / whereDay / whereMonth / whereYear / whereTime', () => {
    expect(table().whereDate('created_at', '2026-06-11').toSql()).toEqual({
      sql: `select * from "users" where strftime('%Y-%m-%d', "created_at") = cast(? as text)`,
      bindings: ['2026-06-11'],
    })
    expect(table().whereDay('created_at', 5).toSql().bindings).toEqual(['05'])
    expect(table().whereMonth('created_at', '>', 6).toSql()).toEqual({
      sql: `select * from "users" where strftime('%m', "created_at") > cast(? as text)`,
      bindings: ['06'],
    })
    expect(table().whereYear('created_at', 2026).toSql().bindings).toEqual(['2026'])
    expect(table().whereTime('created_at', '>=', '09:30:00').toSql().sql).toContain(
      `strftime('%H:%M:%S', "created_at") >= cast(? as text)`,
    )
  })

  it('normalises Date instances using their UTC fields', () => {
    const date = new Date('2026-06-11T09:30:15.000Z')
    expect(table().whereDate('created_at', date).toSql().bindings).toEqual(['2026-06-11'])
    expect(table().whereDay('created_at', date).toSql().bindings).toEqual(['11'])
    expect(table().whereMonth('created_at', date).toSql().bindings).toEqual(['06'])
    expect(table().whereYear('created_at', date).toSql().bindings).toEqual(['2026'])
    expect(table().whereTime('created_at', date).toSql().bindings).toEqual(['09:30:15'])
  })

  it('or-variants join with or', () => {
    const { sql } = table().where('a', 1).orWhereDate('created_at', '2026-01-01').toSql()
    expect(sql).toContain('or strftime(')
    expect(table().where('a', 1).orWhereYear('created_at', 2026).toSql().sql).toContain('or ')
  })
})

describe('QueryBuilder - subqueries', () => {
  it('whereExists / whereNotExists / orWhereExists with a callback sub-builder', () => {
    const { sql, bindings } = table()
      .whereExists((q) => q.from('posts').whereColumn('posts.user_id', '=', 'users.id'))
      .toSql()
    expect(sql).toBe(
      'select * from "users" where exists (select * from "posts" where "posts"."user_id" = "users"."id")',
    )
    expect(bindings).toEqual([])

    expect(
      table()
        .whereNotExists((q) => q.from('posts').where('views', 0))
        .toSql(),
    ).toEqual({
      sql: 'select * from "users" where not exists (select * from "posts" where "views" = ?)',
      bindings: [0],
    })

    const orSql = table()
      .where('active', true)
      .orWhereExists((q) => q.from('posts'))
      .toSql().sql
    expect(orSql).toContain('or exists (select * from "posts")')
  })

  it('selectSub compiles as a parenthesised aliased column with leading bindings', () => {
    const { sql, bindings } = table()
      .select('id')
      .selectSub((q) => q.from('posts').where('views', '>', 10), 'post_count')
      .where('active', true)
      .toSql()
    expect(sql).toBe(
      'select "id", (select * from "posts" where "views" > ?) as "post_count" from "users" where "active" = ?',
    )
    expect(bindings).toEqual([10, true])
  })

  it('fromSub replaces the table with an aliased subquery', () => {
    const { sql, bindings } = table()
      .fromSub((q) => q.from('orders').where('total', '>', 100), 'big_orders')
      .where('status', 'paid')
      .toSql()
    expect(sql).toBe(
      'select * from (select * from "orders" where "total" > ?) as "big_orders" where "status" = ?',
    )
    expect(bindings).toEqual([100, 'paid'])
  })

  it('joinSub / leftJoinSub / crossJoin', () => {
    const { sql, bindings } = table()
      .joinSub((q) => q.from('posts').where('views', '>', 5), 'p', 'p.user_id', '=', 'users.id')
      .toSql()
    expect(sql).toBe(
      'select * from "users" inner join (select * from "posts" where "views" > ?) as "p" on "p"."user_id" = "users"."id"',
    )
    expect(bindings).toEqual([5])

    expect(
      table().leftJoinSub(db.table('posts'), 'p', 'p.user_id', '=', 'users.id').toSql().sql,
    ).toContain('left join (select * from "posts") as "p"')

    expect(table().crossJoin('colors').toSql().sql).toBe(
      'select * from "users" cross join "colors"',
    )
  })
})

describe('QueryBuilder - JSON wheres (SQLite)', () => {
  it('whereJsonContains / whereJsonDoesntContain compile json_each existence checks', () => {
    expect(table().whereJsonContains('tags', 'php').toSql()).toEqual({
      sql: 'select * from "users" where exists (select 1 from json_each("tags") where "json_each"."value" is ?)',
      bindings: ['php'],
    })
    expect(table().whereJsonDoesntContain('tags', 'php').toSql().sql).toContain('not exists')
    expect(table().whereJsonContains('meta->langs', 'en').toSql().sql).toContain(
      `json_each("meta", '$.langs')`,
    )
  })

  it('whereJsonLength compiles json_array_length', () => {
    expect(table().whereJsonLength('tags', 2).toSql()).toEqual({
      sql: 'select * from "users" where json_array_length("tags") = ?',
      bindings: [2],
    })
    expect(table().whereJsonLength('meta->langs', '>', 1).toSql()).toEqual({
      sql: `select * from "users" where json_array_length("meta", '$.langs') > ?`,
      bindings: [1],
    })
  })

  it('arrow syntax in select/where compiles json_extract', () => {
    expect(table().select('meta->theme').toSql().sql).toBe(
      `select json_extract("meta", '$.theme') from "users"`,
    )
    expect(table().where('meta->theme', 'dark').toSql()).toEqual({
      sql: `select * from "users" where json_extract("meta", '$.theme') = ?`,
      bindings: ['dark'],
    })
    expect(table().where('meta->a->b', 1).toSql().sql).toContain(`'$.a.b'`)
  })
})

describe('QueryBuilder - additional wheres', () => {
  it('whereLike defaults to case-insensitive like; caseSensitive compiles glob on SQLite', () => {
    expect(table().whereLike('name', 'Ada%').toSql()).toEqual({
      sql: 'select * from "users" where "name" like ?',
      bindings: ['Ada%'],
    })
    expect(table().whereLike('name', 'Ada%', true).toSql()).toEqual({
      sql: 'select * from "users" where "name" glob ?',
      bindings: ['Ada*'],
    })
    expect(table().where('a', 1).orWhereLike('name', '%x%').toSql().sql).toContain(
      'or "name" like ?',
    )
    expect(table().whereNotLike('name', 'x%').toSql().sql).toContain('"name" not like ?')
  })

  it('whereNot negates a column condition or a whole group', () => {
    expect(table().whereNot('admin', true).toSql()).toEqual({
      sql: 'select * from "users" where not ("admin" = ?)',
      bindings: [true],
    })
    const { sql } = table()
      .whereNot((q) => q.where('a', 1).orWhere('b', 2))
      .toSql()
    expect(sql).toBe('select * from "users" where not ("a" = ? or "b" = ?)')
    expect(table().where('x', 1).orWhereNot('a', 2).toSql().sql).toContain('or not ("a" = ?)')
  })

  it('whereAny / whereAll / whereNone', () => {
    expect(table().whereAny(['name', 'email'], 'like', '%ada%').toSql()).toEqual({
      sql: 'select * from "users" where ("name" like ? or "email" like ?)',
      bindings: ['%ada%', '%ada%'],
    })
    expect(table().whereAll(['a', 'b'], '>', 1).toSql().sql).toBe(
      'select * from "users" where ("a" > ? and "b" > ?)',
    )
    expect(table().whereNone(['a', 'b'], 1).toSql().sql).toBe(
      'select * from "users" where not ("a" = ? or "b" = ?)',
    )
  })

  it('whereIntegerInRaw inlines validated integer literals', () => {
    expect(table().whereIntegerInRaw('id', [1, 2, 3]).toSql()).toEqual({
      sql: 'select * from "users" where "id" in (1, 2, 3)',
      bindings: [],
    })
    expect(table().whereIntegerNotInRaw('id', [4n]).toSql().sql).toBe(
      'select * from "users" where "id" not in (4)',
    )
    expect(table().whereIntegerInRaw('id', []).toSql().sql).toBe(
      'select * from "users" where 0 = 1',
    )
    expect(() => table().whereIntegerInRaw('id', [1.5])).toThrow(TypeError)
  })
})

describe('QueryBuilder - toRawSql', () => {
  it('interpolates bindings as quoted literals', () => {
    const raw = table()
      .where('name', "O'Brien")
      .where('age', '>', 30)
      .where('active', true)
      .toRawSql()
    expect(raw).toBe(
      `select * from "users" where "name" = 'O''Brien' and "age" > 30 and "active" = 1`,
    )
  })

  it('renders null and missing bindings as null', () => {
    expect(table().whereRaw('coalesce(a, ?) = 1', [null]).toRawSql()).toContain('coalesce(a, null)')
  })
})

describe('QueryBuilder - behaviour on node:sqlite', () => {
  let db2: Connection
  let schema: Schema

  beforeEach(async () => {
    db2 = sqliteConnection()
    schema = new Schema(db2)
    await schema.create('users', (t) => {
      t.id()
      t.string('name')
      t.integer('age').nullable()
      t.json('meta').nullable()
      t.timestamp('created_at').nullable()
    })
    await db2.table('users').insert([
      {
        name: 'Ada',
        age: 36,
        meta: '{"langs":["en","fr"],"theme":"dark"}',
        created_at: '2026-06-11 09:30:00',
      },
      {
        name: 'Grace',
        age: 45,
        meta: '{"langs":["en"],"theme":"light"}',
        created_at: '2025-12-09 18:00:00',
      },
      { name: 'Linus', age: 55, meta: null, created_at: '2026-06-20 07:15:00' },
    ])
  })
  afterEach(async () => {
    await db2.close()
  })

  it('chunk pages through all rows in order and can stop early', async () => {
    const seen: string[] = []
    const completed = await db2
      .table('users')
      .orderBy('id')
      .chunk(2, (rows, page) => {
        seen.push(`${String(page)}:${rows.map((r) => r['name'] as string).join(',')}`)
      })
    expect(completed).toBe(true)
    expect(seen).toEqual(['1:Ada,Grace', '2:Linus'])

    const stopped = await db2
      .table('users')
      .orderBy('id')
      .chunk(1, () => false)
    expect(stopped).toBe(false)
  })

  it('chunk without an orderBy throws', async () => {
    await expect(db2.table('users').chunk(2, () => {})).rejects.toThrow(/orderBy/)
  })

  it('chunkById anchors on the id column', async () => {
    const names: string[] = []
    await db2.table('users').chunkById(2, (rows) => {
      for (const row of rows) names.push(row['name'] as string)
    })
    expect(names).toEqual(['Ada', 'Grace', 'Linus'])
  })

  it('each visits rows with a global index and can stop early', async () => {
    const visited: [string, number][] = []
    const completed = await db2
      .table('users')
      .orderBy('id')
      .each((row, index) => {
        visited.push([row['name'] as string, index])
        return index < 1
      }, 2)
    expect(completed).toBe(false)
    expect(visited).toEqual([
      ['Ada', 0],
      ['Grace', 1],
    ])
  })

  it('lazy and lazyById stream every row; cursor yields rows', async () => {
    const lazyNames: string[] = []
    for await (const row of db2.table('users').orderBy('id').lazy(2)) {
      lazyNames.push(row['name'] as string)
    }
    expect(lazyNames).toEqual(['Ada', 'Grace', 'Linus'])

    const byId: string[] = []
    for await (const row of db2.table('users').lazyById(1)) byId.push(row['name'] as string)
    expect(byId).toEqual(['Ada', 'Grace', 'Linus'])

    const cursored: string[] = []
    for await (const row of db2.table('users').where('age', '>', 40).cursor()) {
      cursored.push(row['name'] as string)
    }
    expect(cursored).toEqual(['Grace', 'Linus'])
  })

  it('sole returns the single match and throws otherwise', async () => {
    const row = await db2.table('users').where('name', 'Ada').sole()
    expect(row['age']).toBe(36)
    await expect(db2.table('users').where('name', 'Nobody').sole()).rejects.toBeInstanceOf(
      RecordsNotFoundError,
    )
    await expect(db2.table('users').where('age', '>', 30).sole()).rejects.toBeInstanceOf(
      MultipleRecordsFoundError,
    )
    expect(await db2.table('users').where('name', 'Grace').soleValue<number>('age')).toBe(45)
  })

  it('insertOrIgnore skips conflicting rows', async () => {
    await schema.create('emails', (t) => {
      t.id()
      t.string('address').unique()
    })
    expect(await db2.table('emails').insertOrIgnore({ address: 'a@b.com' })).toBe(1)
    expect(
      await db2.table('emails').insertOrIgnore([{ address: 'a@b.com' }, { address: 'c@d.com' }]),
    ).toBe(1)
    expect(await db2.table('emails').count()).toBe(2)
  })

  it('insertUsing copies rows from a subquery', async () => {
    await schema.create('elders', (t) => {
      t.id()
      t.string('name')
    })
    const inserted = await db2
      .table('elders')
      .insertUsing(['name'], (q) => q.from('users').select('name').where('age', '>', 40))
    expect(inserted).toBe(2)
    expect(await db2.table('elders').pluck<string>('name')).toEqual(['Grace', 'Linus'])
  })

  it('updateOrInsert updates when matched and inserts when not', async () => {
    expect(await db2.table('users').updateOrInsert({ name: 'Ada' }, { age: 37 })).toBe(true)
    expect(await db2.table('users').where('name', 'Ada').value<number>('age')).toBe(37)

    expect(await db2.table('users').updateOrInsert({ name: 'Edsger' }, { age: 70 })).toBe(true)
    expect(await db2.table('users').count()).toBe(4)
    expect(await db2.table('users').where('name', 'Edsger').value<number>('age')).toBe(70)
  })

  it('incrementEach / decrementEach apply per-column amounts plus extras', async () => {
    await db2.table('users').where('name', 'Ada').incrementEach({ age: 2 }, { name: 'Ada L.' })
    const ada = await db2.table('users').where('name', 'Ada L.').sole()
    expect(ada['age']).toBe(38)

    await db2.table('users').where('name', 'Grace').decrementEach({ age: 5 })
    expect(await db2.table('users').where('name', 'Grace').value<number>('age')).toBe(40)
    await expect(db2.table('users').incrementEach({ age: Number.NaN })).rejects.toThrow(TypeError)
  })

  it('exists / doesntExist', async () => {
    expect(await db2.table('users').where('age', '>', 50).exists()).toBe(true)
    expect(await db2.table('users').where('age', '>', 99).doesntExist()).toBe(true)
  })

  it('date-based wheres match real rows', async () => {
    expect(
      await db2.table('users').whereDate('created_at', '2026-06-11').pluck<string>('name'),
    ).toEqual(['Ada'])
    expect(await db2.table('users').whereMonth('created_at', 6).count()).toBe(2)
    expect(await db2.table('users').whereYear('created_at', 2025).pluck<string>('name')).toEqual([
      'Grace',
    ])
    expect(await db2.table('users').whereDay('created_at', 20).pluck<string>('name')).toEqual([
      'Linus',
    ])
    expect(
      await db2.table('users').whereTime('created_at', '>', '12:00:00').pluck<string>('name'),
    ).toEqual(['Grace'])
  })

  it('JSON wheres match real rows', async () => {
    expect(
      await db2.table('users').whereJsonContains('meta->langs', 'fr').pluck<string>('name'),
    ).toEqual(['Ada'])
    expect(
      await db2
        .table('users')
        .whereNotNull('meta')
        .whereJsonDoesntContain('meta->langs', 'fr')
        .pluck<string>('name'),
    ).toEqual(['Grace'])
    expect(
      await db2.table('users').whereJsonLength('meta->langs', 2).pluck<string>('name'),
    ).toEqual(['Ada'])
    expect(await db2.table('users').where('meta->theme', 'light').pluck<string>('name')).toEqual([
      'Grace',
    ])
  })

  it('whereLike is case-insensitive by default and case-sensitive via glob', async () => {
    expect(await db2.table('users').whereLike('name', 'ada%').pluck<string>('name')).toEqual([
      'Ada',
    ])
    expect(await db2.table('users').whereLike('name', 'ada%', true).count()).toBe(0)
    expect(await db2.table('users').whereLike('name', 'Ada%', true).count()).toBe(1)
  })

  it('whereExists correlates against another table', async () => {
    await schema.create('posts', (t) => {
      t.id()
      t.foreignId('user_id')
      t.string('title')
    })
    await db2.table('posts').insert({ user_id: 1, title: 'Notes' })
    const names = await db2
      .table('users')
      .whereExists((q) => q.from('posts').whereColumn('posts.user_id', '=', 'users.id'))
      .pluck<string>('name')
    expect(names).toEqual(['Ada'])
  })

  it('fromSub and joinSub execute end-to-end', async () => {
    const rows: Row[] = await db2
      .table('users')
      .fromSub((q) => q.from('users').where('age', '>', 40), 'elders')
      .orderBy('age')
      .get()
    expect(rows.map((r) => r['name'])).toEqual(['Grace', 'Linus'])
  })
})

describe('QueryBuilder - select accumulation and subquery aggregates', () => {
  it('select() after selectSub() keeps the sub-select', () => {
    const { sql } = table()
      .selectSub((q) => q.from('posts').select('id'), 'p')
      .select('name')
      .toSql()
    expect(sql).toContain('as "p"')
    expect(sql).toContain('"name"')
  })

  it('select() with no arguments still clears the list', () => {
    expect(table().select('a').select().toSql().sql).toContain('select *')
  })

  it('count() inside a subquery callback throws a clear error instead of executing', () => {
    expect(() => table().selectSub((q) => void q.from('posts').count(), 'n')).toThrow(/select\(raw/)
    expect(() => table().whereExists((q) => void q.from('posts').sum('views'))).toThrow(/subquery/)
  })
})
