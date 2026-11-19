import { describe, expect, it } from 'vitest'

import { search } from './builder'
import { CollectionEngine } from './engine'
import { SearchManager } from './manager'
import { makeSearchable } from './searchable'

import type { Engine, IndexedDocument, SearchQuery } from './engine'
import type { Searchable, SearchableDocument } from './searchable'

interface Post {
  id: number
  title: string
  body: string
  status: string
  views: number
}

const POSTS: Post[] = [
  {
    id: 1,
    title: 'Hello World',
    body: 'A first post about widgets',
    status: 'published',
    views: 30,
  },
  { id: 2, title: 'Goodbye World', body: 'A farewell to widgets', status: 'draft', views: 10 },
  { id: 3, title: 'Hello Again', body: 'More widgets and gadgets', status: 'published', views: 20 },
  { id: 4, title: 'Unrelated', body: 'Nothing here', status: 'archived', views: 5 },
]

function seed(): CollectionEngine {
  const engine = new CollectionEngine()
  engine.update(
    'posts',
    POSTS.map((post): IndexedDocument => ({ key: post.id, document: { ...post } })),
  )
  return engine
}

function emptyQuery(overrides: Partial<SearchQuery> = {}): SearchQuery {
  return {
    query: '',
    wheres: [],
    whereIns: [],
    orders: [],
    limit: undefined,
    callbacks: [],
    ...overrides,
  }
}

/** Ascending numeric sort of a copy - `toSorted` is ES2023, so sort a fresh array. */
function ascending(values: readonly (string | number)[]): number[] {
  // eslint-disable-next-line unicorn/no-array-sort -- toSorted is ES2023; sorting a fresh copy
  return values.map(Number).sort((a, b) => a - b)
}

function builderFor(phrase?: string): ReturnType<typeof search> {
  return search(seed(), 'posts', phrase)
}

describe('makeSearchable', () => {
  it('derives the index, key, and document from a plain record', () => {
    const record: SearchableDocument = { id: 7, title: 'X' }
    const searchable = makeSearchable(record, { index: 'posts' })

    expect(searchable.searchableAs()).toBe('posts')
    expect(searchable.getSearchKey()).toBe(7)
    expect(searchable.toSearchableArray()).toStrictEqual({ id: 7, title: 'X' })
  })

  it('honors a custom key field and document projection', () => {
    const record: SearchableDocument = { uuid: 'abc', title: 'Hidden', secret: 'no' }
    const searchable = makeSearchable(record, {
      index: 'docs',
      key: 'uuid',
      toDocument: (value): SearchableDocument => ({ title: value['title'] }),
    })

    expect(searchable.getSearchKey()).toBe('abc')
    expect(searchable.toSearchableArray()).toStrictEqual({ title: 'Hidden' })
    expect(searchable.toSearchableArray()['secret']).toBeUndefined()
  })

  it('throws when the key field is missing', () => {
    expect(() => makeSearchable({ title: 'x' }, { index: 'posts' }).getSearchKey()).toThrow(
      /search key/,
    )
  })
})

describe('CollectionEngine.search - matching', () => {
  it('matches documents containing all query tokens (token + substring)', () => {
    const engine = seed()
    const results = engine.search('posts', emptyQuery({ query: 'hello world' }))

    expect(results.hits).toHaveLength(1)
    expect(results.hits[0]!.key).toBe(1)
  })

  it('matches a substring of a single field value', () => {
    const engine = seed()
    const results = engine.search('posts', emptyQuery({ query: 'gadget' }))

    expect(results.total).toBe(1)
    expect(results.hits[0]!.document['title']).toBe('Hello Again')
  })

  it('returns all documents for an empty query', () => {
    const engine = seed()
    const results = engine.search('posts', emptyQuery())

    expect(results.hits).toHaveLength(POSTS.length)
    expect(results.total).toBe(POSTS.length)
  })

  it('returns nothing when not every token matches', () => {
    const engine = seed()
    const results = engine.search('posts', emptyQuery({ query: 'hello farewell' }))

    expect(results.hits).toHaveLength(0)
    expect(results.total).toBe(0)
  })

  it('ranks documents by token-match relevance', () => {
    const engine = seed()
    const results = engine.search('posts', emptyQuery({ query: 'widgets' }))

    expect(results.hits.length).toBeGreaterThan(1)
    expect(results.hits.every((hit) => hit.score >= 1)).toBe(true)
  })

  it('returns an empty result for an unknown index', () => {
    const engine = seed()
    const results = engine.search('missing', emptyQuery({ query: 'anything' }))

    expect(results.hits).toHaveLength(0)
    expect(results.total).toBe(0)
  })
})

