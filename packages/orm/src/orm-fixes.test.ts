/* eslint-disable unicorn/no-await-expression-member -- tests read one property off a awaited result */
import { Schema, sqliteConnection } from '@plinthjs/database'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { defineFactory } from './factory'
import { Model, ModelNotFoundError } from './model'
import { JsonResource } from './resource'

import { ArrayDataSource, ConnectionDataSource } from '.'

import type { BelongsToMany, MorphMany, MorphOne } from './relations'
import type { PaginatedResourceCollection } from './resource'
import type { Connection } from '@plinthjs/database'

class Tag extends Model {
  static override table = 'tags'
  static override timestamps = false
  static override fillable = ['name']
}

class Comment extends Model {
  static override table = 'comments'
  static override timestamps = false
  static override fillable = ['body']
  static override hidden = ['secret']
}

class Post extends Model {
  static override table = 'posts'
  static override fillable = ['title', 'author', 'slug']
  static override softDeletes = true
  static override relations = {
    tags: (m: Model) => m.belongsToMany(Tag, 'post_tag', 'post_id', 'tag_id'),
    comments: (m: Model) => m.morphMany(Comment, 'commentable'),
    pinned: (m: Model) => m.morphOne(Comment, 'commentable'),
    labels: (m: Model) => m.morphToMany(Tag, 'labelable', 'tag_id', 'labelables'),
    commentAuthors: (m: Model) =>
      m.hasManyThrough(Tag, Comment, 'commentable_id', 'id', 'id', 'tag_ref'),
  }
}

class Author extends Model {
  static override table = 'authors'
  static override timestamps = false
  static override fillable = ['name']
  static override hidden = ['api_token']
  static override relations = {
    posts: (m: Model) => m.hasMany(Post, 'author_id'),
    comments: (m: Model) => m.hasMany(Comment, 'commentable_id'),
  }
}

let db: Connection

beforeEach(async () => {
  db = sqliteConnection()
  const schema = new Schema(db)
  await schema.create('authors', (t) => {
    t.id()
    t.string('name')
    t.string('api_token').nullable()
  })
  await schema.create('posts', (t) => {
    t.id()
    t.integer('author_id').nullable()
    t.string('title')
    t.string('slug').nullable()
    t.timestamps()
    t.softDeletes()
  })
  await schema.create('tags', (t) => {
    t.id()
    t.string('name')
  })
  await schema.create('post_tag', (t) => {
    t.integer('post_id')
    t.integer('tag_id')
    t.string('note').nullable()
  })
  await schema.create('labelables', (t) => {
    t.integer('labelable_id')
    t.string('labelable_type')
    t.integer('tag_id')
  })
  await schema.create('comments', (t) => {
    t.id()
    t.integer('commentable_id').nullable()
    t.string('commentable_type').nullable()
    t.integer('tag_ref').nullable()
    t.string('body').nullable()
    t.string('secret').nullable()
  })
  Model.connection = db
})

afterEach(async () => {
  Post.flushEventListeners()
  Model.flushEventListeners()
  await db.close()
})

describe('item 13: a missing data source', () => {
  it('derives the data source from Model.connection alone', async () => {
    // beforeEach only set `Model.connection`; no dataSource anywhere.
    await db.table('tags').insert({ name: 'a' })
    expect((await Tag.query().get()).map((t) => t.getAttribute('name'))).toEqual(['a'])
  })

  it('throws a clear error naming Model.dataSource when nothing is configured', () => {
    class Orphan extends Model {
      static override table = 'orphans'
    }
    Model.connection = undefined
    expect(() => Orphan.query()).toThrow(/Model\.connection|Model\.dataSource/)
    expect(() => Orphan.query()).toThrow(/ConnectionDataSource/)
  })

  it('an explicit dataSource wins over the connection', async () => {
    await db.table('tags').insert({ name: 'from-db' })
    class Fake extends Model {
      static override table = 'tags'
    }
    Fake.dataSource = new ArrayDataSource({ tags: [{ id: 9, name: 'from-array' }] })
    expect((await Fake.query().get()).map((t) => t.getAttribute('name'))).toEqual(['from-array'])
  })
})

