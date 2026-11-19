/* eslint-disable unicorn/no-await-expression-member -- tests read one property off a awaited result */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LengthAwarePaginator, Paginator, paginate, simplePaginate } from './paginator'

import { raw, sqliteConnection } from '.'

import type { Connection } from './connection'

describe('LengthAwarePaginator - pure accessors', () => {
  it('exposes the constructor values', () => {
    const p = new LengthAwarePaginator(['a', 'b'], 25, 10, 2)
    expect(p.items()).toEqual(['a', 'b'])
    expect(p.total()).toBe(25)
    expect(p.perPage()).toBe(10)
    expect(p.currentPage()).toBe(2)
  })

  it('computes lastPage as ceil(total / perPage), min 1', () => {
    expect(new LengthAwarePaginator([], 0, 10, 1).lastPage()).toBe(1)
    expect(new LengthAwarePaginator([], 25, 10, 1).lastPage()).toBe(3)
    expect(new LengthAwarePaginator([], 30, 10, 1).lastPage()).toBe(3)
    expect(new LengthAwarePaginator([], 31, 10, 1).lastPage()).toBe(4)
  })

  it('reports hasMorePages / onFirstPage', () => {
    const first = new LengthAwarePaginator(['a'], 25, 10, 1)
    expect(first.onFirstPage()).toBe(true)
    expect(first.hasMorePages()).toBe(true)

    const middle = new LengthAwarePaginator(['a'], 25, 10, 2)
    expect(middle.onFirstPage()).toBe(false)
    expect(middle.hasMorePages()).toBe(true)

    const last = new LengthAwarePaginator(['a'], 25, 10, 3)
    expect(last.onFirstPage()).toBe(false)
    expect(last.hasMorePages()).toBe(false)
  })

  it('computes 1-based firstItem / lastItem', () => {
    const page2 = new LengthAwarePaginator(['k', 'l', 'm'], 25, 10, 2)
    expect(page2.firstItem()).toBe(11)
    expect(page2.lastItem()).toBe(13)
  })

  it('returns null window for an empty page', () => {
    const empty = new LengthAwarePaginator<string>([], 0, 10, 1)
    expect(empty.firstItem()).toBeNull()
    expect(empty.lastItem()).toBeNull()
    expect(empty.toJSON()).toEqual({
      data: [],
      total: 0,
      per_page: 10,
      current_page: 1,
      last_page: 1,
      from: null,
      to: null,
      path: null,
      first_page_url: null,
      last_page_url: null,
      next_page_url: null,
      prev_page_url: null,
    })
  })

  it('serializes to the shape', () => {
    const p = new LengthAwarePaginator(['a', 'b'], 25, 10, 1)
    expect(p.toJSON()).toEqual({
      data: ['a', 'b'],
      total: 25,
      per_page: 10,
      current_page: 1,
      last_page: 3,
      from: 1,
      to: 2,
      path: null,
      first_page_url: null,
      last_page_url: null,
      next_page_url: null,
      prev_page_url: null,
    })
  })
})

describe('Paginator - simple, no total', () => {
  it('exposes accessors and hasMorePages', () => {
    const p = new Paginator(['a', 'b'], 2, 1, true)
    expect(p.items()).toEqual(['a', 'b'])
    expect(p.perPage()).toBe(2)
    expect(p.currentPage()).toBe(1)
    expect(p.hasMorePages()).toBe(true)
    expect(p.onFirstPage()).toBe(true)
  })

  it('serializes without total / last_page', () => {
    const p = new Paginator(['a', 'b'], 2, 3, false)
    expect(p.toJSON()).toEqual({
      data: ['a', 'b'],
      per_page: 2,
      current_page: 3,
      path: null,
      first_page_url: null,
      next_page_url: null,
      prev_page_url: null,
    })
    expect(p.hasMorePages()).toBe(false)
  })
})