describe('CollectionEngine.search - constraints and ordering', () => {
  it('filters by a where equality constraint', () => {
    const engine = seed()
    const results = engine.search(
      'posts',
      emptyQuery({ wheres: [{ field: 'status', value: 'published' }] }),
    )

    expect(results.hits).toHaveLength(2)
    expect(results.hits.every((hit) => hit.document['status'] === 'published')).toBe(true)
  })

  it('treats where equality loosely across string/number', () => {
    const engine = seed()
    const results = engine.search('posts', emptyQuery({ wheres: [{ field: 'id', value: '1' }] }))

    expect(results.hits).toHaveLength(1)
    expect(results.hits[0]!.key).toBe(1)
  })

  it('filters by a whereIn membership constraint', () => {
    const engine = seed()
    const results = engine.search(
      'posts',
      emptyQuery({ whereIns: [{ field: 'status', values: ['draft', 'archived'] }] }),
    )

    expect(results.hits).toHaveLength(2)
    expect(ascending(results.hits.map((hit) => hit.key))).toStrictEqual([2, 4])
  })

  it('sorts ascending and descending with orderBy', () => {
    const engine = seed()
    const asc = engine.search(
      'posts',
      emptyQuery({ orders: [{ field: 'views', direction: 'asc' }] }),
    )
    const desc = engine.search(
      'posts',
      emptyQuery({ orders: [{ field: 'views', direction: 'desc' }] }),
    )

    expect(asc.hits.map((hit) => hit.document['views'])).toStrictEqual([5, 10, 20, 30])
    expect(desc.hits.map((hit) => hit.document['views'])).toStrictEqual([30, 20, 10, 5])
  })

  it('limits the result set with take', () => {
    const engine = seed()
    const results = engine.search('posts', emptyQuery({ limit: 2 }))

    expect(results.hits).toHaveLength(2)
    expect(results.total).toBe(POSTS.length)
  })

  it('orders deterministically by key on score ties', () => {
    const engine = seed()
    const a = engine.search('posts', emptyQuery({ query: 'widgets' }))
    const b = engine.search('posts', emptyQuery({ query: 'widgets' }))

    const keysA = a.hits.map((hit) => hit.key)
    expect(keysA).toStrictEqual(b.hits.map((hit) => hit.key))
    expect(keysA).toStrictEqual(ascending(keysA))
  })

  it('applies raw query callbacks to the matched documents', () => {
    const engine = seed()
    const results = engine.search(
      'posts',
      emptyQuery({
        callbacks: [
          (documents): SearchableDocument[] => documents.filter((d) => d['views'] === 30),
        ],
      }),
    )

    expect(results.hits).toHaveLength(1)
    expect(results.hits[0]!.document['views']).toBe(30)
  })
})

describe('CollectionEngine.paginate', () => {
  it('returns the requested page slice', () => {
    const engine = seed()
    const page1 = engine.paginate(
      'posts',
      emptyQuery({ orders: [{ field: 'id', direction: 'asc' }] }),
      2,
      1,
    )
    const page2 = engine.paginate(
      'posts',
      emptyQuery({ orders: [{ field: 'id', direction: 'asc' }] }),
      2,
      2,
    )

    expect(page1.hits.map((hit) => hit.key)).toStrictEqual([1, 2])
    expect(page2.hits.map((hit) => hit.key)).toStrictEqual([3, 4])
  })

  it('reports the grand total regardless of the page', () => {
    const engine = seed()
    const page = engine.paginate('posts', emptyQuery(), 2, 2)

    expect(page.total).toBe(POSTS.length)
    expect(page.hits).toHaveLength(2)
  })
})

describe('CollectionEngine.update / delete / flush', () => {
  it('upserts documents, replacing an existing key', () => {
    const engine = seed()
    engine.update('posts', [
      { key: 1, document: { id: 1, title: 'Replaced', body: '', status: 'x', views: 0 } },
    ])
    const results = engine.search('posts', emptyQuery({ wheres: [{ field: 'id', value: 1 }] }))

    expect(results.hits).toHaveLength(1)
    expect(results.hits[0]!.document['title']).toBe('Replaced')
  })

  it('deletes documents by key', () => {
    const engine = seed()
    engine.delete('posts', [1, 2])
    const all = engine.search('posts', emptyQuery())

    expect(all.hits).toHaveLength(2)
    expect(all.hits.map((hit) => hit.key).includes(1)).toBe(false)
  })

  it('flush empties the whole index', () => {
    const engine = seed()
    engine.flush('posts')
    const all = engine.search('posts', emptyQuery())

    expect(all.hits).toHaveLength(0)
    expect(all.total).toBe(0)
  })
})

