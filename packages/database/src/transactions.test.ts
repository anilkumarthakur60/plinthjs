import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { causedByConcurrencyError, Connection } from './connection'

import { sqliteConnection } from '.'

import type { Binding, Driver, Row, StatementResult } from './driver'

// --- A fake driver that records SQL and can simulate deadlocks --------------

/** True for transaction-control statements, which the fake driver always lets through. */
function isTransactionControl(sql: string): boolean {
  const head = sql.trim().toLowerCase()
  return (
    head.startsWith('begin') ||
    head.startsWith('commit') ||
    head.startsWith('rollback') ||
    head.startsWith('savepoint') ||
    head.startsWith('release')
  )
}

class FakeDriver implements Driver {
  readonly dialect = 'sqlite'
  /** Every SQL string passed to `select` or `statement`, in order. */
  readonly log: string[] = []
  /** Rows returned by `select` (regardless of SQL); set per test as needed. */
  selectResult: Row[] = []
  /** How many of the *next* non-control writes should throw a deadlock before succeeding. */
  failWritesTimes = 0
  closed = false
  private failuresEmitted = 0

  async select(sql: string, _bindings: readonly Binding[]): Promise<Row[]> {
    this.log.push(sql)
    return this.selectResult
  }

  async statement(sql: string, _bindings: readonly Binding[]): Promise<StatementResult> {
    this.log.push(sql)
    if (!isTransactionControl(sql) && this.failuresEmitted < this.failWritesTimes) {
      this.failuresEmitted += 1
      throw new Error('SQLSTATE[40001]: Serialization failure: 1213 Deadlock found')
    }
    return { changes: 1, lastInsertId: 1 }
  }

  async close(): Promise<void> {
    this.closed = true
  }
}

describe('causedByConcurrencyError', () => {
  it('matches deadlock / lock / serialization messages', () => {
    expect(causedByConcurrencyError(new Error('Deadlock found when trying to get lock'))).toBe(true)
    expect(causedByConcurrencyError(new Error('database is locked'))).toBe(true)
    expect(causedByConcurrencyError(new Error('could not serialize access'))).toBe(true)
    expect(causedByConcurrencyError('Lock wait timeout exceeded')).toBe(true)
  })

  it('does not match ordinary errors', () => {
    expect(causedByConcurrencyError(new Error('no such table: users'))).toBe(false)
    expect(causedByConcurrencyError(new Error('boom'))).toBe(false)
  })
})

describe('Connection.transaction - commit / rollback (real sqlite)', () => {
  let db: Connection

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement('create table users (id integer primary key autoincrement, name text)')
  })

  afterEach(async () => {
    await db.close()
  })

  it('commits on success and persists the rows', async () => {
    const result = await db.transaction(async (tx) => {
      await tx.table('users').insert([{ name: 'Ada' }, { name: 'Linus' }])
      return 'done'
    })
    expect(result).toBe('done')
    expect(await db.table('users').count()).toBe(2)
  })

  it('rolls back on a thrown error, leaving no rows', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.table('users').insert({ name: 'Temp' })
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(await db.table('users').count()).toBe(0)
    // The connection is usable again afterwards (the transaction was fully rolled back/closed).
    expect(db.transactionCount()).toBe(0)
  })
})

