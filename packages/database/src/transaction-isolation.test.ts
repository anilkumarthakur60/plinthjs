import { setTimeout as pause } from 'node:timers/promises'

import { expect, it } from 'vitest'

import { Connection } from './connection'

import { sqliteConnection } from '.'

import type { Driver, ReservedDriver } from './driver'

/** A pool that records which connection ran each statement. */
function pooled(): { db: Connection; log: string[]; released: string[] } {
  const log: string[] = []
  const released: string[] = []
  let opened = 0
  const on = (name: string): Pick<Driver, 'select' | 'statement'> => ({
    select: async (sql) => {
      log.push(`${name}: ${sql}`)
      return []
    },
    statement: async (sql) => {
      log.push(`${name}: ${sql}`)
      if (sql === 'fail') throw new Error('failed')
      return { changes: 0, lastInsertId: 0 }
    },
  })
  const driver: Driver = {
    ...on('pool'),
    dialect: 'mysql',
    reserve: async (): Promise<ReservedDriver> => {
      opened += 1
      const name = `c${String(opened)}`
      return {
        ...on(name),
        release: (broken = false) => released.push(broken ? `${name} broken` : name),
      }
    },
    close: async () => {},
  }
  return { db: new Connection(driver), log, released }
}

it('keeps each transaction on its own connection', async () => {
  const { db, log, released } = pooled()
  await Promise.all([
    db.transaction(async (tx) => {
      await pause(5)
      await tx.statement('one')
      await tx.transaction(async () => db.statement('nested'))
    }),
    db.transaction(async (tx) => tx.select('two')),
    db.statement('outside'),
  ])
  const ran = (name: string): string[] =>
    log.filter((line) => line.startsWith(`${name}: `)).map((line) => line.slice(name.length + 2))
  expect(ran('c1')).toEqual([
    'begin',
    'one',
    'savepoint trans2',
    'nested',
    'release savepoint trans2',
    'commit',
  ])
  expect(ran('c2')).toEqual(['begin', 'two', 'commit'])
  expect(ran('pool')).toEqual(['outside'])
  expect(new Set(released)).toEqual(new Set(['c1', 'c2']))
})

it('returns the connection after a failure, and after beginTransaction', async () => {
  const { db, log, released } = pooled()
  await expect(db.transaction(async (tx) => tx.statement('fail'))).rejects.toThrow('failed')
  await db.beginTransaction()
  await db.statement('manual')
  await db.commit()
  await db.statement('after')
  expect(released).toEqual(['c1', 'c2'])
  expect(log).toContain('c1: rollback')
  expect(log).toContain('c2: manual')
  expect(log.at(-1)).toBe('pool: after')
})

it('a rollback does not undo what others wrote meanwhile', async () => {
  const db = sqliteConnection()
  await db.statement('create table t (id integer)')
  const results = await Promise.allSettled([
    db.transaction(async (tx) => {
      await tx.statement('insert into t values (1)')
      await pause(20)
      throw new Error('undo')
    }),
    pause(5).then(async () =>
      db.transaction(async (tx) => tx.statement('insert into t values (2)')),
    ),
    pause(5).then(async () => db.statement('insert into t values (3)')),
  ])
  expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
  const rows = await db.select('select id from t order by id')
  expect(rows.map((row) => row['id'])).toEqual([2, 3])
  await db.close()
})

it('can open a transaction in work that runs after a commit', async () => {
  const db = sqliteConnection()
  await db.statement('create table t (id integer)')
  await db.transaction(async (tx) => {
    await tx.afterCommit(async () => {
      await db.transaction(async (next) => next.statement('insert into t values (1)'))
    })
  })
  expect(await db.table('t').count()).toBe(1)
  await db.close()
})