describe('Builder', () => {
  it('where filters and is chainable', () => {
    const builder = builderFor().where('status', 'published')

    expect(builder).toBeInstanceOf(Object)
    expect(builder.get()).toHaveLength(2)
  })

  it('whereIn filters by membership', () => {
    const keys = builderFor().whereIn('status', ['draft', 'archived']).keys()

    expect(keys).toHaveLength(2)
    expect(ascending(keys)).toStrictEqual([2, 4])
  })

  it('orderBy sorts the documents', () => {
    const ascending = builderFor()
      .orderBy('views')
      .get()
      .map((doc) => doc['views'])
    const descending = builderFor()
      .orderBy('views', 'desc')
      .get()
      .map((doc) => doc['views'])

    expect(ascending).toStrictEqual([5, 10, 20, 30])
    expect(descending).toStrictEqual([30, 20, 10, 5])
  })

  it('take limits the result set', () => {
    const docs = builderFor().orderBy('id').take(2).get()

    expect(docs).toHaveLength(2)
    expect(docs.map((doc) => doc['id'])).toStrictEqual([1, 2])
  })

  it('query applies a raw refinement', () => {
    const docs = builderFor()
      .query((documents) => documents.filter((d) => (d['views'] as number) >= 20))
      .get()

    expect(docs).toHaveLength(2)
    expect(docs.every((doc) => (doc['views'] as number) >= 20)).toBe(true)
  })

  it('keys returns matched keys in result order', () => {
    const keys = builderFor('hello').orderBy('id').keys()

    expect(keys).toStrictEqual([1, 3])
    expect(keys).toHaveLength(2)
  })

  it('get returns the matched documents', () => {
    const docs = builderFor('hello world').get()

    expect(docs).toHaveLength(1)
    expect(docs[0]!['title']).toBe('Hello World')
  })

  it('raw exposes hits with keys, documents, and scores', () => {
    const raw = builderFor('widgets').raw()

    expect(raw.total).toBeGreaterThan(0)
    expect(raw.hits[0]).toMatchObject({ key: expect.anything(), score: expect.any(Number) })
  })

  it('paginate returns the page plus length-aware meta', () => {
    const page = builderFor().orderBy('id').paginate(2, 2)

    expect(page).toMatchObject({ total: 4, perPage: 2, currentPage: 2, lastPage: 2 })
    expect(page.data.map((doc) => doc['id'])).toStrictEqual([3, 4])
  })

  it('paginate defaults to the first page', () => {
    const page = builderFor().orderBy('id').paginate(3)

    expect(page.currentPage).toBe(1)
    expect(page.data.map((doc) => doc['id'])).toStrictEqual([1, 2, 3])
  })

  it('exposes the accumulated query via toSearchQuery', () => {
    const query = builderFor('hi').where('status', 'published').take(5).toSearchQuery()

    expect(query.query).toBe('hi')
    expect(query.wheres).toStrictEqual([{ field: 'status', value: 'published' }])
    expect(query.limit).toBe(5)
  })
})