describe('item 7: firstOrFail, toArray, makeHidden/makeVisible, mutators', () => {
  it('firstOrFail throws ModelNotFoundError on both builders and returns the model otherwise', async () => {
    await expect(Tag.newQuery().firstOrFail()).rejects.toBeInstanceOf(ModelNotFoundError)
    await expect(Tag.query().where('name', 'x').firstOrFail()).rejects.toBeInstanceOf(
      ModelNotFoundError,
    )
    await expect(Tag.firstOrFail()).rejects.toBeInstanceOf(ModelNotFoundError)
    await Tag.create({ name: 'x' })
    expect((await Tag.newQuery().firstOrFail()).getAttribute('name')).toBe('x')
    expect((await Tag.query().where('name', 'x').firstOrFail()).getAttribute('name')).toBe('x')
  })

  it('toArray equals toObject', () => {
    const tag = Tag.hydrate({ id: 1, name: 'n' })
    expect(tag.toArray()).toEqual(tag.toObject())
    expect(tag.toArray()).toEqual({ id: 1, name: 'n' })
  })

  it('makeHidden and makeVisible work per instance only', () => {
    const author = Author.hydrate({ id: 1, name: 'A', api_token: 't' })
    expect(author.toJSON()).toEqual({ id: 1, name: 'A' })
    author.makeVisible('api_token')
    expect(author.toJSON()).toEqual({ id: 1, name: 'A', api_token: 't' })
    author.makeHidden(['name', 'api_token'])
    expect(author.toJSON()).toEqual({ id: 1 })
    expect(Author.hydrate({ id: 2, name: 'B', api_token: 'x' }).toJSON()).toEqual({
      id: 2,
      name: 'B',
    })
  })

  it('applies set<Name>Attribute mutators on setAttribute, fill and create', async () => {
    class Person extends Model {
      static override table = 'authors'
      static override timestamps = false
      static override fillable = ['name']
      setNameAttribute(value: unknown): string {
        return String(value).trim().toUpperCase()
      }
    }
    expect(new Person().setAttribute('name', ' ann ').getRawAttribute('name')).toBe('ANN')
    expect(new Person({ name: ' bob ' }).getRawAttribute('name')).toBe('BOB')
    const created = await Person.create({ name: ' cy ' })
    expect((await Person.find(created.getKey()))!.getRawAttribute('name')).toBe('CY')
  })

  it('a mutator returning undefined stores nothing and may write other attributes', () => {
    class Slugged extends Model {
      static override table = 'posts'
      setTitleAttribute(value: unknown): undefined {
        this.$attributes['title'] = String(value)
        this.$attributes['slug'] = String(value).toLowerCase().replaceAll(' ', '-')
        return
      }
    }
    const post = new Slugged().setAttribute('title', 'Hello World')
    expect(post.getRawAttribute('slug')).toBe('hello-world')
  })
})

describe('item 8: serialization', () => {
  it('applies an accessor to a stored column even when the model declares no casts', () => {
    class Shouty extends Model {
      static override table = 'tags'
      getNameAttribute(): string {
        return String(this.getRawAttribute('name')).toUpperCase()
      }
    }
    expect(Shouty.hydrate({ id: 1, name: 'abc' }).toJSON()).toEqual({ id: 1, name: 'ABC' })
  })

  it('serializes loaded relations with the related model hidden/visible, and honours makeHidden on the parent', async () => {
    const author = await Author.create({ name: 'A' })
    await db
      .table('authors')
      .where('id', author.getKey() as number)
      .update({ api_token: 'tok' })
    await db
      .table('posts')
      .insert({ author_id: author.getKey() as number, title: 'P', created_at: 'x' })
    await db
      .table('comments')
      .insert({ commentable_id: author.getKey() as number, body: 'b', secret: 's' })
    const loaded = (await Author.query().with('posts', 'comments').first())!
    const json = loaded.toJSON()
    expect(json['api_token']).toBeUndefined()
    expect(json['comments']).toEqual([expect.objectContaining({ body: 'b' })])
    expect((json['comments'] as Record<string, unknown>[])[0]).not.toHaveProperty('secret')
    expect(json['posts']).toHaveLength(1)

    loaded.makeHidden('posts')
    expect(loaded.toJSON()).not.toHaveProperty('posts')
    expect(loaded.toJSON()).toHaveProperty('comments')
  })
})

