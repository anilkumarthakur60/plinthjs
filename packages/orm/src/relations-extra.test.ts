import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model, resolveRelation } from './model'

import type { Row } from './data-source'

class Role extends Model {
  static override table = 'roles'
}

class User extends Model {
  static override table = 'users'
  static override relations = {
    roles: (m: Model) => m.belongsToMany(Role, 'role_user', 'user_id', 'role_id'),
  }
  get roles(): Role[] {
    return this.getRelation('roles')
  }
}

class Image extends Model {
  static override table = 'images'
}

class Post extends Model {
  static override table = 'posts'
  static override relations = {
    images: (m: Model) => m.morphMany(Image, 'imageable'),
    cover: (m: Model) => m.morphOne(Image, 'imageable'),
  }
  get images(): Image[] {
    return this.getRelation('images')
  }
  get cover(): Image | null {
    return this.getRelation('cover')
  }
}

function seed(): ArrayDataSource {
  const tables: Record<string, Row[]> = {
    users: [
      { id: 1, name: 'Ada' },
      { id: 2, name: 'Linus' },
    ],
    roles: [
      { id: 1, name: 'admin' },
      { id: 2, name: 'editor' },
    ],
    role_user: [
      { user_id: 1, role_id: 1 },
      { user_id: 1, role_id: 2 },
      { user_id: 2, role_id: 2 },
    ],
    posts: [{ id: 10, title: 'P1' }],
    images: [
      { id: 100, imageable_id: 10, imageable_type: 'Post', url: 'a' },
      { id: 101, imageable_id: 10, imageable_type: 'Post', url: 'b' },
      { id: 102, imageable_id: 10, imageable_type: 'Video', url: 'x' },
    ],
  }
  return new ArrayDataSource(tables)
}

beforeEach(() => {
  const dataSource = seed()
  for (const model of [User, Role, Post, Image]) model.dataSource = dataSource
})

function ds(): ArrayDataSource {
  return User.dataSource as ArrayDataSource
}

describe('belongsToMany', () => {
  it('eager-loads many-to-many through the pivot, avoiding N+1', async () => {
    ds().resetLog()
    const users = await User.query().with('roles').get()
    expect(users[0]!.roles.map((role) => role.getAttribute('name'))).toEqual(['admin', 'editor'])
    expect(users[1]!.roles.map((role) => role.getAttribute('name'))).toEqual(['editor'])
    // users + pivot + roles = 3 queries regardless of how many users.
    expect(ds().queryCount).toBe(3)
  })

  it('lazy-loads via load()', async () => {
    const user = await User.query().first()
    await user!.load('roles')
    expect(user!.roles).toHaveLength(2)
  })

  it('getResults resolves the related models for a single parent', async () => {
    const user = await User.query().first()
    const roles = (await resolveRelation(user!, 'roles').getResults()) as Role[]
    expect(roles.map((role) => role.getAttribute('name'))).toEqual(['admin', 'editor'])
  })

  it('related() runs the pivot lookup lazily and accepts further constraints', async () => {
    const user = await User.query().first()
    const roles = await user!.related('roles').where('name', 'editor').get()
    expect(roles.map((role) => role.getAttribute('name'))).toEqual(['editor'])
    expect(await user!.related('roles').get()).toHaveLength(2)
  })
})

describe('morphMany / morphOne', () => {
  it('morphMany loads polymorphic children filtered by type, avoiding N+1', async () => {
    ds().resetLog()
    const posts = await Post.query().with('images').get()
    expect(posts[0]!.images.map((image) => image.getAttribute('url'))).toEqual(['a', 'b'])
    expect(ds().queryCount).toBe(2)
  })

  it('morphOne loads a single polymorphic child', async () => {
    const posts = await Post.query().with('cover').get()
    expect(posts[0]!.cover?.getAttribute('url')).toBe('a')
  })

  it('excludes rows whose morph type differs', async () => {
    const post = await Post.query().first()
    await post!.load('images')
    expect(post!.images).toHaveLength(2)
  })

  it('related() returns a constrained, chainable query', async () => {
    const post = await Post.query().first()
    const images = await post!.related('images').get()
    expect(images).toHaveLength(2)
  })
})
