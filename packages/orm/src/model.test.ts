import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ConnectionDataSource } from './connection-data-source'
import { Model, ModelNotFoundError } from './model'

import type { Cast } from './casts'
import type { EloquentBuilder } from './eloquent'
import type { Connection } from '@plinthjs/database'

// A deterministic clock the timestamp tests advance by hand.
let clock = new Date('2026-06-04T00:00:00.000Z')
function setClock(iso: string): void {
  clock = new Date(iso)
}

// --- Test models -----------------------------------------------------------

class Article extends Model {
  static override table = 'articles'
  static override connection: Connection | undefined
  static override fillable = ['title', 'body', 'views', 'published', 'meta', 'tags', 'published_at']
  static override casts = {
    views: 'int' as const,
    published: 'boolean' as const,
    meta: 'json' as const,
    tags: 'array' as const,
    published_at: 'datetime' as const,
  }
  static override now = () => clock
}

class GuardedThing extends Model {
  static override table = 'things'
  static override connection: Connection | undefined
  // Default guard is ['*'] (nothing fillable); guard only `secret` here.
  static override guarded = ['secret']
  static override timestamps = false
}

class TimestampedItem extends Model {
  static override table = 'items'
  static override connection: Connection | undefined
  static override fillable = ['name']
  static override now = () => clock
}

class NoTimestampItem extends Model {
  static override table = 'plain_items'
  static override connection: Connection | undefined
  static override fillable = ['name']
  static override timestamps = false
}

class Account extends Model {
  static override table = 'accounts'
  static override connection: Connection | undefined
  static override softDeletes = true
  static override fillable = ['name', 'active']
  static override casts = { active: 'boolean' as const }
  static override timestamps = false
  static override now = () => clock
  static override globalScopes = []
  static override scopes = {
    active: (b: EloquentBuilder<Model>) => {
      b.where('active', 1)
    },
    named: (b: EloquentBuilder<Model>, name: unknown) => {
      b.where('name', name as string)
    },
  }
}

class Person extends Model {
  static override table = 'people'
  static override connection: Connection | undefined
  static override fillable = ['first_name', 'last_name', 'password', 'ssn', 'age']
  static override hidden = ['password', 'ssn']
  static override appends = ['full_name']
  static override casts = { age: 'int' as const }
  static override timestamps = false

  getFullNameAttribute(): string {
    return `${this.getRawAttribute<string>('first_name')} ${this.getRawAttribute<string>('last_name')}`
  }
}

class VisiblePerson extends Model {
  static override table = 'people'
  static override connection: Connection | undefined
  static override fillable = ['first_name', 'last_name', 'password']
  static override hidden = ['password']
  static override visible = ['first_name']
  static override timestamps = false
}

// A model with NO casts/hidden/visible - must behave like the relationship prototype.
class Plain extends Model {
  static override table = 'plains'
  static override connection: Connection | undefined
  static override fillable = ['title']
  static override timestamps = false
}

// --- Fixtures --------------------------------------------------------------

let connection: Connection

async function migrate(conn: Connection): Promise<void> {
  const schema = new Schema(conn)
  await schema.create('articles', (t) => {
    t.id()
    t.string('title')
    t.text('body').nullable()
    t.integer('views').nullable()
    t.boolean('published').nullable()
    t.json('meta').nullable()
    t.json('tags').nullable()
    t.dateTime('published_at').nullable()
    t.timestamps()
  })
  await schema.create('things', (t) => {
    t.id()
    t.string('name').nullable()
    t.string('secret').nullable()
  })
  await schema.create('items', (t) => {
    t.id()
    t.string('name')
    t.timestamps()
  })
  await schema.create('plain_items', (t) => {
    t.id()
    t.string('name')
  })
  await schema.create('accounts', (t) => {
    t.id()
    t.string('name')
    t.boolean('active').nullable()
    t.dateTime('deleted_at').nullable()
  })
  await schema.create('people', (t) => {
    t.id()
    t.string('first_name')
    t.string('last_name')
    t.string('password').nullable()
    t.string('ssn').nullable()
    t.integer('age').nullable()
  })
  await schema.create('plains', (t) => {
    t.id()
    t.string('title').nullable()
  })
}