describe('paginate / simplePaginate - against node:sqlite', () => {
  let db: Connection
  const N = 23

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement(
      'create table posts (id integer primary key autoincrement, title text, n integer)',
    )
    const seed = Array.from({ length: N }, (_, i) => ({ title: `post ${i + 1}`, n: i + 1 }))
    await db.table('posts').insert(seed)
  })

  afterEach(async () => {
    await db.close()
  })

  it('paginates the first page', async () => {
    const p = await paginate(db.table('posts').orderBy('n'), 1, 10)
    expect(p.total()).toBe(N)
    expect(p.perPage()).toBe(10)
    expect(p.currentPage()).toBe(1)
    expect(p.lastPage()).toBe(3)
    expect(p.firstItem()).toBe(1)
    expect(p.lastItem()).toBe(10)
    expect(p.items()).toHaveLength(10)
    expect(p.items().map((r) => r['n'])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(p.onFirstPage()).toBe(true)
    expect(p.hasMorePages()).toBe(true)
  })

  it('paginates a middle page', async () => {
    const p = await paginate(db.table('posts').orderBy('n'), 2, 10)
    expect(p.currentPage()).toBe(2)
    expect(p.firstItem()).toBe(11)
    expect(p.lastItem()).toBe(20)
    expect(p.items().map((r) => r['n'])).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
    expect(p.onFirstPage()).toBe(false)
    expect(p.hasMorePages()).toBe(true)
  })

  it('paginates the partial last page', async () => {
    const p = await paginate(db.table('posts').orderBy('n'), 3, 10)
    expect(p.currentPage()).toBe(3)
    expect(p.lastPage()).toBe(3)
    expect(p.items()).toHaveLength(3)
    expect(p.firstItem()).toBe(21)
    expect(p.lastItem()).toBe(23)
    expect(p.items().map((r) => r['n'])).toEqual([21, 22, 23])
    expect(p.hasMorePages()).toBe(false)
  })

  it('respects an active where filter in both the count and the page', async () => {
    const p = await paginate(db.table('posts').where('n', '<=', 5).orderBy('n'), 1, 2)
    expect(p.total()).toBe(5)
    expect(p.lastPage()).toBe(3)
    expect(p.items().map((r) => r['n'])).toEqual([1, 2])
  })

  it('does not mutate the source query', async () => {
    const source = db.table('posts').orderBy('n')
    await paginate(source, 2, 10)
    // The source should still be unpaged: a full fetch returns all rows.
    expect(await source.get()).toHaveLength(N)
  })

  it('toJSON reflects real data', async () => {
    const p = await paginate(db.table('posts').orderBy('n'), 1, 10)
    const json = p.toJSON()
    expect(json.total).toBe(N)
    expect(json.per_page).toBe(10)
    expect(json.current_page).toBe(1)
    expect(json.last_page).toBe(3)
    expect(json.from).toBe(1)
    expect(json.to).toBe(10)
    expect(json.data).toHaveLength(10)
  })

  it('defaults to page 1 / perPage 15', async () => {
    const p = await paginate(db.table('posts').orderBy('n'))
    expect(p.currentPage()).toBe(1)
    expect(p.perPage()).toBe(15)
    expect(p.items()).toHaveLength(15)
    expect(p.lastPage()).toBe(2)
  })

  it('simplePaginate detects more pages without counting', async () => {
    const p1 = await simplePaginate(db.table('posts').orderBy('n'), 1, 10)
    expect(p1.items()).toHaveLength(10)
    expect(p1.items().map((r) => r['n'])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(p1.hasMorePages()).toBe(true)
    expect(p1.toJSON()).toEqual({
      data: p1.items(),
      per_page: 10,
      current_page: 1,
      path: null,
      first_page_url: null,
      next_page_url: null,
      prev_page_url: null,
    })

    const p3 = await simplePaginate(db.table('posts').orderBy('n'), 3, 10)
    expect(p3.items()).toHaveLength(3)
    expect(p3.items().map((r) => r['n'])).toEqual([21, 22, 23])
    expect(p3.hasMorePages()).toBe(false)
  })

  it('simplePaginate reports no more pages when the page exactly fills', async () => {
    // perPage that exactly divides the remaining rows on the final page.
    const last = await simplePaginate(db.table('posts').orderBy('n'), 23, 1)
    expect(last.items().map((r) => r['n'])).toEqual([23])
    expect(last.hasMorePages()).toBe(false)

    const first = await simplePaginate(db.table('posts').orderBy('n'), 1, 1)
    expect(first.items().map((r) => r['n'])).toEqual([1])
    expect(first.hasMorePages()).toBe(true)
  })

  it('counts groups, not the first group size, when the query is grouped', async () => {
    // n % 3 gives three groups of different sizes among 23 rows.
    await db.table('posts').insert([{ title: 'x', n: 100 }])
    const grouped = db.table('posts').select('title').groupBy('title').orderBy('title')
    const p = await paginate(grouped, 1, 10)
    // 23 + 1 distinct titles, each its own group of size 1: first group count would be 1.
    expect(p.total()).toBe(24)
    const byBucket = db
      .table('posts')
      .select(raw('n / 10 as bucket'))
      .groupBy(raw('n / 10'))
      .orderBy('bucket')
    const buckets = await paginate(byBucket, 1, 2)
    expect(buckets.total()).toBe((await byBucket.get()).length)
    expect(buckets.items()).toHaveLength(2)
  })

  it('builds page URLs from path, pageName and query', async () => {
    const p = await paginate(db.table('posts').orderBy('n'), 2, 10, {
      path: '/posts',
      pageName: 'p',
      query: { sort: 'new', q: undefined, p: 99 },
    })
    expect(p.url(3)).toBe('/posts?sort=new&p=3')
    expect(p.nextPageUrl()).toBe('/posts?sort=new&p=3')
    expect(p.previousPageUrl()).toBe('/posts?sort=new&p=1')
    const json = p.toJSON()
    expect(json.path).toBe('/posts')
    expect(json.first_page_url).toBe('/posts?sort=new&p=1')
    expect(json.last_page_url).toBe('/posts?sort=new&p=3')
    expect(json.next_page_url).toBe('/posts?sort=new&p=3')
    expect(json.prev_page_url).toBe('/posts?sort=new&p=1')
  })

  it('returns null URLs without a path and at the edges, and appends to an existing query', async () => {
    const plain = await paginate(db.table('posts').orderBy('n'), 1, 10)
    expect(plain.url(2)).toBeNull()
    expect(plain.nextPageUrl()).toBeNull()
    const first = await paginate(db.table('posts').orderBy('n'), 1, 10, { path: '/a?x=1' })
    expect(first.previousPageUrl()).toBeNull()
    expect(first.nextPageUrl()).toBe('/a?x=1&page=2')
    const last = await paginate(db.table('posts').orderBy('n'), 3, 10, { path: '/a' })
    expect(last.nextPageUrl()).toBeNull()
  })

  it('lists pager links with gaps and marks the active page', () => {
    const p = new LengthAwarePaginator([1], 200, 10, 10, { path: '/x' })
    const labels = p.links().map((l) => l.label)
    expect(labels).toEqual([
      'Previous',
      '1',
      '...',
      '8',
      '9',
      '10',
      '11',
      '12',
      '...',
      '20',
      'Next',
    ])
    expect(p.links().find((l) => l.active)?.page).toBe(10)
    expect(p.links()[0]?.url).toBe('/x?page=9')
  })

  it('simplePaginate carries the path options and links', async () => {
    const p = await simplePaginate(db.table('posts').orderBy('n'), 2, 10, { path: '/s' })
    expect(p.nextPageUrl()).toBe('/s?page=3')
    expect(p.previousPageUrl()).toBe('/s?page=1')
    expect(p.toJSON().path).toBe('/s')
    expect(p.links().map((l) => l.url)).toEqual(['/s?page=1', '/s?page=3'])
  })
})
