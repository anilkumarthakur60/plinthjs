import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Model } from './model'

import type { EloquentBuilder } from './eloquent'
import type { Connection } from '@plinthjs/database'

// A deterministic clock the timestamp-sensitive tests advance by hand.
let clock = new Date('2026-06-07T00:00:00.000Z')
function setClock(iso: string): void {
  clock = new Date(iso)
}

// --- Test models -----------------------------------------------------------

class User extends Model {
  static override table = 'users'
  static override connection: Connection | undefined
  static override fillable = ['email', 'name', 'role', 'hits']
  static override casts = { hits: 'int' as const }
  static override now = (): Date => clock
}

// A soft-deleting model whose `prunable()` removes anyone marked expired.
class Token extends Model {
  static override table = 'tokens'
  static override connection: Connection | undefined
  static override softDeletes = true
  static override timestamps = false
  static override fillable = ['name', 'expired']
  static override casts = { expired: 'boolean' as const }

  static override prunable(): EloquentBuilder<Model> {
    return this.newQuery().where('expired', 1)
  }
}

// A hard-deleting model with no custom prunable rule (default matches nothing).
class Log extends Model {
  static override table = 'logs'
  static override connection: Connection | undefined
  static override timestamps = false
  static override fillable = ['message']
}

let connection: Connection

async function migrate(conn: Connection): Promise<void> {
  const schema = new Schema(conn)
  await schema.create('users', (t) => {
    t.id()
    t.string('email')
    t.string('name').nullable()
    t.string('role').nullable()
    t.integer('hits').nullable()
    t.timestamps()
  })
  await schema.create('tokens', (t) => {
    t.id()
    t.string('name')
    t.boolean('expired').nullable()
    t.dateTime('deleted_at').nullable()
  })
  await schema.create('logs', (t) => {
    t.id()
    t.string('message')
  })
}

const models = [User, Token, Log]

beforeEach(async () => {
  setClock('2026-06-07T00:00:00.000Z')
  connection = sqliteConnection()
  await migrate(connection)
  for (const m of models) m.connection = connection
})

afterEach(async () => {
  await connection.close()
})

// --- firstOrNew ------------------------------------------------------------

describe('firstOrNew', () => {
  it('returns an existing model when one matches', async () => {
    const created = await User.create({ email: 'a@b.com', name: 'Ada' })
    const found = await User.firstOrNew({ email: 'a@b.com' })
    expect(found.exists).toBe(true)
    expect(found.getKey()).toBe(created.getKey())
    expect(found.getAttribute('name')).toBe('Ada')
  })

  it('returns a new unsaved model merging attributes and values when none matches', async () => {
    const user = await User.firstOrNew({ email: 'new@b.com' }, { name: 'Grace' })
    expect(user.exists).toBe(false)
    expect(user.getKey()).toBeUndefined()
    expect(user.getAttribute('email')).toBe('new@b.com')
    expect(user.getAttribute('name')).toBe('Grace')
    expect(await User.newQuery().count()).toBe(0)
  })

  it('matches on every attribute key', async () => {
    await User.create({ email: 'a@b.com', role: 'admin' })
    await User.create({ email: 'a@b.com', role: 'user' })
    const found = await User.firstOrNew({ email: 'a@b.com', role: 'user' })
    expect(found.exists).toBe(true)
    expect(found.getAttribute('role')).toBe('user')
  })
})

// --- firstOrCreate ---------------------------------------------------------

describe('firstOrCreate', () => {
  it('returns the existing model without inserting a duplicate', async () => {
    const created = await User.create({ email: 'a@b.com', name: 'Ada' })
    const result = await User.firstOrCreate({ email: 'a@b.com' }, { name: 'IGNORED' })
    expect(result.getKey()).toBe(created.getKey())
    expect(result.getAttribute('name')).toBe('Ada')
    expect(await User.newQuery().count()).toBe(1)
  })

  it('creates and persists a new model merging attributes and values', async () => {
    setClock('2026-06-08T09:00:00.000Z')
    const result = await User.firstOrCreate({ email: 'new@b.com' }, { name: 'Linus', hits: 3 })
    expect(result.exists).toBe(true)
    expect(result.getKey()).toBeGreaterThan(0)
    expect(result.getAttribute('name')).toBe('Linus')
    expect(result.getRawAttribute('created_at')).toBe('2026-06-08T09:00:00.000Z')

    const fresh = await User.find(result.getKey())
    expect(fresh?.getAttribute('email')).toBe('new@b.com')
    expect(fresh?.getAttribute('hits')).toBe(3)
  })
})

// --- updateOrCreate --------------------------------------------------------

