import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model } from './model'

class Comment extends Model {
  static override table = 'comments'
}

class Post extends Model {
  static override table = 'posts'
  static override relations = {
    comments: (m: Model) => m.hasMany(Comment, 'post_id', 'id'),
  }
}

class Role extends Model {
  static override table = 'roles'
}

class User extends Model {
  static override table = 'users'
  static override relations = {
    posts: (m: Model) => m.hasMany(Post, 'user_id', 'id'),
    roles: (m: Model) => m.belongsToMany(Role, 'role_user', 'user_id', 'role_id'),
  }
}

const ids = (models: unknown): unknown[] => (models as Model[]).map((m) => m.getAttribute('id'))

describe('constrained eager loading', () => {
  let source: ArrayDataSource

  beforeEach(() => {
    source = new ArrayDataSource({
      users: [{ id: 1 }],
      posts: [
        { id: 10, user_id: 1, published: 1 },
        { id: 11, user_id: 1, published: 0 },
        { id: 12, user_id: 1, published: 1 },
      ],
      comments: [
        { id: 100, post_id: 10, approved: 1 },
        { id: 101, post_id: 10, approved: 0 },
        { id: 102, post_id: 12, approved: 1 },
      ],
      roles: [
        { id: 1, active: 1 },
        { id: 2, active: 0 },
        { id: 3, active: 1 },
      ],
      role_user: [
        { user_id: 1, role_id: 1 },
        { user_id: 1, role_id: 2 },
        { user_id: 1, role_id: 3 },
      ],
    })
    for (const m of [User, Post, Comment, Role]) m.dataSource = source
  })

  it('applies a constraint to a hasMany eager query', async () => {
    const users = await User.query()
      .with({ posts: (q) => q.where('published', 1) })
      .get()
    expect(ids(users[0]?.getRelation('posts'))).toEqual([10, 12])
  })

  it('constrains via lazy load too', async () => {
    const user = User.hydrate({ id: 1 })
    await user.load({ posts: (q) => q.where('published', 1) })
    expect(ids(user.getRelation('posts'))).toEqual([10, 12])
  })

  it('constrains a belongsToMany eager query', async () => {
    const users = await User.query()
      .with({ roles: (q) => q.where('active', 1) })
      .get()
    expect(ids(users[0]?.getRelation('roles'))).toEqual([1, 3])
  })

  it('applies a constraint at a nested depth', async () => {
    const users = await User.query()
      .with({ 'posts.comments': (q) => q.where('approved', 1) })
      .get()
    const posts = users[0]?.getRelation<Post[]>('posts') ?? []
    expect(ids(posts)).toEqual([10, 11, 12])
    const post10 = posts.find((p) => p.getAttribute('id') === 10)
    expect(ids(post10?.getRelation('comments'))).toEqual([100])
  })

  it('still supports plain string specs', async () => {
    const users = await User.query().with('posts').get()
    expect(ids(users[0]?.getRelation('posts'))).toEqual([10, 11, 12])
  })
})