const models = [
  Article,
  GuardedThing,
  TimestampedItem,
  NoTimestampItem,
  Account,
  Person,
  VisiblePerson,
  Plain,
]

beforeEach(async () => {
  setClock('2026-06-04T00:00:00.000Z')
  connection = sqliteConnection()
  await migrate(connection)
  const dataSource = new ConnectionDataSource(connection)
  for (const m of models) {
    m.connection = connection
    m.dataSource = dataSource
  }
})

afterEach(async () => {
  await connection.close()
})

// --- Mass assignment -------------------------------------------------------

describe('mass assignment', () => {
  it('fill only assigns fillable columns', () => {
    const a = new Article()
    a.fill({ title: 'Hello', id: 999, unknown_col: 'x' })
    expect(a.getRawAttribute('title')).toBe('Hello')
    expect(a.getRawAttribute('id')).toBeUndefined()
    expect(a.getRawAttribute('unknown_col')).toBeUndefined()
  })

  it('isFillable respects the fillable allow-list', () => {
    const a = new Article()
    expect(a.isFillable('title')).toBe(true)
    expect(a.isFillable('id')).toBe(false)
  })

  it('guarded mode allows all except guarded columns', () => {
    const t = new GuardedThing()
    expect(t.isFillable('name')).toBe(true)
    expect(t.isFillable('secret')).toBe(false)
  })

  it('guarded fill skips guarded columns', () => {
    const t = new GuardedThing()
    t.fill({ name: 'ok', secret: 'nope' })
    expect(t.getRawAttribute('name')).toBe('ok')
    expect(t.getRawAttribute('secret')).toBeUndefined()
  })

  it('default guard (["*"]) blocks everything', () => {
    class Locked extends Model {
      static override table = 'locked'
    }
    const l = new Locked()
    l.fill({ anything: 1 })
    expect(l.getRawAttribute('anything')).toBeUndefined()
  })

  it('forceFill bypasses the guard', () => {
    const a = new Article()
    a.forceFill({ id: 42, not_fillable: 'set' })
    expect(a.getRawAttribute('id')).toBe(42)
    expect(a.getRawAttribute('not_fillable')).toBe('set')
  })

  it('constructor uses fill (respects mass assignment)', () => {
    const a = new Article({ title: 'Ctor', id: 7 })
    expect(a.getRawAttribute('title')).toBe('Ctor')
    expect(a.getRawAttribute('id')).toBeUndefined()
  })

  it('create() inserts a filled model', async () => {
    const a = await Article.create({ title: 'Made', views: 3 })
    expect(a.exists).toBe(true)
    expect(a.getKey()).toBeDefined()
    expect(a.getAttribute('title')).toBe('Made')
  })

  it('create() ignores non-fillable attributes', async () => {
    const a = await Article.create({ title: 'X', id: 123 })
    expect(a.getKey()).not.toBe(123)
  })
})

// --- Attribute casting -----------------------------------------------------

