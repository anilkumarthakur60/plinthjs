import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Cursor, CursorPaginator, InvalidCursorError } from './paginator'

import { sqliteConnection } from '.'

import type { Connection } from './connection'

describe('Cursor - opaque codec', () => {
  it('round-trips parameters and direction through base64', () => {
    const cursor = new Cursor({ id: 7, created_at: '2026-01-01' }, true)
    const restored = Cursor.fromEncoded(cursor.encode())
    expect(restored).not.toBeNull()
    expect(restored?.parameter('id')).toBe(7)
    expect(restored?.parameter('created_at')).toBe('2026-01-01')
    expect(restored?.pointsToNext()).toBe(true)
  })

  it('preserves a backward (previous) direction', () => {
    const cursor = new Cursor({ id: 3 }, false)
    expect(Cursor.fromEncoded(cursor.encode())?.pointsToNext()).toBe(false)
  })

  it('produces a URL-safe string (no +, /, or = padding)', () => {
    const encoded = new Cursor({ id: 1_000_000, label: 'a/b+c==' }, true).encode()
    expect(encoded).not.toMatch(/[+/=]/)
    expect(Cursor.fromEncoded(encoded)?.parameter('label')).toBe('a/b+c==')
  })

  it('returns null for a malformed cursor', () => {
    expect(Cursor.fromEncoded('not-valid-base64-$$$')).toBeNull()
    expect(Cursor.fromEncoded('')).toBeNull()
  })

  it('decode throws a clear error for a malformed cursor', () => {
    expect(() => Cursor.decode('not-valid-base64-$$$')).toThrow(InvalidCursorError)
    expect(() => Cursor.decode('')).toThrow(/malformed/)
    expect(Cursor.decode(new Cursor({ id: 3 }).encode()).parameter('id')).toBe(3)
  })

  it('reports null for an unknown parameter', () => {
    expect(new Cursor({ id: 1 }).parameter('missing')).toBeNull()
  })
})

describe('CursorPaginator - accessors', () => {
  it('serializes to opaque cursor strings', () => {
    const next = new Cursor({ id: 10 }, true)
    const prev = new Cursor({ id: 1 }, false)
    const p = new CursorPaginator(['a', 'b'], 2, next, prev)
    expect(p.items()).toEqual(['a', 'b'])
    expect(p.perPage()).toBe(2)
    expect(p.hasMorePages()).toBe(true)
    expect(p.toJSON()).toEqual({
      data: ['a', 'b'],
      per_page: 2,
      next_cursor: next.encode(),
      prev_cursor: prev.encode(),
    })
  })

  it('reports no more pages and null cursors when absent', () => {
    const p = new CursorPaginator<string>([], 2, null, null)
    expect(p.hasMorePages()).toBe(false)
    expect(p.nextCursor()).toBeNull()
    expect(p.previousCursor()).toBeNull()
    expect(p.toJSON().next_cursor).toBeNull()
  })
})

describe('cursorPaginate - malformed cursors', () => {
  it('throws on a malformed cursor string and treats null/undefined/empty as the first page', async () => {
    const db = sqliteConnection()
    await db.statement('create table t (id integer primary key)')
    await db.table('t').insert([{ id: 1 }, { id: 2 }])
    await expect(db.table('t').orderBy('id').cursorPaginate(1, 'garbage$$')).rejects.toThrow(
      InvalidCursorError,
    )
    for (const none of [null, undefined, '']) {
      const page = await db.table('t').orderBy('id').cursorPaginate(1, none)
      expect(page.items()).toEqual([{ id: 1 }])
    }
    await db.close()
  })
})