describe('SearchManager', () => {
  it('resolves the default collection engine', () => {
    const manager = new SearchManager()

    expect(manager.getDefaultEngine()).toBe('collection')
    expect(manager.engine()).toBeInstanceOf(CollectionEngine)
  })

  it('caches the resolved engine instance', () => {
    const manager = new SearchManager()

    expect(manager.engine('collection')).toBe(manager.engine('collection'))
    expect(manager.engine()).toBe(manager.engine('collection'))
  })

  it('honors a custom default engine name', () => {
    const custom: Engine = new CollectionEngine()
    const manager = new SearchManager({
      default: 'memory',
      engines: { memory: (): Engine => custom },
    })

    expect(manager.getDefaultEngine()).toBe('memory')
    expect(manager.engine()).toBe(custom)
  })

  it('extend registers a new engine and rebuilds on re-resolution', () => {
    const manager = new SearchManager()
    const first = new CollectionEngine()
    const second = new CollectionEngine()
    let next = first
    const returned = manager.extend('swap', (): Engine => next)
    const resolved1 = manager.engine('swap')
    next = second
    manager.extend('swap', (): Engine => next)
    const resolved2 = manager.engine('swap')

    expect(returned).toBe(manager)
    expect(resolved1).toBe(first)
    expect(resolved2).toBe(second)
  })

  it('throws on an unknown engine', () => {
    const manager = new SearchManager()

    expect(() => manager.engine('algolia')).toThrow(/\[algolia\]/)
    expect(() => manager.engine('algolia')).toThrow(/not defined/)
  })

  it('import pushes searchable records into their index', () => {
    const manager = new SearchManager()
    const records: Searchable[] = POSTS.map((post) =>
      makeSearchable({ ...post }, { index: 'posts' }),
    )
    const returned = manager.import('collection', records)
    const found = search(manager.engine('collection'), 'posts', 'hello world').get()

    expect(returned).toBe(manager)
    expect(found).toHaveLength(1)
    expect(found[0]!['id']).toBe(1)
  })

  it('import groups records across multiple indexes', () => {
    const manager = new SearchManager()
    manager.import(undefined, [
      makeSearchable({ id: 1, name: 'apple' }, { index: 'fruits' }),
      makeSearchable({ id: 2, name: 'carrot' }, { index: 'veggies' }),
    ])

    expect(search(manager.engine(), 'fruits').keys()).toStrictEqual([1])
    expect(search(manager.engine(), 'veggies').keys()).toStrictEqual([2])
  })

  it('flush empties an index on the engine', () => {
    const manager = new SearchManager()
    manager.import('collection', [makeSearchable({ id: 1, name: 'apple' }, { index: 'fruits' })])
    const returned = manager.flush('collection', 'fruits')

    expect(returned).toBe(manager)
    expect(search(manager.engine('collection'), 'fruits').keys()).toHaveLength(0)
  })
})

describe('relevance, key re-pairing and async engines', () => {
  const docs = [
    { key: 1, document: { id: 1, title: 'Cooking pasta at home' } },
    { key: 2, document: { id: 2, title: 'Pasta' } },
    { key: 3, document: { id: 3, title: 'Pastanaga stories' } },
    { key: 4, document: { id: 4, title: 'Spaghetti and pasta salad' } },
  ]

  it('ranks exact words above prefixes above substrings', () => {
    const engine = new CollectionEngine()
    engine.update('t', docs)
    const results = search(engine, 't', 'pasta').raw()
    // exact: 1, 2, 4 (3 each, key order), then prefix match (3)
    expect(results.hits.map((h) => h.key)).toEqual([1, 2, 4, 3])
    expect(results.hits.map((h) => h.score)).toEqual([3, 3, 3, 2])
  })

  it('match any returns partial matches ranked by how much they match', () => {
    const engine = new CollectionEngine({ match: 'any' })
    engine.update('t', docs)
    const hits = search(engine, 't', 'pasta salad').raw().hits
    expect(hits[0]?.key).toBe(4)
    expect(hits.map((h) => h.key)).toEqual([4, 1, 2, 3])
    expect(search(new CollectionEngine(), 't', 'pasta salad').keys()).toEqual([])
  })

  it('query callbacks may return new objects', () => {
    const engine = new CollectionEngine()
    engine.update('t', docs)
    const keys = search(engine, 't', 'pasta')
      .query((documents) => documents.map((d) => ({ ...d })))
      .keys()
    expect(keys).toEqual([1, 2, 4, 3])
  })

  it('async engines work through the *Async terminals and sync terminals fail clearly', async () => {
    const inner = new CollectionEngine()
    const remote: Engine = {
      update: async (i, d) => {
        await Promise.resolve()
        inner.update(i, d)
      },
      delete: async (i, k) => {
        await Promise.resolve()
        inner.delete(i, k)
      },
      search: async (i, q) => {
        await Promise.resolve()
        return inner.search(i, q)
      },
      paginate: async (i, q, p, n) => {
        await Promise.resolve()
        return inner.paginate(i, q, p, n)
      },
      flush: async (i) => {
        await Promise.resolve()
        inner.flush(i)
      },
    }
    const manager = new SearchManager({ engines: { remote: () => remote } })
    const records = docs.map(({ document }) => makeSearchable(document, { index: 't', key: 'id' }))
    await manager.importAsync('remote', records)
    expect(await search(remote, 't', 'pasta').keysAsync()).toEqual([1, 2, 4, 3])
    const page = await search(remote, 't', 'pasta').paginateAsync(2, 2)
    expect(page.data.map((d) => d['id'])).toEqual([4, 3])
    expect(() => search(remote, 't', 'pasta').keys()).toThrow(/asynchronous/)
    expect(() => manager.import('remote', records)).toThrow(/asynchronous/)
    await manager.flushAsync('remote', 't')
    expect(await search(remote, 't').getAsync()).toEqual([])
  })
})