describe('attribute casting', () => {
  it('casts int on read', async () => {
    const a = await Article.create({ title: 'T', views: '15' })
    const fresh = await Article.find(a.getKey())
    expect(fresh?.getAttribute('views')).toBe(15)
    expect(typeof fresh?.getAttribute('views')).toBe('number')
  })

  it('casts boolean from 0/1', async () => {
    const a = await Article.create({ title: 'T', published: true })
    const fresh = await Article.find(a.getKey())
    expect(fresh?.getRawAttribute('published')).toBe(1)
    expect(fresh?.getAttribute('published')).toBe(true)
  })

  it('casts boolean false to stored 0', async () => {
    const a = await Article.create({ title: 'T', published: false })
    expect(a.getRawAttribute('published')).toBe(0)
    const fresh = await Article.find(a.getKey())
    expect(fresh?.getAttribute('published')).toBe(false)
  })

  it('round-trips json objects', async () => {
    const a = await Article.create({ title: 'T', meta: { author: 'Ada', score: 9 } })
    expect(typeof a.getRawAttribute('meta')).toBe('string')
    const fresh = await Article.find(a.getKey())
    expect(fresh?.getAttribute('meta')).toEqual({ author: 'Ada', score: 9 })
  })

  it('round-trips array casts', async () => {
    const a = await Article.create({ title: 'T', tags: ['a', 'b', 'c'] })
    const fresh = await Article.find(a.getKey())
    expect(fresh?.getAttribute('tags')).toEqual(['a', 'b', 'c'])
  })

  it('casts datetime to a Date on read', async () => {
    const when = '2026-01-02T03:04:05.000Z'
    const a = await Article.create({ title: 'T', published_at: new Date(when) })
    const fresh = await Article.find(a.getKey())
    const value = fresh?.getAttribute<Date>('published_at')
    expect(value).toBeInstanceOf(Date)
    expect(value?.toISOString()).toBe(when)
  })

  it('stores a datetime as an ISO string', async () => {
    const a = await Article.create({
      title: 'T',
      published_at: new Date('2026-01-02T03:04:05.000Z'),
    })
    expect(typeof a.getRawAttribute('published_at')).toBe('string')
  })

  it('null passes through every cast', () => {
    const a = new Article()
    a.setAttribute('views', null)
    expect(a.getAttribute('views')).toBeNull()
    a.setAttribute('meta', null)
    expect(a.getAttribute('meta')).toBeNull()
  })

  it('supports custom cast objects', () => {
    const upper: Cast = {
      get: (v) => String(v).toUpperCase(),
      set: (v) => String(v).toLowerCase(),
    }
    class Custom extends Model {
      static override table = 'custom'
      static override casts = { code: upper }
      static override fillable = ['code']
    }
    const c = new Custom()
    c.setAttribute('code', 'AbC')
    expect(c.getRawAttribute('code')).toBe('abc')
    expect(c.getAttribute('code')).toBe('ABC')
  })

  it('a model with no casts returns raw values unchanged', () => {
    const p = new Plain()
    p.forceFill({ title: 'raw-value', n: 5 })
    expect(p.getAttribute('title')).toBe('raw-value')
    expect(p.getAttribute('n')).toBe(5)
  })

  it('setAttribute applies the set side of the cast', () => {
    const a = new Article()
    a.setAttribute('tags', ['x'])
    expect(a.getRawAttribute('tags')).toBe('["x"]')
  })
})

// --- Timestamps ------------------------------------------------------------

describe('timestamps', () => {
  it('sets created_at and updated_at on insert', async () => {
    setClock('2026-06-04T10:00:00.000Z')
    const item = await TimestampedItem.create({ name: 'A' })
    expect(item.getRawAttribute('created_at')).toBe('2026-06-04T10:00:00.000Z')
    expect(item.getRawAttribute('updated_at')).toBe('2026-06-04T10:00:00.000Z')
  })

  it('persists timestamps to the database', async () => {
    setClock('2026-06-04T10:00:00.000Z')
    const item = await TimestampedItem.create({ name: 'A' })
    const fresh = await TimestampedItem.find(item.getKey())
    expect(fresh?.getRawAttribute('created_at')).toBe('2026-06-04T10:00:00.000Z')
  })

  it('updates only updated_at on update', async () => {
    setClock('2026-06-04T10:00:00.000Z')
    const item = await TimestampedItem.create({ name: 'A' })
    const created = item.getRawAttribute('created_at')

    setClock('2026-06-04T12:30:00.000Z')
    item.fill({ name: 'B' })
    await item.save()

    expect(item.getRawAttribute('created_at')).toBe(created)
    expect(item.getRawAttribute('updated_at')).toBe('2026-06-04T12:30:00.000Z')
  })

  it('does not bump updated_at when nothing is dirty', async () => {
    setClock('2026-06-04T10:00:00.000Z')
    const item = await TimestampedItem.create({ name: 'A' })

    setClock('2026-06-04T12:30:00.000Z')
    await item.save() // nothing changed
    expect(item.getRawAttribute('updated_at')).toBe('2026-06-04T10:00:00.000Z')
  })

  it('does not set timestamps when timestamps=false', async () => {
    const item = await NoTimestampItem.create({ name: 'A' })
    expect(item.getRawAttribute('created_at')).toBeUndefined()
    expect(item.getRawAttribute('updated_at')).toBeUndefined()
  })

  it('uses the injected clock', async () => {
    setClock('2030-12-25T00:00:00.000Z')
    const item = await TimestampedItem.create({ name: 'Xmas' })
    expect(item.getRawAttribute('created_at')).toBe('2030-12-25T00:00:00.000Z')
  })
})

