import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { defineFactory } from './factory'
import { Model } from './model'

import type { Factory } from './factory'
import type { Relation } from './relations'
import type { Connection, Row } from '@plinthjs/database'

// --- Test models -----------------------------------------------------------

class User extends Model {
  static override table = 'users'
  static override connection: Connection | undefined
  static override fillable = ['name', 'team', 'active']
  static override timestamps = false
  static override relations: Record<string, (model: Model) => Relation> = {
    posts: (user) => user.hasMany(Post, 'user_id', 'id'),
  }
}

class Post extends Model {
  static override table = 'posts'
  static override connection: Connection | undefined
  static override fillable = ['title', 'user_id']
  static override timestamps = false
  static override relations: Record<string, (model: Model) => Relation> = {
    author: (post) => post.belongsTo(User, 'user_id', 'id'),
  }
}

const userFactory = (): Factory<User> =>
  defineFactory(User, (index) => ({ name: `User ${index}`, team: 'red', active: true }))

const postFactory = (): Factory<Post> =>
  defineFactory(Post, (index) => ({ title: `Post ${index}` }))

let connection: Connection

beforeEach(async () => {
  connection = sqliteConnection()
  const schema = new Schema(connection)
  await schema.create('users', (table) => {
    table.id()
    table.string('name')
    table.string('team').nullable()
    table.boolean('active').nullable()
  })
  await schema.create('posts', (table) => {
    table.id()
    table.string('title')
    table.integer('user_id').nullable()
  })
  User.connection = connection
  Post.connection = connection
})

afterEach(async () => {
  await connection.close()
})

// --- state (layering + plain-partial support + immutability) ---------------

describe('Factory.state', () => {
  it('accepts a plain partial attribute set and layers it over the definition', () => {
    const factory = userFactory().state({ team: 'blue' })
    const attributes = factory.rawOne()
    expect(attributes['team']).toBe('blue')
    expect(attributes['name']).toBe('User 0')
  })

  it('layers multiple states in order, later winning', () => {
    const attributes = userFactory()
      .state({ team: 'blue' })
      .state((attrs) => ({ team: `${String(attrs['team'])}-shifted` }))
      .rawOne()
    expect(attributes['team']).toBe('blue-shifted')
  })

  it('is immutable - the base factory keeps its original definition', () => {
    const base = userFactory()
    const stated = base.state({ team: 'green' })
    expect(base.rawOne()['team']).toBe('red')
    expect(stated.rawOne()['team']).toBe('green')
  })
})

// --- count → array ---------------------------------------------------------

describe('Factory.count', () => {
  it('make returns an array of the requested length', () => {
    const users = userFactory().count(3).make()
    expect(Array.isArray(users)).toBe(true)
    expect(users).toHaveLength(3)
  })

  it('applies the per-index definition across the array', () => {
    const users = userFactory().count(2).make()
    expect(users.map((u) => u.getRawAttribute('name'))).toEqual(['User 0', 'User 1'])
  })
})

// --- makeMany / createMany -------------------------------------------------

describe('Factory.makeMany / createMany', () => {
  it('makeMany builds n unsaved models without mutating the base count', () => {
    const base = userFactory()
    const users = base.makeMany(4)
    expect(users).toHaveLength(4)
    expect(users.every((u) => !u.exists)).toBe(true)
    expect(base.make()).toHaveLength(1)
  })

  it('createMany persists n models', async () => {
    const users = await userFactory().createMany(3)
    expect(users).toHaveLength(3)
    expect(users.every((u) => u.exists)).toBe(true)
    expect(await User.all()).toHaveLength(3)
  })
})

// --- sequence cycling by index ---------------------------------------------

describe('Factory.sequence', () => {
  it('cycles plain attribute sets across the produced instances by index', () => {
    const rows = userFactory().count(4).sequence({ team: 'a' }, { team: 'b' }).raw()
    expect(rows.map((row) => row['team'])).toEqual(['a', 'b', 'a', 'b'])
  })

  it('supports (index) => Row sequence entries', () => {
    const rows = userFactory()
      .count(3)
      .sequence((index) => ({ team: `t${index}` }))
      .raw()
    expect(rows.map((row) => row['team'])).toEqual(['t0', 't1', 't2'])
  })
})

