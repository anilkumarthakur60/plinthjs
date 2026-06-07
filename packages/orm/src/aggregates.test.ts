import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model } from './model'

class Post extends Model {
  static override table = 'posts'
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

const byId = (users: User[]): Map<unknown, User> =>
  new Map(users.map((u) => [u.getAttribute('id'), u]))

describe('relationship aggregates (withCount/withSum/...)', () => {
  let source: ArrayDataSource

  beforeEach(() => {
    source = new ArrayDataSource({
      users: [{ id: 1 }, { id: 2 }, { id: 3 }],
      posts: [
        { id: 10, user_id: 1, published: 1, votes: 5 },
        { id: 11, user_id: 1, published: 0, votes: 3 },
        { id: 12, user_id: 1, published: 1, votes: 7 },
        { id: 13, user_id: 2, published: 1, votes: 1 },
      ],
      roles: [{ id: 1 }, { id: 2 }],
      role_user: [
        { user_id: 1, role_id: 1 },
        { user_id: 1, role_id: 2 },
      ],
    })
    for (const m of [User, Post, Role]) m.dataSource = source
  })

  it('withCount counts related rows', async () => {
    const users = byId(await User.query().withCount('posts').get())
    expect(users.get(1)?.getAttribute('posts_count')).toBe(3)
    expect(users.get(2)?.getAttribute('posts_count')).toBe(1)
    expect(users.get(3)?.getAttribute('posts_count')).toBe(0)
  })

  it('withCount honours a constraint', async () => {
    const users = byId(
      await User.query()
        .withCount({ posts: (q) => q.where('published', 1) })
        .get(),
    )
    expect(users.get(1)?.getAttribute('posts_count')).toBe(2)
    expect(users.get(2)?.getAttribute('posts_count')).toBe(1)
  })

  it('withSum/withAvg/withMin/withMax fold a column', async () => {
    const users = byId(
      await User.query()
        .withSum('posts', 'votes')
        .withAvg('posts', 'votes')
        .withMin('posts', 'votes')
        .withMax('posts', 'votes')
        .get(),
    )
    const u1 = users.get(1)
    expect(u1?.getAttribute('posts_sum_votes')).toBe(15)
    expect(u1?.getAttribute('posts_avg_votes')).toBe(5)
    expect(u1?.getAttribute('posts_min_votes')).toBe(3)
    expect(u1?.getAttribute('posts_max_votes')).toBe(7)
  })

  it('aggregates of an empty relation are 0 (count) and null (others)', async () => {
    const users = byId(await User.query().withCount('posts').withAvg('posts', 'votes').get())
    expect(users.get(3)?.getAttribute('posts_count')).toBe(0)
    expect(users.get(3)?.getAttribute('posts_avg_votes')).toBeNull()
  })

  it('counts a belongsToMany relation', async () => {
    const users = byId(await User.query().withCount('roles').get())
    expect(users.get(1)?.getAttribute('roles_count')).toBe(2)
    expect(users.get(2)?.getAttribute('roles_count')).toBe(0)
  })

  it('does not clobber a separately eager-loaded relation', async () => {
    const users = byId(await User.query().with('posts').withCount('posts').get())
    const u1 = users.get(1)
    expect(u1?.getAttribute('posts_count')).toBe(3)
    const posts = u1?.getRelation<Post[]>('posts') ?? []
    expect(posts.map((p) => p.getAttribute('id'))).toEqual([10, 11, 12])
  })
})