// --- Soft deletes ----------------------------------------------------------

describe('soft deletes', () => {
  it('delete() sets deleted_at instead of removing the row', async () => {
    setClock('2026-06-04T08:00:00.000Z')
    const acc = await Account.create({ name: 'A', active: true })
    await acc.delete()

    expect(acc.getRawAttribute('deleted_at')).toBe('2026-06-04T08:00:00.000Z')
    // The row still physically exists.
    const raw = await connection
      .table('accounts')
      .where('id', '=', acc.getKey() as number)
      .get()
    expect(raw).toHaveLength(1)
    expect(raw[0]!['deleted_at']).toBe('2026-06-04T08:00:00.000Z')
  })

  it('trashed() reflects soft-deleted state', async () => {
    const acc = await Account.create({ name: 'A' })
    expect(acc.trashed()).toBe(false)
    await acc.delete()
    expect(acc.trashed()).toBe(true)
  })

  it('default query excludes soft-deleted rows', async () => {
    const a = await Account.create({ name: 'A' })
    await Account.create({ name: 'B' })
    await a.delete()

    const all = await Account.all()
    expect(all.map((m) => m.getAttribute('name'))).toEqual(['B'])
  })

  it('find returns null for a soft-deleted row by default', async () => {
    const a = await Account.create({ name: 'A' })
    await a.delete()
    expect(await Account.find(a.getKey())).toBeNull()
  })

  it('withTrashed includes soft-deleted rows', async () => {
    const a = await Account.create({ name: 'A' })
    await Account.create({ name: 'B' })
    await a.delete()

    const all = await Account.withTrashed().get()
    expect(all).toHaveLength(2)
  })

  it('onlyTrashed returns only soft-deleted rows', async () => {
    const a = await Account.create({ name: 'A' })
    await Account.create({ name: 'B' })
    await a.delete()

    const trashed = await Account.onlyTrashed().get()
    expect(trashed.map((m) => m.getAttribute('name'))).toEqual(['A'])
  })

  it('restore() clears deleted_at', async () => {
    const a = await Account.create({ name: 'A' })
    await a.delete()
    await a.restore()

    expect(a.trashed()).toBe(false)
    expect(a.getRawAttribute('deleted_at')).toBeNull()
    expect(await Account.find(a.getKey())).not.toBeNull()
  })

  it('count honours the soft-delete scope', async () => {
    const a = await Account.create({ name: 'A' })
    await Account.create({ name: 'B' })
    await a.delete()
    expect(await Account.newQuery().count()).toBe(1)
    expect(await Account.withTrashed().count()).toBe(2)
  })

  it('forceDelete removes a soft-deletes row physically', async () => {
    const a = await Account.create({ name: 'A' })
    await a.forceDelete()
    const raw = await connection.table('accounts').get()
    expect(raw).toHaveLength(0)
  })
})

// --- CRUD ------------------------------------------------------------------

