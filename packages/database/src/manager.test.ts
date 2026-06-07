import { afterEach, describe, expect, it } from 'vitest'

import { createDatabaseManager, DatabaseManager } from './manager'

import type { ConnectionConfig } from './manager'

const usersTable = 'create table users (id integer primary key autoincrement, name text)'

/** Track managers so each test tears down its open connections. */
const managers: DatabaseManager[] = []

function track(manager: DatabaseManager): DatabaseManager {
  managers.push(manager)
  return manager
}

afterEach(async () => {
  while (managers.length > 0) {
    const manager = managers.pop()
    if (manager) await manager.disconnectAll()
  }
})

describe('DatabaseManager', () => {
  it('resolves the default connection when no name is given', () => {
    const manager = track(
      new DatabaseManager({
        default: 'primary',
        connections: { primary: { driver: 'sqlite' } },
      }),
    )
    expect(manager.getDefaultName()).toBe('primary')
    const conn = manager.connection()
    expect(conn).toBe(manager.connection('primary'))
  })

  it('falls back to a "default" name when none is configured', () => {
    const manager = track(new DatabaseManager({ connections: { default: { driver: 'sqlite' } } }))
    expect(manager.getDefaultName()).toBe('default')
    expect(manager.connection()).toBeDefined()
  })

  it('resolves named connections', () => {
    const manager = track(
      new DatabaseManager({
        default: 'a',
        connections: { a: { driver: 'sqlite' }, b: { driver: 'sqlite' } },
      }),
    )
    expect(manager.connection('a')).toBeDefined()
    expect(manager.connection('b')).toBeDefined()
    expect(manager.connection('a')).not.toBe(manager.connection('b'))
  })

  it('caches: repeat calls return the same Connection instance', () => {
    const manager = track(
      new DatabaseManager({
        default: 'a',
        connections: { a: { driver: 'sqlite' }, b: { driver: 'sqlite' } },
      }),
    )
    const first = manager.connection('a')
    const second = manager.connection('a')
    expect(first).toBe(second)
    // default resolves to the same cached instance as the named lookup
    expect(manager.connection()).toBe(first)
  })

  it('isolates separate connections (a table on one is not visible on the other)', async () => {
    const manager = track(
      new DatabaseManager({
        default: 'a',
        connections: { a: { driver: 'sqlite' }, b: { driver: 'sqlite' } },
      }),
    )
    const a = manager.connection('a')
    const b = manager.connection('b')

    await a.statement(usersTable)
    await a.table('users').insert([{ name: 'Ada' }])

    const onA = await a.table('users').get()
    expect(onA).toHaveLength(1)

    // The table only exists on connection `a`; querying `b` should fail (no such table).
    await expect(b.table('users').get()).rejects.toThrow()
  })

  it('purge then re-resolve gives a fresh instance', async () => {
    const manager = track(
      new DatabaseManager({
        default: 'a',
        connections: { a: { driver: 'sqlite' } },
      }),
    )
    const before = manager.connection('a')
    await before.statement(usersTable)
    await before.table('users').insert([{ name: 'Linus' }])
    expect(await before.table('users').get()).toHaveLength(1)

    await manager.purge('a')

    const after = manager.connection('a')
    // Identity compared as a boolean so the matcher never serializes the closed handle.
    expect(after === before).toBe(false)
    // Fresh in-memory database: the previous table is gone.
    await expect(after.table('users').get()).rejects.toThrow()
  })

  it('purge with no name targets the default connection', async () => {
    const manager = track(
      new DatabaseManager({
        default: 'a',
        connections: { a: { driver: 'sqlite' } },
      }),
    )
    const before = manager.connection()
    await manager.purge()
    expect(manager.connection() === before).toBe(false)
  })

  it('purge is a no-op for a never-opened connection', async () => {
    const manager = track(new DatabaseManager({ connections: { a: { driver: 'sqlite' } } }))
    await expect(manager.purge('a')).resolves.toBeUndefined()
  })

  it('addConnection registers a config that can be resolved later', () => {
    const manager = track(new DatabaseManager())
    expect(manager.addConnection('late', { driver: 'sqlite' })).toBe(manager)
    expect(manager.connection('late')).toBeDefined()
  })

  it('setDefault changes which connection is resolved by default', () => {
    const manager = track(
      new DatabaseManager({
        default: 'a',
        connections: { a: { driver: 'sqlite' }, b: { driver: 'sqlite' } },
      }),
    )
    expect(manager.setDefault('b')).toBe(manager)
    expect(manager.getDefaultName()).toBe('b')
    expect(manager.connection()).toBe(manager.connection('b'))
  })

  it('disconnectAll closes and clears every open connection', async () => {
    const manager = new DatabaseManager({
      default: 'a',
      connections: { a: { driver: 'sqlite' }, b: { driver: 'sqlite' } },
    })
    const a = manager.connection('a')
    manager.connection('b')
    await manager.disconnectAll()
    // After disconnecting, resolving again builds a brand-new instance.
    expect(manager.connection('a') === a).toBe(false)
    await manager.disconnectAll()
  })

  it('throws a clear error for an unknown connection name', () => {
    const manager = track(new DatabaseManager({ connections: { a: { driver: 'sqlite' } } }))
    expect(() => manager.connection('missing')).toThrow(/\[missing\] is not configured/)
  })

  it('throws a clear error for an unsupported driver', () => {
    const manager = track(
      new DatabaseManager({
        connections: {
          // Force an out-of-union driver to exercise the runtime guard.
          weird: { driver: 'mysql' } as unknown as ConnectionConfig,
        },
      }),
    )
    expect(() => manager.connection('weird')).toThrow(/Unsupported database driver \[mysql\]/)
  })
})

describe('createDatabaseManager', () => {
  it('returns a configured DatabaseManager', () => {
    const manager = track(
      createDatabaseManager({ default: 'x', connections: { x: { driver: 'sqlite' } } }),
    )
    expect(manager).toBeInstanceOf(DatabaseManager)
    expect(manager.getDefaultName()).toBe('x')
    expect(manager.connection()).toBeDefined()
  })

  it('defaults its config to an empty object', () => {
    const manager = track(createDatabaseManager())
    expect(manager.getDefaultName()).toBe('default')
  })
})