describe('updateOrCreate', () => {
  it('updates the matching model with the given values', async () => {
    const created = await User.create({ email: 'a@b.com', name: 'Ada', hits: 1 })
    const result = await User.updateOrCreate(
      { email: 'a@b.com' },
      { name: 'Ada Lovelace', hits: 9 },
    )

    expect(result.getKey()).toBe(created.getKey())
    expect(result.getAttribute('name')).toBe('Ada Lovelace')
    expect(await User.newQuery().count()).toBe(1)

    const fresh = await User.find(created.getKey())
    expect(fresh?.getAttribute('name')).toBe('Ada Lovelace')
    expect(fresh?.getAttribute('hits')).toBe(9)
  })

  it('creates a new persisted model when none matches', async () => {
    const result = await User.updateOrCreate({ email: 'fresh@b.com' }, { name: 'Margaret' })
    expect(result.exists).toBe(true)
    expect(result.getAttribute('email')).toBe('fresh@b.com')
    expect(result.getAttribute('name')).toBe('Margaret')
    expect(await User.newQuery().count()).toBe(1)
  })

  it('works through the EloquentBuilder directly', async () => {
    await User.create({ email: 'a@b.com', name: 'Ada' })
    const result = await User.newQuery().updateOrCreate({ email: 'a@b.com' }, { name: 'Renamed' })
    expect(result.getAttribute('name')).toBe('Renamed')
  })
})

// --- upsert ----------------------------------------------------------------

describe('upsert', () => {
  beforeEach(async () => {
    // `email` must be unique for the conflict target to fire.
    await connection.statement('create unique index users_email_unique on users (email)')
  })

  it('inserts rows that do not conflict', async () => {
    const affected = await User.upsert(
      [
        { email: 'a@b.com', name: 'Ada' },
        { email: 'c@d.com', name: 'Grace' },
      ],
      'email',
    )
    expect(affected).toBeGreaterThan(0)
    expect(await User.newQuery().count()).toBe(2)
  })

  it('updates existing rows on a unique conflict', async () => {
    await User.create({ email: 'a@b.com', name: 'Ada', hits: 1 })
    await User.upsert([{ email: 'a@b.com', name: 'Ada Lovelace', hits: 9 }], 'email')

    expect(await User.newQuery().count()).toBe(1)
    const ada = await User.newQuery().where('email', 'a@b.com').first()
    expect(ada?.getAttribute('name')).toBe('Ada Lovelace')
    expect(ada?.getAttribute('hits')).toBe(9)
  })

  it('only updates the named columns, leaving others intact', async () => {
    await User.create({ email: 'a@b.com', name: 'Ada', hits: 1 })
    await User.upsert([{ email: 'a@b.com', name: 'IGNORED', hits: 42 }], 'email', ['hits'])

    const ada = await User.newQuery().where('email', 'a@b.com').first()
    expect(ada?.getAttribute('name')).toBe('Ada')
    expect(ada?.getAttribute('hits')).toBe(42)
  })

  it('stamps created_at and updated_at on inserted rows when timestamps are on', async () => {
    setClock('2026-06-09T07:00:00.000Z')
    await User.upsert([{ email: 'a@b.com', name: 'Ada' }], 'email')
    const ada = await User.newQuery().where('email', 'a@b.com').first()
    expect(ada?.getRawAttribute('created_at')).toBe('2026-06-09T07:00:00.000Z')
    expect(ada?.getRawAttribute('updated_at')).toBe('2026-06-09T07:00:00.000Z')
  })

  it('refreshes updated_at on conflict even when an explicit update list omits it', async () => {
    setClock('2026-06-09T07:00:00.000Z')
    await User.create({ email: 'a@b.com', name: 'Ada', hits: 1 })
    const before = await User.newQuery().where('email', 'a@b.com').first()
    const original = before?.getRawAttribute('updated_at')

    setClock('2026-06-10T08:00:00.000Z')
    await User.upsert([{ email: 'a@b.com', name: 'X', hits: 5 }], 'email', ['hits'])

    const ada = await User.newQuery().where('email', 'a@b.com').first()
    expect(ada?.getAttribute('hits')).toBe(5)
    expect(ada?.getAttribute('name')).toBe('Ada') // not in the update list
    expect(ada?.getRawAttribute('updated_at')).toBe('2026-06-10T08:00:00.000Z')
    expect(ada?.getRawAttribute('updated_at')).not.toBe(original)
  })

  it('returns 0 for an empty row set without touching the table', async () => {
    await User.create({ email: 'a@b.com' })
    expect(await User.upsert([], 'email')).toBe(0)
    expect(await User.newQuery().count()).toBe(1)
  })
})

// --- chunk / each ----------------------------------------------------------