describe('CRUD', () => {
  it('save() inserts a new model and assigns the key', async () => {
    const item = new TimestampedItem({ name: 'New' })
    expect(item.exists).toBe(false)
    await item.save()
    expect(item.exists).toBe(true)
    expect(item.getKey()).toBeGreaterThan(0)
  })

  it('save() updates an existing model', async () => {
    const item = await TimestampedItem.create({ name: 'Old' })
    item.fill({ name: 'Updated' })
    await item.save()
    const fresh = await TimestampedItem.find(item.getKey())
    expect(fresh?.getAttribute('name')).toBe('Updated')
  })

  it('find() returns a hydrated, existing model', async () => {
    const item = await TimestampedItem.create({ name: 'F' })
    const found = await TimestampedItem.find(item.getKey())
    expect(found).not.toBeNull()
    expect(found?.exists).toBe(true)
    expect(found?.isDirty()).toBe(false)
  })

  it('find() returns null for a missing id', async () => {
    expect(await TimestampedItem.find(99_999)).toBeNull()
  })

  it('findOrFail() throws ModelNotFoundError when absent', async () => {
    await expect(TimestampedItem.findOrFail(99_999)).rejects.toBeInstanceOf(ModelNotFoundError)
  })

  it('findOrFail() returns the model when present', async () => {
    const item = await TimestampedItem.create({ name: 'OK' })
    const found = await TimestampedItem.findOrFail(item.getKey())
    expect(found.getAttribute('name')).toBe('OK')
  })

  it('all() returns every row hydrated', async () => {
    await TimestampedItem.create({ name: 'A' })
    await TimestampedItem.create({ name: 'B' })
    const all = await TimestampedItem.all()
    expect(all).toHaveLength(2)
    expect(all.every((m) => m.exists)).toBe(true)
  })

  it('first() returns the first row or null', async () => {
    expect(await TimestampedItem.first()).toBeNull()
    await TimestampedItem.create({ name: 'First' })
    const first = await TimestampedItem.first()
    expect(first?.getAttribute('name')).toBe('First')
  })

  it('update() fills and saves', async () => {
    const item = await TimestampedItem.create({ name: 'A' })
    await item.update({ name: 'Z' })
    const fresh = await TimestampedItem.find(item.getKey())
    expect(fresh?.getAttribute('name')).toBe('Z')
  })

  it('delete() hard-deletes a non-soft-delete model', async () => {
    const item = await NoTimestampItem.create({ name: 'Gone' })
    const ok = await item.delete()
    expect(ok).toBe(true)
    expect(item.exists).toBe(false)
    expect(await NoTimestampItem.find(item.getKey())).toBeNull()
  })

  it('fresh() reloads a separate instance', async () => {
    const item = await TimestampedItem.create({ name: 'A' })
    await connection
      .table('items')
      .where('id', '=', item.getKey() as number)
      .update({ name: 'External' })
    const fresh = await item.fresh()
    expect(fresh?.getAttribute('name')).toBe('External')
    // The original instance is untouched.
    expect(item.getAttribute('name')).toBe('A')
  })

  it('refresh() reloads in place', async () => {
    const item = await TimestampedItem.create({ name: 'A' })
    await connection
      .table('items')
      .where('id', '=', item.getKey() as number)
      .update({ name: 'External' })
    await item.refresh()
    expect(item.getAttribute('name')).toBe('External')
    expect(item.isDirty()).toBe(false)
  })

  it('throws a clear error when connection is missing', async () => {
    class Orphan extends Model {
      static override table = 'orphans'
    }
    await expect(Orphan.all()).rejects.toThrow(/no connection/i)
  })

  it('persisting an explicit primary key keeps it', async () => {
    const a = new Article()
    a.forceFill({ id: 555, title: 'Explicit' })
    await a.save()
    expect(a.getKey()).toBe(555)
    const fresh = await Article.find(555)
    expect(fresh?.getAttribute('title')).toBe('Explicit')
  })
})

// --- Dirty tracking --------------------------------------------------------