// --- afterMaking / afterCreating hooks -------------------------------------

describe('Factory.afterMaking / afterCreating', () => {
  it('afterMaking fires once per made instance', async () => {
    const seen: string[] = []
    const factory = userFactory()
      .count(3)
      .afterMaking((user) => {
        seen.push(String(user.getRawAttribute('name')))
      })
    await factory.create()
    expect(seen).toEqual(['User 0', 'User 1', 'User 2'])
  })

  it('afterCreating fires per created instance after the model is persisted', async () => {
    const existed: boolean[] = []
    await userFactory()
      .count(2)
      .afterCreating((user) => {
        existed.push(user.exists)
      })
      .create()
    expect(existed).toEqual([true, true])
  })

  it('awaits async afterCreating hooks in order on the create path', async () => {
    const order: number[] = []
    await userFactory()
      .count(2)
      .afterCreating(async (user) => {
        await Promise.resolve()
        order.push(Number(user.getKey()))
      })
      .create()
    expect(order).toHaveLength(2)
    expect(order[0]).toBeLessThan(order[1] ?? 0)
  })

  it('is immutable - hooks on a derived factory do not fire on the base', async () => {
    let baseFired = 0
    const base = userFactory()
    const withHook = base.afterMaking(() => {
      baseFired += 1
    })
    base.make()
    expect(baseFired).toBe(0)
    withHook.make()
    expect(baseFired).toBe(1)
  })
})

// --- raw returns attributes without a model --------------------------------

describe('Factory.raw / rawOne', () => {
  it('rawOne returns a plain attribute Row, not a Model', () => {
    const attributes = userFactory().rawOne()
    expect(attributes).not.toBeInstanceOf(User)
    expect(attributes).toEqual({ name: 'User 0', team: 'red', active: true })
  })

  it('raw returns count() rows merged with overrides, no instantiation', () => {
    const rows = userFactory().count(2).raw({ team: 'override' })
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => !(row instanceof User))).toBe(true)
    expect(rows.map((row: Row) => row['team'])).toEqual(['override', 'override'])
  })
})

// --- make / create overrides -----------------------------------------------

describe('Factory overrides', () => {
  it('makeOne merges a final override that wins over the definition and states', () => {
    const user = userFactory().state({ name: 'state' }).makeOne({ name: 'override' })
    expect(user.getRawAttribute('name')).toBe('override')
  })

  it('createOne persists with the override applied', async () => {
    const user = await userFactory().createOne({ name: 'Saved' })
    expect(user.exists).toBe(true)
    const found = await User.find(user.getKey())
    expect(found?.getRawAttribute('name')).toBe('Saved')
  })
})

// --- relationship seam: for / has ------------------------------------------

describe('Factory.for', () => {
  it('associates a created child with a parent model via the inferred belongsTo', async () => {
    const user = await userFactory().createOne({ name: 'Author' })
    const post = await postFactory().for(user).createOne({ title: 'Hello' })
    expect(post.getRawAttribute('user_id')).toBe(user.getKey())
    const fresh = await Post.find(post.getKey())
    expect(fresh?.getRawAttribute('user_id')).toBe(user.getKey())
  })

  it('accepts an explicit relation name and a parent factory, sharing one parent', async () => {
    const posts = await postFactory().count(2).for(userFactory(), 'author').create()
    const userIds = posts.map((post) => post.getRawAttribute('user_id'))
    expect(userIds[0]).toBe(userIds[1])
    expect(await User.all()).toHaveLength(1)
  })
})

describe('Factory.has', () => {
  it('creates children against a created parent via the inferred hasMany', async () => {
    const user = await userFactory().has(postFactory().count(3)).createOne({ name: 'Prolific' })
    const posts = await Post.all()
    expect(posts).toHaveLength(3)
    expect(posts.every((post) => post.getRawAttribute('user_id') === user.getKey())).toBe(true)
  })

  it('accepts an explicit relation name', async () => {
    await userFactory().has(postFactory().count(2), 'posts').createOne()
    const posts = await Post.all()
    expect(posts).toHaveLength(2)
    const user = await User.first()
    expect(posts.every((post) => post.getRawAttribute('user_id') === user?.getKey())).toBe(true)
  })
})