describe('chunk', () => {
  beforeEach(async () => {
    for (let i = 1; i <= 7; i += 1) {
      await User.create({ email: `u${i}@b.com`, name: `User ${i}` })
    }
  })

  it('pages through every row in blocks of size', async () => {
    const sizes: number[] = []
    const seen: unknown[] = []
    const result = await User.chunk(3, (models) => {
      sizes.push(models.length)
      for (const m of models) seen.push(m.getKey())
    })
    expect(result).toBe(true)
    expect(sizes).toEqual([3, 3, 1])
    expect(seen).toHaveLength(7)
    // Every chunked model is a hydrated, existing instance.
    expect(seen.every((id) => typeof id === 'number')).toBe(true)
  })

  it('stops early when the callback returns false', async () => {
    const seen: number[] = []
    const result = await User.chunk(2, (models) => {
      seen.push(models.length)
      if (seen.length === 2) return false
      return
    })
    expect(result).toBe(false)
    expect(seen).toEqual([2, 2])
  })

  it('honours where constraints and ordering on the builder', async () => {
    const names: string[] = []
    await User.newQuery()
      .where('email', '!=', 'u1@b.com')
      .orderByDesc('id')
      .chunk(2, (models) => {
        for (const m of models) names.push(m.getAttribute('name'))
      })
    expect(names[0]).toBe('User 7')
    expect(names).toHaveLength(6)
  })

  it('returns true without invoking the callback for an empty table', async () => {
    let called = false
    const result = await Log.chunk(5, () => {
      called = true
    })
    expect(result).toBe(true)
    expect(called).toBe(false)
  })
})

describe('each', () => {
  beforeEach(async () => {
    for (let i = 1; i <= 5; i += 1) {
      await User.create({ email: `u${i}@b.com`, name: `User ${i}` })
    }
  })

  it('invokes the callback once per row with an incrementing index', async () => {
    const indexes: number[] = []
    const result = await User.each(
      (_model, index) => {
        indexes.push(index)
      },
      2, // small page size to exercise paging
    )
    expect(result).toBe(true)
    expect(indexes).toEqual([0, 1, 2, 3, 4])
  })

  it('stops early when the callback returns false', async () => {
    let count = 0
    const result = await User.each((_model) => {
      count += 1
      if (count === 3) return false
      return
    }, 2)
    expect(result).toBe(false)
    expect(count).toBe(3)
  })
})

// --- cursor / lazy ---------------------------------------------------------

describe('cursor / lazy', () => {
  beforeEach(async () => {
    for (let i = 1; i <= 5; i += 1) {
      await User.create({ email: `u${i}@b.com`, name: `User ${i}` })
    }
  })

  it('streams hydrated models one at a time', async () => {
    const names: string[] = []
    for await (const user of User.cursor(2)) {
      expect(user.exists).toBe(true)
      names.push(user.getAttribute('name'))
    }
    expect(names).toEqual(['User 1', 'User 2', 'User 3', 'User 4', 'User 5'])
  })

  it('lazy is an alias yielding the same stream', async () => {
    let count = 0
    for await (const _user of User.lazy(10)) count += 1
    expect(count).toBe(5)
  })

  it('supports early break from the consumer', async () => {
    const seen: string[] = []
    for await (const user of User.cursor(2)) {
      seen.push(user.getAttribute('name'))
      if (seen.length === 3) break
    }
    expect(seen).toEqual(['User 1', 'User 2', 'User 3'])
  })

  it('streams nothing for an empty table', async () => {
    let count = 0
    for await (const _log of Log.cursor()) count += 1
    expect(count).toBe(0)
  })

  it('honours builder constraints', async () => {
    const names: string[] = []
    for await (const user of User.newQuery().where('email', '!=', 'u1@b.com').lazy(2)) {
      names.push(user.getAttribute('name'))
    }
    expect(names).toHaveLength(4)
    expect(names).not.toContain('User 1')
  })
})

// --- pruning ---------------------------------------------------------------

describe('pruning', () => {
  it('prunes only the records matched by prunable() (soft delete)', async () => {
    await Token.create({ name: 'fresh', expired: false })
    await Token.create({ name: 'stale-1', expired: true })
    await Token.create({ name: 'stale-2', expired: true })

    const pruned = await Token.pruneAll()
    expect(pruned).toBe(2)

    // Soft-deleted rows vanish from the default query but remain physically.
    expect(await Token.newQuery().count()).toBe(1)
    expect(await Token.withTrashed().count()).toBe(3)
    const survivors = await Token.newQuery().get()
    expect(survivors.map((t) => t.getAttribute('name'))).toEqual(['fresh'])
  })

  it('hard-deletes prunable rows and pages until exhausted', async () => {
    class Stale extends Model {
      static override table = 'logs'
      static override connection: Connection | undefined
      static override timestamps = false
      static override fillable = ['message']
      static override prunable(): EloquentBuilder<Model> {
        return this.newQuery()
      }
    }
    Stale.connection = connection
    for (let i = 1; i <= 5; i += 1) await Stale.create({ message: `m${i}` })

    const pruned = await Stale.pruneAll(2)
    expect(pruned).toBe(5)
    expect(await Stale.newQuery().count()).toBe(0)
  })

  it('default prunable() matches nothing, so pruneAll removes nothing', async () => {
    await Log.create({ message: 'keep me' })
    expect(await Log.pruneAll()).toBe(0)
    expect(await Log.newQuery().count()).toBe(1)
  })
})