describe('cursorPaginate - execution against node:sqlite', () => {
  let db: Connection
  const N = 23

  beforeEach(async () => {
    db = sqliteConnection()
    await db.statement('create table posts (id integer primary key autoincrement, n integer)')
    const seed = Array.from({ length: N }, (_, i) => ({ n: i + 1 }))
    await db.table('posts').insert(seed)
  })

  afterEach(async () => {
    await db.close()
  })

  it('returns the first page and a next cursor', async () => {
    const page = await db.table('posts').orderBy('id').cursorPaginate(10)
    expect(page.items().map((r) => r['n'])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(page.hasMorePages()).toBe(true)
    expect(page.previousCursor()).toBeNull()
    expect(page.nextCursor()).not.toBeNull()
  })

  it('walks forward through every page via the next cursor', async () => {
    const seen: unknown[] = []
    let cursor: Cursor | null = null
    for (;;) {
      const page = await db.table('posts').orderBy('id').cursorPaginate(10, cursor)
      seen.push(...page.items().map((r) => r['n']))
      const next = page.nextCursor()
      if (next === null) break
      cursor = next
    }
    expect(seen).toEqual(Array.from({ length: N }, (_, i) => i + 1))
  })

  it('pages backward with the previous cursor', async () => {
    const first = await db.table('posts').orderBy('id').cursorPaginate(10)
    const second = await db.table('posts').orderBy('id').cursorPaginate(10, first.nextCursor())
    expect(second.items().map((r) => r['n'])).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])

    const prev = second.previousCursor()
    expect(prev).not.toBeNull()
    const back = await db.table('posts').orderBy('id').cursorPaginate(10, prev)
    expect(back.items().map((r) => r['n'])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(back.previousCursor()).toBeNull()
  })

  it('marks the final, partial page as having no more pages', async () => {
    const page1 = await db.table('posts').orderBy('id').cursorPaginate(10)
    const page2 = await db.table('posts').orderBy('id').cursorPaginate(10, page1.nextCursor())
    const page3 = await db.table('posts').orderBy('id').cursorPaginate(10, page2.nextCursor())
    expect(page3.items().map((r) => r['n'])).toEqual([21, 22, 23])
    expect(page3.hasMorePages()).toBe(false)
    expect(page3.nextCursor()).toBeNull()
  })

  it('honours a descending order', async () => {
    const page = await db.table('posts').orderByDesc('id').cursorPaginate(5)
    expect(page.items().map((r) => r['n'])).toEqual([23, 22, 21, 20, 19])
    const next = await db.table('posts').orderByDesc('id').cursorPaginate(5, page.nextCursor())
    expect(next.items().map((r) => r['n'])).toEqual([18, 17, 16, 15, 14])
  })

  it('supports a composite ordering (tie-break) cursor', async () => {
    await db.statement(
      'create table events (id integer primary key autoincrement, day text, seq integer)',
    )
    // Two rows share a `day`; the `id` tie-breaks within it.
    await db.table('events').insert([
      { day: '2026-01-01', seq: 1 },
      { day: '2026-01-01', seq: 2 },
      { day: '2026-01-02', seq: 3 },
      { day: '2026-01-02', seq: 4 },
      { day: '2026-01-03', seq: 5 },
    ])
    const query = (): ReturnType<Connection['table']> =>
      db.table('events').orderBy('day').orderBy('id')

    const page1 = await query().cursorPaginate(2)
    expect(page1.items().map((r) => r['seq'])).toEqual([1, 2])
    const page2 = await query().cursorPaginate(2, page1.nextCursor())
    expect(page2.items().map((r) => r['seq'])).toEqual([3, 4])
    const page3 = await query().cursorPaginate(2, page2.nextCursor())
    expect(page3.items().map((r) => r['seq'])).toEqual([5])
    expect(page3.hasMorePages()).toBe(false)
  })

  it('accepts an encoded cursor string as well as a Cursor instance', async () => {
    const first = await db.table('posts').orderBy('id').cursorPaginate(5)
    const encoded = first.nextCursor()?.encode()
    expect(encoded).toBeDefined()
    const second = await db.table('posts').orderBy('id').cursorPaginate(5, encoded)
    expect(second.items().map((r) => r['n'])).toEqual([6, 7, 8, 9, 10])
  })

  it('throws without a column-based ordering', async () => {
    await expect(db.table('posts').cursorPaginate(10)).rejects.toThrow(/orderBy/)
  })
})
