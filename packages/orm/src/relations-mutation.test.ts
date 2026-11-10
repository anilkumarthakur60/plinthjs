import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ArrayDataSource } from './data-source'
import { Model } from './model'
import { BelongsTo, BelongsToMany, HasMany } from './relations'

import type { Connection } from '@plinthjs/database'

// --- belongsToMany: attach / detach / sync / toggle (in-memory pivot) -------

class Role extends Model {
  static override table = 'roles'
}

class User extends Model {
  static override table = 'users'
  static override relations = {
    roles: (m: Model) => m.belongsToMany(Role, 'role_user', 'user_id', 'role_id'),
  }
}

describe('belongsToMany mutation', () => {
  let source: ArrayDataSource
  let user: User

  beforeEach(() => {
    source = new ArrayDataSource({
      roles: [
        { id: 1, name: 'admin' },
        { id: 2, name: 'editor' },
        { id: 3, name: 'viewer' },
      ],
      role_user: [],
    })
    User.dataSource = source
    Role.dataSource = source
    user = User.hydrate({ id: 1 })
  })

  const roles = (): BelongsToMany => user.relation('roles') as BelongsToMany
  const pivot = (): Promise<Record<string, unknown>[]> =>
    source.select({ table: 'role_user', constraints: [] })
  const roleIds = async (): Promise<unknown[]> => {
    const rows = await pivot()
    return rows.map((r) => r['role_id'])
  }

  it('attaches a single id', async () => {
    await roles().attach(1)
    expect(await pivot()).toEqual([{ user_id: 1, role_id: 1 }])
  })

  it('attaches a related model instance', async () => {
    const role = Role.hydrate({ id: 2, name: 'editor' })
    await roles().attach(role)
    expect(await pivot()).toEqual([{ user_id: 1, role_id: 2 }])
  })

  it('attaches an array with shared pivot attributes in one batched insert', async () => {
    source.resetLog()
    await roles().attach([2, 3], { assigned_by: 'system' })
    expect(await pivot()).toEqual([
      { user_id: 1, role_id: 2, assigned_by: 'system' },
      { user_id: 1, role_id: 3, assigned_by: 'system' },
    ])
    expect(source.writes).toHaveLength(1)
    const write = source.writes[0]
    expect(write?.kind).toBe('insert')
    if (write?.kind === 'insert') expect(write.rows).toHaveLength(2)
  })

  it('detaches a specific id', async () => {
    await roles().attach([1, 2, 3])
    const removed = await roles().detach(2)
    expect(removed).toBe(1)
    expect(await roleIds()).toEqual([1, 3])
  })

  it('detaches everything when given no ids', async () => {
    await roles().attach([1, 2, 3])
    const removed = await roles().detach()
    expect(removed).toBe(3)
    expect(await pivot()).toEqual([])
  })

  it('syncs to exactly the given ids', async () => {
    await roles().attach([1, 2])
    const result = await roles().sync([2, 3])
    expect(result.attached).toEqual([3])
    expect(result.detached).toEqual([1])
    expect(await roleIds()).toEqual([2, 3])
  })

  it('sync without detaching only adds', async () => {
    await roles().attach([1])
    const result = await roles().sync([2], false)
    expect(result.attached).toEqual([2])
    expect(result.detached).toEqual([])
    expect(await roleIds()).toEqual([1, 2])
  })

  it('syncs per-id pivot data from a Map', async () => {
    await roles().sync(new Map([[2, { assigned_by: 'boss' }]]))
    expect(await pivot()).toEqual([{ user_id: 1, role_id: 2, assigned_by: 'boss' }])
  })

  it('toggles ids on and off', async () => {
    await roles().attach([1, 2])
    const result = await roles().toggle([2, 3])
    expect(result.attached).toEqual([3])
    expect(result.detached).toEqual([2])
    expect(await roleIds()).toEqual([1, 3])
  })
})

// --- belongsTo: associate / dissociate (in-memory) -------------------------

class Author extends Model {
  static override table = 'authors'
}

class Book extends Model {
  static override table = 'books'
  static override fillable = ['title', 'author_id']
  static override relations = {
    author: (m: Model) => m.belongsTo(Author, 'author_id', 'id'),
  }
}

describe('belongsTo associate / dissociate', () => {
  it('associate sets the foreign key and the loaded relation', () => {
    const book = new Book({ title: 'Dune' })
    const author = Author.hydrate({ id: 9, name: 'Herbert' })
    const relation = book.relation('author') as BelongsTo

    const returned = relation.associate(author)

    expect(returned).toBe(book)
    expect(book.getAttribute('author_id')).toBe(9)
    expect(book.getRelation('author')).toBe(author)
  })

  it('dissociate nulls the foreign key and the relation', () => {
    const book = new Book({ title: 'Dune', author_id: 9 })
    const relation = book.relation('author') as BelongsTo

    relation.dissociate()

    expect(book.getAttribute('author_id')).toBeNull()
    expect(book.getRelation('author')).toBeNull()
  })
})

// --- hasMany: save / saveMany / create / createMany (real SQLite) ----------

class Post extends Model {
  static override table = 'posts'
  static override connection: Connection | undefined
  static override fillable = ['title']
  static override relations = {
    comments: (m: Model) => m.hasMany(Comment, 'post_id', 'id'),
  }
}

class Comment extends Model {
  static override table = 'comments'
  static override connection: Connection | undefined
  static override fillable = ['body', 'post_id']
}

describe('hasMany save / create', () => {
  let connection: Connection

  beforeEach(async () => {
    connection = sqliteConnection()
    const schema = new Schema(connection)
    await schema.create('posts', (t) => {
      t.id()
      t.string('title')
      t.timestamps()
    })
    await schema.create('comments', (t) => {
      t.id()
      t.string('body')
      t.integer('post_id').nullable()
      t.timestamps()
    })
    for (const m of [Post, Comment]) m.connection = connection
  })

  afterEach(async () => {
    await connection.close()
  })

  it('save() sets the foreign key and persists the child', async () => {
    const post = await Post.create({ title: 'Hello' })
    const comment = new Comment({ body: 'Nice' })

    await (post.relation('comments') as HasMany).save(comment)

    expect(comment.exists).toBe(true)
    expect(comment.getAttribute('post_id')).toBe(post.getKey())
    const rows = await connection.table('comments').get()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.['post_id']).toBe(post.getKey())
  })

  it('create() fills, sets the foreign key, and persists', async () => {
    const post = await Post.create({ title: 'Hello' })

    const comment = await (post.relation('comments') as HasMany).create({ body: 'From create' })

    expect(comment.exists).toBe(true)
    expect(comment.getAttribute('body')).toBe('From create')
    expect(comment.getAttribute('post_id')).toBe(post.getKey())
  })

  it('saveMany / createMany persist several children', async () => {
    const post = await Post.create({ title: 'Hello' })
    const relation = (): HasMany => post.relation('comments') as HasMany

    await relation().saveMany([new Comment({ body: 'a' }), new Comment({ body: 'b' })])
    await relation().createMany([{ body: 'c' }, { body: 'd' }])

    const rows = await connection.table('comments').get()
    expect(rows).toHaveLength(4)
    expect(rows.every((r) => r['post_id'] === post.getKey())).toBe(true)
  })
})