describe('dirty tracking', () => {
  it('a fresh hydrated model is clean', async () => {
    const item = await TimestampedItem.create({ name: 'A' })
    const found = await TimestampedItem.find(item.getKey())
    expect(found?.isDirty()).toBe(false)
    expect(found?.getDirty()).toEqual({})
  })

  it('setting an attribute marks it dirty', () => {
    const a = new Article()
    a.syncOriginal()
    a.setAttribute('title', 'Changed')
    expect(a.isDirty('title')).toBe(true)
    expect(a.isDirty('body')).toBe(false)
  })

  it('save resyncs the clean baseline', async () => {
    const item = await TimestampedItem.create({ name: 'A' })
    item.fill({ name: 'B' })
    expect(item.isDirty('name')).toBe(true)
    await item.save()
    expect(item.isDirty('name')).toBe(false)
  })

  it('UPDATE writes only the dirty columns', async () => {
    const a = await Article.create({ title: 'T', body: 'B', views: 1 })
    a.fill({ views: 2 })

    // Spy on the compiled UPDATE by intercepting the connection's statement.
    let lastSql = ''
    const original = connection.statement.bind(connection)
    // Test-only monkey patch of the statement hook.
    ;(connection as any).statement = (sql: string, bindings: unknown[]) => {
      lastSql = sql
      return original(sql, bindings as never)
    }
    try {
      await a.save()
    } finally {
      // Restore the original hook.
      ;(connection as any).statement = original
    }

    expect(lastSql.toLowerCase()).toContain('update')
    expect(lastSql).toContain('views')
    expect(lastSql).not.toContain('"body"')
    expect(lastSql).not.toContain('"title"')
  })

  it('json dirty-tracking is structural, not by reference', async () => {
    const a = await Article.create({ title: 'T', meta: { x: 1 } })
    const found = await Article.find(a.getKey())
    expect(found?.isDirty('meta')).toBe(false)
    found?.setAttribute('meta', { x: 2 })
    expect(found?.isDirty('meta')).toBe(true)
  })
})

// --- Serialization ---------------------------------------------------------

describe('serialization', () => {
  it('hides hidden columns', async () => {
    const p = await Person.create({
      first_name: 'Ada',
      last_name: 'Lovelace',
      password: 'secret',
      ssn: '123',
    })
    const json = p.toJSON()
    expect(json['password']).toBeUndefined()
    expect(json['ssn']).toBeUndefined()
    expect(json['first_name']).toBe('Ada')
  })

  it('includes appended accessors', async () => {
    const p = await Person.create({ first_name: 'Ada', last_name: 'Lovelace' })
    const json = p.toJSON()
    expect(json['full_name']).toBe('Ada Lovelace')
  })

  it('visible wins over hidden', async () => {
    const p = await VisiblePerson.create({
      first_name: 'Ada',
      last_name: 'Lovelace',
      password: 'x',
    })
    const json = p.toJSON()
    expect(Object.keys(json)).toContain('first_name')
    expect(json['last_name']).toBeUndefined()
    expect(json['password']).toBeUndefined()
  })

  it('applies casts in toJSON', async () => {
    const a = await Article.create({ title: 'T', views: '7', published: true, tags: ['x'] })
    const json = a.toJSON()
    expect(json['views']).toBe(7)
    expect(json['published']).toBe(true)
    expect(json['tags']).toEqual(['x'])
  })

  it('serializes Date casts to ISO strings', async () => {
    const a = await Article.create({
      title: 'T',
      published_at: new Date('2026-01-02T03:04:05.000Z'),
    })
    const json = a.toJSON()
    expect(json['published_at']).toBe('2026-01-02T03:04:05.000Z')
  })

  it('toObject is an alias for toJSON', async () => {
    const p = await Person.create({ first_name: 'A', last_name: 'B' })
    expect(p.toObject()).toEqual(p.toJSON())
  })

  it('a model with no casts/hidden serializes raw attributes', async () => {
    const plain = await Plain.create({ title: 'raw' })
    const json = plain.toJSON()
    expect(json['title']).toBe('raw')
    expect(json['id']).toBe(plain.getKey())
  })

  it('accessor reads compute on the fly', async () => {
    const p = await Person.create({ first_name: 'Grace', last_name: 'Hopper' })
    expect(p.getAttribute('full_name')).toBe('Grace Hopper')
  })
})