describe('item 9: relations', () => {
  it('sync updates pivot columns of rows that already exist and reports them as updated', async () => {
    const post = await Post.create({ title: 'P' })
    await db.table('tags').insert([{ name: 'a' }, { name: 'b' }, { name: 'c' }])
    const tags = post.relation('tags') as BelongsToMany
    await tags.sync(
      new Map([
        [1, { note: 'x' }],
        [2, { note: 'y' }],
      ]),
    )
    const result = await tags.sync(
      new Map([
        [1, { note: 'x' }],
        [2, { note: 'CHANGED' }],
        [3, { note: 'z' }],
      ]),
    )
    expect(result).toEqual({ attached: [3], detached: [], updated: [2] })
    const rows = await db.table('post_tag').orderBy('tag_id').get()
    expect(rows.map((r) => r['note'])).toEqual(['x', 'CHANGED', 'z'])
  })

  it('sync updates pivot columns on a data source without update() by replacing the row', async () => {
    const source = new ArrayDataSource({
      post_tag: [{ post_id: 1, tag_id: 1, note: 'old' }],
    })
    class P extends Model {
      static override table = 'posts'
      static override relations = {
        tags: (m: Model) => m.belongsToMany(Tag, 'post_tag', 'post_id', 'tag_id'),
      }
    }
    P.dataSource = {
      select: (q) => source.select(q),
      insert: (t, r) => source.insert(t, r),
      delete: (q) => source.delete(q),
    }
    const result = await (P.hydrate({ id: 1 }).relation('tags') as BelongsToMany).sync(
      new Map([[1, { note: 'new' }]]),
    )
    expect(result.updated).toEqual([1])
    expect(await source.select({ table: 'post_tag', constraints: [] })).toEqual([
      { post_id: 1, tag_id: 1, note: 'new' },
    ])
  })

  it('morphMany/morphOne create, createMany, save and saveMany set the id and type columns', async () => {
    const post = await Post.create({ title: 'P' })
    const many = post.relation('comments') as MorphMany
    const one = post.relation('pinned') as MorphOne
    const a = await many.create({ body: 'a' })
    expect(a.getAttribute('commentable_type')).toBe('Post')
    expect(a.getAttribute('commentable_id')).toBe(post.getKey())
    await many.createMany([{ body: 'b' }, { body: 'c' }])
    const loose = new Comment({ body: 'd' })
    await many.save(loose)
    await many.saveMany([new Comment({ body: 'e' })])
    await one.create({ body: 'pinned' })
    expect(await db.table('comments').where('commentable_type', 'Post').count()).toBe(6)
    expect((await post.related('comments').get()).length).toBe(6)
  })

  it('related() works for belongsToMany, morphToMany and through relations', async () => {
    const post = await Post.create({ title: 'P' })
    await db.table('tags').insert([{ name: 'a' }, { name: 'b' }])
    await db.table('post_tag').insert([
      { post_id: post.getKey() as number, tag_id: 1 },
      { post_id: post.getKey() as number, tag_id: 2 },
    ])
    await db.table('labelables').insert({
      labelable_id: post.getKey() as number,
      labelable_type: 'Post',
      tag_id: 2,
    })
    expect((await post.related('tags').where('name', 'b').get()).map((t) => t.getKey())).toEqual([
      2,
    ])
    expect((await post.related('labels').get()).map((t) => t.getKey())).toEqual([2])
    await db.table('comments').insert({ commentable_id: post.getKey() as number, tag_ref: 1 })
    expect((await post.related('commentAuthors').get()).map((t) => t.getKey())).toEqual([1])
  })
})

