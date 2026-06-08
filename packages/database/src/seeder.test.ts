import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Seeder, runSeeder, runSeeders } from './seeder'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

class UserSeeder extends Seeder {
  async run(connection: Connection): Promise<void> {
    await connection.table('users').insert([{ name: 'Ada' }, { name: 'Linus' }])
  }
}

class RoleSeeder extends Seeder {
  async run(connection: Connection): Promise<void> {
    await connection.table('roles').insert({ name: 'admin' })
  }
}

// A root seeder that delegates to children via `call` — the Laravel `DatabaseSeeder` pattern.
class DatabaseSeeder extends Seeder {
  async run(): Promise<void> {
    await this.call([UserSeeder, RoleSeeder])
  }
}

describe('Seeder — execution against node:sqlite', () => {
  let db: Connection

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement('create table users (id integer primary key autoincrement, name text)')
    await db.statement('create table roles (id integer primary key autoincrement, name text)')
  })

  afterEach(async () => {
    await db.close()
  })

  it('runs a single seeder via runSeeder', async () => {
    await runSeeder(db, new UserSeeder())
    expect(await db.table('users').pluck<string>('name')).toEqual(['Ada', 'Linus'])
  })

  it('instantiates a seeder class passed to runSeeder', async () => {
    await runSeeder(db, UserSeeder)
    expect(await db.table('users').count()).toBe(2)
  })

  it('delegates to child seeders through call()', async () => {
    await runSeeder(db, DatabaseSeeder)
    expect(await db.table('users').count()).toBe(2)
    expect(await db.table('roles').pluck<string>('name')).toEqual(['admin'])
  })

  it('exposes the bound connection to subclasses', async () => {
    let seen: Connection | null = null
    class Probe extends Seeder {
      async run(): Promise<void> {
        seen = this.peekConnection()
      }

      peekConnection(): Connection {
        // Re-expose the protected accessor for assertion purposes.
        return (this as unknown as { connection: Connection }).connection
      }
    }
    await runSeeder(db, new Probe())
    expect(seen).toBe(db)
  })

  it('accepts a single seeder (not just an array) in call()', async () => {
    class Single extends Seeder {
      async run(): Promise<void> {
        await this.call(UserSeeder)
      }
    }
    await runSeeder(db, new Single())
    expect(await db.table('users').count()).toBe(2)
  })

  it('throws when the protected connection is read before binding', () => {
    class Detached extends Seeder {
      async run(): Promise<void> {
        // no-op
      }

      read(): Connection {
        return (this as unknown as { connection: Connection }).connection
      }
    }
    expect(() => new Detached().read()).toThrow(/no bound connection/)
  })
})

describe('Seeder runner — runSeeders / Seeder.call / once de-dup', () => {
  let db: Connection
  /** Records, in order, which seeders ran — used to assert ordering and de-dup. */
  let order: string[]

  class A extends Seeder {
    async run(): Promise<void> {
      order.push('A')
    }
  }
  class B extends Seeder {
    async run(): Promise<void> {
      order.push('B')
    }
  }

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement('create table users (id integer primary key autoincrement, name text)')
    await db.statement('create table roles (id integer primary key autoincrement, name text)')
    order = []
  })

  afterEach(async () => {
    await db.close()
  })

  it('runSeeders runs a list in order', async () => {
    await runSeeders(db, [A, B])
    expect(order).toEqual(['A', 'B'])
  })

  it('runSeeders accepts a single seeder ref', async () => {
    await runSeeders(db, A)
    expect(order).toEqual(['A'])
    expect(order).toHaveLength(1)
  })

  it('Seeder.call is the static entrypoint for the runner', async () => {
    await Seeder.call(db, [A, B])
    expect(order).toEqual(['A', 'B'])
  })

  it('without `once`, the same seeder runs every time it is referenced', async () => {
    await runSeeders(db, [A, A])
    expect(order).toEqual(['A', 'A'])
  })

  it('with `once`, a repeated seeder runs only once', async () => {
    await runSeeders(db, [A, B, A], { once: true })
    expect(order).toEqual(['A', 'B'])
    expect(order.filter((name) => name === 'A')).toHaveLength(1)
  })

  it('`once` de-dup spans nested call()s', async () => {
    // Two parents that both call A; with `once`, A runs only on the first encounter.
    class Parent1 extends Seeder {
      async run(): Promise<void> {
        order.push('P1')
        await this.call(A)
      }
    }
    class Parent2 extends Seeder {
      async run(): Promise<void> {
        order.push('P2')
        await this.call(A)
      }
    }
    await runSeeders(db, [Parent1, Parent2], { once: true })
    expect(order).toEqual(['P1', 'A', 'P2'])
    expect(order.filter((name) => name === 'A')).toHaveLength(1)
  })

  it('without `once`, nested call()s re-run a shared child each time', async () => {
    class Parent1 extends Seeder {
      async run(): Promise<void> {
        await this.call(A)
      }
    }
    class Parent2 extends Seeder {
      async run(): Promise<void> {
        await this.call(A)
      }
    }
    await runSeeders(db, [Parent1, Parent2])
    expect(order.filter((name) => name === 'A')).toHaveLength(2)
  })
})