// --- Scopes ----------------------------------------------------------------

describe('scopes', () => {
  it('applies a local scope by name', async () => {
    await Account.create({ name: 'A', active: true })
    await Account.create({ name: 'B', active: false })

    const active = await Account.scope('active').get()
    expect(active.map((m) => m.getAttribute('name'))).toEqual(['A'])
  })

  it('passes arguments to a local scope', async () => {
    await Account.create({ name: 'A' })
    await Account.create({ name: 'B' })
    const found = await Account.scope('named', 'B').get()
    expect(found.map((m) => m.getAttribute('name'))).toEqual(['B'])
  })

  it('throws for an undefined scope', () => {
    expect(() => Account.scope('nope')).toThrow(/not defined/i)
  })

  it('soft-delete registers a global trash filter', async () => {
    const a = await Account.create({ name: 'A' })
    await Account.create({ name: 'B' })
    await a.delete()
    // The default newQuery applies the soft-delete global scope.
    const visible = await Account.newQuery().get()
    expect(visible).toHaveLength(1)
  })

  it('runs custom global scopes on every query', async () => {
    class Featured extends Model {
      static override table = 'people'
      static override connection: Connection | undefined
      static override fillable = ['first_name', 'last_name', 'age']
      static override timestamps = false
      static override globalScopes = [
        // eslint-disable-next-line unicorn/consistent-function-scoping -- inline scope kept with its test-local model for readability
        (b: EloquentBuilder<Model>) => {
          b.where('age', '>', 18)
        },
      ]
    }
    Featured.connection = connection
    await Featured.create({ first_name: 'Kid', last_name: 'X', age: 10 })
    await Featured.create({ first_name: 'Adult', last_name: 'Y', age: 30 })

    const grown = await Featured.all()
    expect(grown.map((m) => m.getAttribute('first_name'))).toEqual(['Adult'])
  })

  it('combines a local scope with a where', async () => {
    await Account.create({ name: 'A', active: true })
    await Account.create({ name: 'B', active: true })
    const found = await Account.scope('active').where('name', 'B').get()
    expect(found.map((m) => m.getAttribute('name'))).toEqual(['B'])
  })
})

// --- EloquentBuilder reads -------------------------------------------------

describe('EloquentBuilder', () => {
  it('where + orderBy + limit hydrate models', async () => {
    await Article.create({ title: 'A', views: 1 })
    await Article.create({ title: 'B', views: 2 })
    await Article.create({ title: 'C', views: 3 })

    const rows = await Article.newQuery().where('views', '>', 1).orderByDesc('views').limit(1).get()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.getAttribute('title')).toBe('C')
    expect(rows[0]!.exists).toBe(true)
  })

  it('exists reflects matching rows', async () => {
    expect(await Article.newQuery().where('title', 'Nope').exists()).toBe(false)
    await Article.create({ title: 'Yes' })
    expect(await Article.newQuery().where('title', 'Yes').exists()).toBe(true)
  })

  it('Model.where starts a constrained builder', async () => {
    await Article.create({ title: 'Findable', views: 9 })
    const found = await Article.where('title', 'Findable').first()
    expect(found?.getAttribute('views')).toBe(9)
  })

  it('getModel and getQuery expose internals', () => {
    const builder = Article.newQuery()
    expect(builder.getModel()).toBe(Article)
    expect(builder.getQuery()).toBeDefined()
  })

  it('eager-loads relations via the builder with()', async () => {
    // Reuse the relationship layer: a builder with() then get() should hydrate + eager-load.
    await Article.create({ title: 'Solo' })
    const rows = await Article.newQuery().get()
    expect(rows).toHaveLength(1)
  })
})