describe('item 10: soft deletes on every read path', () => {
  beforeEach(async () => {
    await db.table('authors').insert({ name: 'A' })
    await db.table('posts').insert({ author_id: 1, title: 'live', deleted_at: null })
    await db
      .table('posts')
      .insert({ author_id: 1, title: 'gone', deleted_at: '2020-01-01T00:00:00.000Z' })
  })

  it('Model.query() hides trashed rows; withTrashed/onlyTrashed work', async () => {
    expect((await Post.query().get()).map((p) => p.getAttribute('title'))).toEqual(['live'])
    expect(await Post.query().first()).not.toBeNull()
    expect((await Post.query().withTrashed().get()).length).toBe(2)
    expect((await Post.query().onlyTrashed().get()).map((p) => p.getAttribute('title'))).toEqual([
      'gone',
    ])
  })

  it('eager-loaded and related() relationship paths hide trashed rows', async () => {
    const author = (await Author.query().with('posts').first())!
    expect(author.getRelation<Post[]>('posts').map((p) => p.getAttribute('title'))).toEqual([
      'live',
    ])
    const trashedToo = (await Author.query()
      .with({ posts: (q) => q.withTrashed() })
      .first())!
    expect(trashedToo.getRelation<Post[]>('posts')).toHaveLength(2)
    expect(await author.related('posts').get()).toHaveLength(1)
    expect((await author.related('posts').onlyTrashed().get()).length).toBe(1)
  })

  it('a bulk builder delete() soft deletes; forceDelete() really deletes', async () => {
    const affected = await Post.newQuery().where('title', 'live').delete()
    expect(affected).toBe(1)
    const row = await db.table('posts').where('title', 'live').first()
    expect(row?.['deleted_at']).not.toBeNull()
    expect(await db.table('posts').count()).toBe(2)
    expect(await Post.newQuery().onlyTrashed().count()).toBe(2)

    expect(await Post.newQuery().withTrashed().where('title', 'gone').forceDelete()).toBe(1)
    expect(await db.table('posts').count()).toBe(1)
  })
})

describe('item 11: events', () => {
  it('listeners registered on a parent class run for subclasses, parents first', async () => {
    class Base extends Model {
      static override table = 'tags'
      static override timestamps = false
      static override fillable = ['name']
    }
    class Child extends Base {}
    const order: string[] = []
    Base.on('creating', () => void order.push('base'))
    Child.on('creating', () => void order.push('child'))
    await Child.create({ name: 'x' })
    expect(order).toEqual(['base', 'child'])
    await Base.create({ name: 'y' })
    expect(order).toEqual(['base', 'child', 'base'])
    Base.flushEventListeners()
    Child.flushEventListeners()
  })

  it('updating/updated fire only when something is dirty; saving/saved still fire', async () => {
    const seen: string[] = []
    for (const e of ['saving', 'updating', 'updated', 'saved'] as const) {
      Tag.on(e, () => void seen.push(e))
    }
    const tag = await Tag.create({ name: 'x' })
    seen.length = 0
    await tag.save()
    expect(seen).toEqual(['saving', 'saved'])
    seen.length = 0
    await tag.update({ name: 'y' })
    expect(seen).toEqual(['saving', 'updating', 'updated', 'saved'])
    Tag.flushEventListeners()
  })

  it('forceDelete fires deleting/deleted and can be cancelled', async () => {
    const seen: string[] = []
    for (const e of ['forceDeleting', 'deleting', 'deleted', 'forceDeleted'] as const) {
      Post.on(e, () => void seen.push(e))
    }
    const post = await Post.create({ title: 'p' })
    expect(await post.forceDelete()).toBe(true)
    expect(seen).toEqual(['forceDeleting', 'deleting', 'deleted', 'forceDeleted'])

    Post.flushEventListeners()
    Post.on('deleting', () => false)
    const kept = await Post.create({ title: 'k' })
    expect(await kept.forceDelete()).toBe(false)
    expect(await db.table('posts').where('title', 'k').count()).toBe(1)
  })

  it('touch fires updating/updated with the timestamp dirty, and updating can cancel', async () => {
    let tick = 0
    const originalNow = Post.now
    Post.now = () => new Date(1_700_000_000_000 + tick++ * 1000)
    const post = await Post.create({ title: 'p' })
    let dirtyDuring: string[] = []
    Post.on('updating', (m) => void (dirtyDuring = Object.keys(m.getDirty())))
    let updated = 0
    Post.on('updated', () => void (updated += 1))
    expect(await post.touch()).toBe(true)
    expect(dirtyDuring).toEqual(['updated_at'])
    expect(updated).toBe(1)

    Post.flushEventListeners()
    Post.on('updating', () => false)
    const before = post.getRawAttribute('updated_at')
    expect(await post.touch()).toBe(false)
    expect(post.getRawAttribute('updated_at')).toBe(before)
    Post.now = originalNow
  })
})

