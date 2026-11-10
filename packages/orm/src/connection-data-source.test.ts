import { sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ConnectionDataSource } from './connection-data-source'
import { Model } from './model'

import type { Connection } from '@plinthjs/database'

// The relationship API (ADR-0003), now running against real SQL via @plinthjs/database.

class User extends Model {
  static override table = 'users'
  static override relations = {
    posts: (m: Model) => m.hasMany(Post, 'user_id', 'id'),
  }
  get posts(): Post[] {
    return this.getRelation('posts')
  }
}

class Post extends Model {
  static override table = 'posts'
  static override relations = {
    author: (m: Model) => m.belongsTo(User, 'user_id', 'id'),
  }
  get author(): User | null {
    return this.getRelation('author')
  }
}

let connection: Connection

beforeEach(async () => {
  connection = sqliteConnection()
  await connection.statement('create table users (id integer primary key autoincrement, name text)')
  await connection.statement(
    'create table posts (id integer primary key autoincrement, user_id integer, title text, published integer)',
  )
  await connection.table('users').insert([{ name: 'Ada' }, { name: 'Linus' }])
  await connection.table('posts').insert([
    { user_id: 1, title: 'A1', published: 1 },
    { user_id: 1, title: 'A2', published: 0 },
    { user_id: 2, title: 'L1', published: 1 },
  ])

  const dataSource = new ConnectionDataSource(connection)
  User.dataSource = dataSource
  Post.dataSource = dataSource
})

afterEach(async () => {
  await connection.close()
})

describe('ORM relationships over real SQL (@plinthjs/database)', () => {
  it('eager-loads hasMany from the database', async () => {
    const users = await User.query().with('posts').get()
    expect(users).toHaveLength(2)
    expect(users[0]!.posts.map((p) => p.getAttribute('title'))).toEqual(['A1', 'A2'])
    expect(users[1]!.posts).toHaveLength(1)
  })

  it('eager-loads belongsTo from the database', async () => {
    const posts = await Post.query().with('author').get()
    expect(posts.map((p) => p.author?.getAttribute('name'))).toEqual(['Ada', 'Ada', 'Linus'])
  })

  it('lazy-loads with load()', async () => {
    const user = await User.query().first()
    await user!.load('posts')
    expect(user!.posts).toHaveLength(2)
  })

  it('runs constrained relation queries with related()', async () => {
    const user = await User.query().first()
    const published = await user!.related('posts').where('published', 1).get()
    expect(published).toHaveLength(1)
    expect(published[0]!.getAttribute('title')).toBe('A1')
  })
})
