import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

let db: Connection

beforeEach(async () => {
  db = sqliteConnection()
  await db.statement(
    'create table users (id integer primary key autoincrement, name text, age integer, active integer)',
  )
  await db.table('users').insert([
    { name: 'Ada', age: 36, active: 1 },
    { name: 'Linus', age: 54, active: 1 },
    { name: 'Grace', age: 85, active: 0 },
  ])
})

afterEach(async () => {
  await db.close()
})

describe('Connection - execution against node:sqlite', () => {
  it('inserts and reads rows back', async () => {
    const rows = await db.table('users').orderBy('id').get()
    expect(rows).toHaveLength(3)
    expect(rows.map((r) => r['name'])).toEqual(['Ada', 'Linus', 'Grace'])
  })

  it('filters with where', async () => {
    const active = await db.table('users').where('active', 1).orderBy('age').get()
    expect(active.map((r) => r['name'])).toEqual(['Ada', 'Linus'])
  })

  it('first / find / value / pluck', async () => {
    const firstUser = await db.table('users').orderBy('id').first()
    expect(firstUser?.['name']).toBe('Ada')
    const found = await db.table('users').find(2)
    expect(found?.['name']).toBe('Linus')
    expect(await db.table('users').orderBy('age').value<string>('name')).toBe('Ada')
    expect(await db.table('users').orderBy('id').pluck<string>('name')).toEqual([
      'Ada',
      'Linus',
      'Grace',
    ])
  })

  it('aggregates', async () => {
    expect(await db.table('users').count()).toBe(3)
    expect(await db.table('users').where('active', 1).count()).toBe(2)
    expect(await db.table('users').sum('age')).toBe(36 + 54 + 85)
    expect(await db.table('users').avg('age')).toBeCloseTo((36 + 54 + 85) / 3)
    expect(await db.table('users').min('age')).toBe(36)
    expect(await db.table('users').max('age')).toBe(85)
    expect(await db.table('users').where('name', 'Nobody').exists()).toBe(false)
    expect(await db.table('users').where('name', 'Ada').exists()).toBe(true)
  })

  it('insertGetId returns the new id', async () => {
    const id = await db.table('users').insertGetId({ name: 'Margaret', age: 70, active: 1 })
    expect(Number(id)).toBe(4)
    const margaret = await db.table('users').find(4)
    expect(margaret?.['name']).toBe('Margaret')
  })

  it('update returns affected count', async () => {
    const changed = await db.table('users').where('active', 1).update({ active: 0 })
    expect(changed).toBe(2)
    expect(await db.table('users').where('active', 1).count()).toBe(0)
  })

  it('delete returns affected count', async () => {
    const deleted = await db.table('users').where('age', '>', 50).delete()
    expect(deleted).toBe(2)
    expect(await db.table('users').count()).toBe(1)
  })

  it('whereIn against real data', async () => {
    const rows = await db.table('users').whereIn('name', ['Ada', 'Grace']).orderBy('id').get()
    expect(rows.map((r) => r['name'])).toEqual(['Ada', 'Grace'])
  })

  describe('transactions', () => {
    it('commits on success', async () => {
      await db.transaction(async (tx) => {
        await tx.table('users').insert({ name: 'Dennis', age: 70, active: 1 })
      })
      expect(await db.table('users').count()).toBe(4)
    })

    it('rolls back on error', async () => {
      await expect(
        db.transaction(async (tx) => {
          await tx.table('users').insert({ name: 'Temp', age: 1, active: 1 })
          throw new Error('boom')
        }),
      ).rejects.toThrow('boom')
      expect(await db.table('users').count()).toBe(3)
    })
  })
})

it.each([
  [{}, true],
  [{ foreignKeys: false }, false],
])('enforces SQLite foreign keys unless told not to: %o', async (options, enforced) => {
  const connection = sqliteConnection(options)
  await connection.statement('create table a (id integer primary key)')
  await connection.statement('create table b (a_id integer references a (id))')
  const orphan = connection.statement('insert into b (a_id) values (9)')
  await (enforced
    ? expect(orphan).rejects.toThrow(/FOREIGN KEY/)
    : expect(orphan).resolves.toBeDefined())
  await connection.close()
})