describe('item 12: factories keep a running sequence', () => {
  it('two createOne() calls build different indexes and resetSequence restarts', async () => {
    const factory = defineFactory(Tag, (i) => ({ name: `Tag ${i + 1}` }))
    const a = await factory.createOne()
    const b = await factory.createOne()
    expect([a.getAttribute('name'), b.getAttribute('name')]).toEqual(['Tag 1', 'Tag 2'])
    expect(
      factory
        .count(2)
        .make()
        .map((t) => t.getAttribute('name')),
    ).toEqual(['Tag 3', 'Tag 4'])
    expect(factory.rawOne()['name']).toBe('Tag 5')
    factory.resetSequence()
    expect(factory.makeOne().getAttribute('name')).toBe('Tag 1')
    // An explicit index is a one-off and does not move the counter.
    expect(factory.makeOne({}, 40).getAttribute('name')).toBe('Tag 41')
    expect(factory.makeOne().getAttribute('name')).toBe('Tag 2')
  })

  it('has() children wait for async afterMaking hooks before being saved', async () => {
    const children = defineFactory(Comment, () => ({ body: 'raw' })).afterMaking(async (c) => {
      await Promise.resolve()
      c.setAttribute('body', 'hooked')
    })
    const parent = defineFactory(Author, () => ({ name: 'A' })).has(children, 'comments')
    const author = await parent.createOne()
    const rows = await db
      .table('comments')
      .where('commentable_id', author.getKey() as number)
      .get()
    expect(rows.map((r) => r['body'])).toEqual(['hooked'])
  })
})

describe('item 14: model pagination and resource links', () => {
  beforeEach(async () => {
    await db.table('tags').insert(Array.from({ length: 7 }, (_, i) => ({ name: `t${i + 1}` })))
  })

  it('Model.paginate returns a paginator of models with the total', async () => {
    const page = await Tag.paginate(2, 3, { path: '/tags' })
    expect(page.total()).toBe(7)
    expect(page.lastPage()).toBe(3)
    expect(page.items().every((t) => t instanceof Tag)).toBe(true)
    expect(page.items().map((t) => t.getAttribute('name'))).toEqual(['t4', 't5', 't6'])
    expect(page.nextPageUrl()).toBe('/tags?page=3')
  })

  it('paginate applies the soft-delete scope to the total and the rows', async () => {
    await db.table('posts').insert({ title: 'a', deleted_at: null })
    await db.table('posts').insert({ title: 'b', deleted_at: '2020-01-01' })
    const page = await Post.newQuery().paginate(1, 10)
    expect(page.total()).toBe(1)
    expect(page.items()).toHaveLength(1)
  })

  it('simplePaginate detects the next page and trims the extra row', async () => {
    const page = await Tag.simplePaginate(2, 3)
    expect(page.items().map((t) => t.getAttribute('name'))).toEqual(['t4', 't5', 't6'])
    expect(page.hasMorePages()).toBe(true)
    expect((await Tag.simplePaginate(3, 3)).hasMorePages()).toBe(false)
  })

  it('a paginated resource fills links from the paginator URLs when a path is given', async () => {
    class TagResource extends JsonResource<Tag> {
      toArray(): Record<string, unknown> {
        return { name: this.resource.getAttribute('name') }
      }
    }
    const withPath = (
      TagResource.collection(
        await Tag.paginate(2, 3, { path: '/tags' }),
      ) as PaginatedResourceCollection
    ).toJSON()
    expect(withPath.links).toEqual({
      first_page_url: '/tags?page=1',
      last_page_url: '/tags?page=3',
      next_page_url: '/tags?page=3',
      prev_page_url: '/tags?page=1',
    })
    expect(withPath.meta['path']).toBe('/tags')

    const without = (
      TagResource.collection(await Tag.paginate(1, 3)) as PaginatedResourceCollection
    ).toJSON()
    expect(without.links).toEqual({})
  })
})

// eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator
void ConnectionDataSource