describe('Connection transactions - control SQL via the driver seam', () => {
  it('emits begin then commit on success', async () => {
    const driver = new FakeDriver()
    const db = new Connection(driver)
    await db.transaction(async (tx) => {
      await tx.statement('insert into users (name) values (?)', ['Ada'])
    })
    expect(driver.log).toEqual(['begin', 'insert into users (name) values (?)', 'commit'])
  })

  it('emits begin then rollback when the body throws', async () => {
    const driver = new FakeDriver()
    const db = new Connection(driver)
    await expect(
      db.transaction(async (tx) => {
        await tx.statement('insert into users (name) values (?)', ['Temp'])
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(driver.log).toEqual(['begin', 'insert into users (name) values (?)', 'rollback'])
  })

  it('low-level begin/commit move the transaction counter', async () => {
    const driver = new FakeDriver()
    const db = new Connection(driver)
    expect(db.transactionCount()).toBe(0)
    await db.beginTransaction()
    expect(db.transactionCount()).toBe(1)
    await db.commit()
    expect(db.transactionCount()).toBe(0)
    expect(driver.log).toEqual(['begin', 'commit'])
  })

  it('commit / rollBack throw when no transaction is active', async () => {
    const db = new Connection(new FakeDriver())
    await expect(db.commit()).rejects.toThrow(/no active transaction/)
    await expect(db.rollBack()).rejects.toThrow(/no active transaction/)
  })
})

describe('Connection transactions - savepoint nesting', () => {
  it('uses savepoints for nested begin/commit', async () => {
    const driver = new FakeDriver()
    const db = new Connection(driver)
    await db.beginTransaction()
    await db.beginTransaction()
    expect(db.transactionCount()).toBe(2)
    await db.commit()
    expect(db.transactionCount()).toBe(1)
    await db.commit()
    expect(driver.log).toEqual(['begin', 'savepoint trans2', 'release savepoint trans2', 'commit'])
  })

  it('rolls a nested transaction back to its savepoint, keeping the outer one open', async () => {
    const driver = new FakeDriver()
    const db = new Connection(driver)
    await db.transaction(async (tx) => {
      await tx.statement('insert into outer (x) values (1)')
      await expect(
        tx.transaction(async (inner) => {
          await inner.statement('insert into inner (x) values (2)')
          throw new Error('inner boom')
        }),
      ).rejects.toThrow('inner boom')
      // The outer transaction survives the inner rollback-to-savepoint.
      expect(tx.transactionCount()).toBe(1)
      await tx.statement('insert into outer (x) values (3)')
    })
    expect(driver.log).toEqual([
      'begin',
      'insert into outer (x) values (1)',
      'savepoint trans2',
      'insert into inner (x) values (2)',
      'rollback to savepoint trans2',
      'insert into outer (x) values (3)',
      'commit',
    ])
  })
})

describe('Connection.transaction - deadlock retry', () => {
  it('retries the callback up to `attempts` times on a deadlock, then commits', async () => {
    const driver = new FakeDriver()
    driver.failWritesTimes = 2 // first two write attempts deadlock, the third succeeds
    const db = new Connection(driver)
    let bodyRuns = 0

    await db.transaction(async (tx) => {
      bodyRuns += 1
      await tx.statement('update accounts set balance = balance - 1')
    }, 3)

    expect(bodyRuns).toBe(3)
    // Two failed attempts (begin + failing write + rollback) then a successful one.
    expect(driver.log).toEqual([
      'begin',
      'update accounts set balance = balance - 1',
      'rollback',
      'begin',
      'update accounts set balance = balance - 1',
      'rollback',
      'begin',
      'update accounts set balance = balance - 1',
      'commit',
    ])
  })

  it('rethrows the deadlock once attempts are exhausted', async () => {
    const driver = new FakeDriver()
    driver.failWritesTimes = 5 // always deadlocks within our attempt budget
    const db = new Connection(driver)
    let bodyRuns = 0

    await expect(
      db.transaction(async (tx) => {
        bodyRuns += 1
        await tx.statement('update accounts set balance = balance - 1')
      }, 2),
    ).rejects.toThrow(/Deadlock/)

    expect(bodyRuns).toBe(2)
    expect(db.transactionCount()).toBe(0)
  })

  it('does not retry a non-deadlock error', async () => {
    const driver = new FakeDriver()
    const db = new Connection(driver)
    let bodyRuns = 0

    await expect(
      db.transaction(async () => {
        bodyRuns += 1
        throw new Error('validation failed')
      }, 5),
    ).rejects.toThrow('validation failed')

    expect(bodyRuns).toBe(1)
  })
})

describe('Connection - read/write split routing', () => {
  it('routes selects to the read driver and writes to the write driver', async () => {
    const write = new FakeDriver()
    const read = new FakeDriver()
    const db = new Connection(write, { read })
    expect(db.hasReadWriteSplit()).toBe(true)

    await db.select('select * from users')
    await db.statement('insert into users (name) values (?)', ['Ada'])

    expect(read.log).toEqual(['select * from users'])
    expect(write.log).toEqual(['insert into users (name) values (?)'])
  })

  it('a single-driver connection sends both reads and writes to the one driver', async () => {
    const driver = new FakeDriver()
    const db = new Connection(driver)
    expect(db.hasReadWriteSplit()).toBe(false)

    await db.select('select 1')
    await db.statement('insert into t values (1)')

    expect(driver.log).toEqual(['select 1', 'insert into t values (1)'])
  })

  it('useWritePdo() forces the next read onto the write driver, once', async () => {
    const write = new FakeDriver()
    const read = new FakeDriver()
    const db = new Connection(write, { read })

    db.useWritePdo()
    await db.select('select * from fresh') // forced to write driver
    await db.select('select * from stale') // back to read driver

    expect(write.log).toEqual(['select * from fresh'])
    expect(read.log).toEqual(['select * from stale'])
  })

  it('useWritePdo(callback) holds the override for the callback only', async () => {
    const write = new FakeDriver()
    const read = new FakeDriver()
    const db = new Connection(write, { read })

    const value = await db.useWritePdo(async () => {
      await db.select('a')
      await db.select('b')
      return 42
    })
    await db.select('c')

    expect(value).toBe(42)
    expect(write.log).toEqual(['a', 'b'])
    expect(read.log).toEqual(['c'])
  })

  it('selects inside a transaction read from the write driver (read-your-writes)', async () => {
    const write = new FakeDriver()
    const read = new FakeDriver()
    const db = new Connection(write, { read })

    await db.transaction(async (tx) => {
      await tx.statement('insert into users (name) values (?)', ['Ada'])
      await tx.select('select * from users')
    })

    expect(read.log).toEqual([])
    expect(write.log).toEqual([
      'begin',
      'insert into users (name) values (?)',
      'select * from users',
      'commit',
    ])
  })

  it('sticky reads move to the write driver after the first write', async () => {
    const write = new FakeDriver()
    const read = new FakeDriver()
    const db = new Connection(write, { read, sticky: true })

    await db.select('before write') // read driver
    await db.statement('insert into t values (1)') // write driver, flips sticky
    await db.select('after write') // now read driver because of sticky

    expect(read.log).toEqual(['before write'])
    expect(write.log).toEqual(['insert into t values (1)', 'after write'])
  })

  it('close() closes both drivers when split', async () => {
    const write = new FakeDriver()
    const read = new FakeDriver()
    const db = new Connection(write, { read })
    await db.close()
    expect(write.closed).toBe(true)
    expect(read.closed).toBe(true)
  })
})
