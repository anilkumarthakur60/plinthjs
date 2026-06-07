import { beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model, RelationNotLoadedError } from './model'

import type { Row } from './data-source'

// --- Test models -----------------------------------------------------------

class User extends Model {
  static override table = 'users'
  static override relations = {
    posts: (m: Model) => m.hasMany(Post, 'user_id', 'id'),
    profile: (m: Model) => m.hasOne(Profile, 'user_id', 'id'),
  }
  // Loaded-relation accessors (typed sugar over the generated getters):
  get posts(): Post[] {
    return this.getRelation('posts')
  }
  get profile(): Profile | null {
    return this.getRelation('profile')
  }
}

class Post extends Model {
  static override table = 'posts'
  static override relations = {
    author: (m: Model) => m.belongsTo(User, 'user_id', 'id'),
    comments: (m: Model) => m.hasMany(Comment, 'post_id', 'id'),
  }
  get author(): User | null {
    return this.getRelation('author')
  }
  get comments(): Comment[] {
    return this.getRelation('comments')
  }
}

class Comment extends Model {
  static override table = 'comments'
}

class Profile extends Model {
  static override table = 'profiles'
}

// --- Fixtures --------------------------------------------------------------

function seed(): ArrayDataSource {
  const tables: Record<string, Row[]> = {
    users: [
      { id: 1, name: 'Ada' },
      { id: 2, name: 'Linus' },
      { id: 3, name: 'Grace' },
    ],
    posts: [
      { id: 10, user_id: 1, title: 'A1', published: true },
      { id: 11, user_id: 1, title: 'A2', published: false },
      { id: 12, user_id: 2, title: 'L1', published: true },
    ],
    comments: [
      { id: 100, post_id: 10, body: 'c1' },
      { id: 101, post_id: 10, body: 'c2' },
      { id: 102, post_id: 12, body: 'c3' },
    ],
    profiles: [{ id: 1000, user_id: 1, bio: 'hello' }],
  }
  return new ArrayDataSource(tables)
}

beforeEach(() => {
  const ds = seed()
  for (const m of [User, Post, Comment, Profile]) m.dataSource = ds
})

function ds(): ArrayDataSource {
  return User.dataSource as ArrayDataSource
}

// --- Tests -----------------------------------------------------------------

describe('explicit async relationships (ADR-0003)', () => {
  it('throws when a relation is accessed before loading', async () => {
    const user = await User.query().first()
    expect(user).not.toBeNull()
    expect(() => user!.posts).toThrow(RelationNotLoadedError)
    expect(user!.relationLoaded('posts')).toBe(false)
  })

  describe('eager loading with .with()', () => {
    it('loads hasMany and avoids N+1 (one query for users, one for posts)', async () => {
      ds().resetLog()
      const users = await User.query().with('posts').get()

      expect(users).toHaveLength(3)
      expect(users[0]!.posts.map((p) => p.getAttribute('title'))).toEqual(['A1', 'A2'])
      expect(users[1]!.posts).toHaveLength(1)
      expect(users[2]!.posts).toEqual([]) // no posts → empty array, not unloaded

      // 2 queries total regardless of user count: the N+1 proof.
      expect(ds().queryCount).toBe(2)
    })

    it('loads belongsTo with a single batched query', async () => {
      ds().resetLog()
      const posts = await Post.query().with('author').get()
      expect(posts).toHaveLength(3)
      expect(posts[0]!.author?.getAttribute('name')).toBe('Ada')
      expect(posts[2]!.author?.getAttribute('name')).toBe('Linus')
      expect(ds().queryCount).toBe(2)
    })

    it('loads hasOne as a single model or null', async () => {
      const users = await User.query().with('profile').get()
      expect(users[0]!.profile?.getAttribute('bio')).toBe('hello')
      expect(users[1]!.profile).toBeNull()
    })

    it('loads nested relations (posts.comments) with one query per level', async () => {
      ds().resetLog()
      const users = await User.query().with('posts.comments').get()

      const ada = users[0]!
      expect(ada.posts).toHaveLength(2)
      expect(ada.posts[0]!.comments.map((c) => c.getAttribute('body'))).toEqual(['c1', 'c2'])
      expect(ada.posts[1]!.comments).toEqual([])

      // users + posts + comments = 3 queries, not 1-per-post.
      expect(ds().queryCount).toBe(3)
    })
  })

  describe('lazy-eager loading with .load()', () => {
    it('loads a relation onto an existing model', async () => {
      const user = await User.query().first()
      expect(user!.relationLoaded('posts')).toBe(false)
      await user!.load('posts')
      expect(user!.relationLoaded('posts')).toBe(true)
      expect(user!.posts).toHaveLength(2)
    })

    it('can load multiple relations at once', async () => {
      const user = await User.query().first()
      await user!.load('posts', 'profile')
      expect(user!.posts).toHaveLength(2)
      expect(user!.profile?.getAttribute('bio')).toBe('hello')
    })
  })

  describe('relation queries with .related()', () => {
    it('returns a constrained, chainable query', async () => {
      const user = await User.query().first()
      const published = await user!.related('posts').where('published', true).get()
      expect(published).toHaveLength(1)
      expect(published[0]!.getAttribute('title')).toBe('A1')
    })

    it('belongsTo related() resolves the owner', async () => {
      const post = await Post.query().first()
      const author = await post!.related('author').first()
      expect(author?.getAttribute('name')).toBe('Ada')
    })

    it('throws for an undefined relation name', async () => {
      const user = await User.query().first()
      expect(() => user!.related('nope')).toThrow(/not defined/i)
    })
  })

  describe('serialization', () => {
    it('toJSON includes only loaded relations, nested', async () => {
      const user = await User.query()
        .with('posts.comments')
        .get()
        .then((u) => u[0]!)
      const json = user.toJSON()
      expect(json['name']).toBe('Ada')
      expect(Array.isArray(json['posts'])).toBe(true)
      const posts = json['posts'] as Row[]
      expect(posts[0]!['comments']).toHaveLength(2)
    })

    it('omits relations that were never loaded', async () => {
      const user = await User.query().first()
      expect(Object.keys(user!.toJSON())).toEqual(['id', 'name'])
    })
  })
})
