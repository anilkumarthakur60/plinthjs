/**
 * Pagination — the Laravel `Illuminate\Pagination` equivalent. A {@link LengthAwarePaginator}
 * mirrors `Illuminate\Pagination\LengthAwarePaginator` (it knows the grand total, so it can report
 * a last page), while {@link Paginator} mirrors the lightweight `Illuminate\Pagination\Paginator`
 * (a "simple" paginator that only knows whether more pages exist). The {@link paginate} and
 * {@link simplePaginate} helpers are the `Builder::paginate()` / `Builder::simplePaginate()`
 * equivalents, executing a {@link QueryBuilder} into the matching paginator.
 */

import type { Binding, Row } from './driver'
import type { QueryBuilder } from './query-builder'

/**
 * The serialized JSON shape of a {@link LengthAwarePaginator}, matching Laravel's
 * `LengthAwarePaginator::toArray()` (snake_case keys).
 */
export interface LengthAwarePaginatorJson<T> {
  data: T[]
  total: number
  per_page: number
  current_page: number
  last_page: number
  from: number | null
  to: number | null
}

/**
 * The serialized JSON shape of a {@link Paginator}, matching Laravel's `Paginator::toArray()`
 * (the simple paginator omits `total`/`last_page` since it never counts the full result set).
 */
export interface PaginatorJson<T> {
  data: T[]
  per_page: number
  current_page: number
}

/**
 * `LengthAwarePaginator` — the `Illuminate\Pagination\LengthAwarePaginator` equivalent. Holds the
 * items for the current page plus the grand `total`, so it can compute the last page, the 1-based
 * `from`/`to` window, and whether more pages remain.
 */
export class LengthAwarePaginator<T> {
  /**
   * @param itemsForPage The records belonging to the current page.
   * @param totalCount   The total number of records across every page.
   * @param perPageCount How many records make up a single page.
   * @param page         The current page number (1-based).
   */
  constructor(
    private readonly itemsForPage: T[],
    private readonly totalCount: number,
    private readonly perPageCount: number,
    private readonly page: number,
  ) {}

  /** The records on the current page (the `items()` accessor). */
  items(): T[] {
    return this.itemsForPage
  }

  /** The grand total across all pages. */
  total(): number {
    return this.totalCount
  }

  /** The configured page size. */
  perPage(): number {
    return this.perPageCount
  }

  /** The current (1-based) page number. */
  currentPage(): number {
    return this.page
  }

  /** The last page number — `ceil(total / perPage)`, never below 1. */
  lastPage(): number {
    return Math.max(1, Math.ceil(this.totalCount / this.perPageCount))
  }

  /** Whether there is at least one more page after the current one. */
  hasMorePages(): boolean {
    return this.page < this.lastPage()
  }

  /** The 1-based index of the first item on this page, or `null` when the page is empty. */
  firstItem(): number | null {
    if (this.itemsForPage.length === 0) return null
    return (this.page - 1) * this.perPageCount + 1
  }

  /** The 1-based index of the last item on this page, or `null` when the page is empty. */
  lastItem(): number | null {
    const first = this.firstItem()
    if (first === null) return null
    return first + this.itemsForPage.length - 1
  }

  /** Whether the current page is the first page. */
  onFirstPage(): boolean {
    return this.page <= 1
  }

  /** Serialize to Laravel's snake_case paginator shape. */
  toJSON(): LengthAwarePaginatorJson<T> {
    return {
      data: this.itemsForPage,
      total: this.totalCount,
      per_page: this.perPageCount,
      current_page: this.page,
      last_page: this.lastPage(),
      from: this.firstItem(),
      to: this.lastItem(),
    }
  }
}

/**
 * `Paginator` — the lightweight `Illuminate\Pagination\Paginator` equivalent. It never counts the
 * full result set; it only knows the current page's items and whether more pages follow (typically
 * derived by fetching one extra row).
 */
export class Paginator<T> {
  /**
   * @param itemsForPage The records belonging to the current page.
   * @param perPageCount How many records make up a single page.
   * @param page         The current page number (1-based).
   * @param more         Whether at least one more page follows the current one.
   */
  constructor(
    private readonly itemsForPage: T[],
    private readonly perPageCount: number,
    private readonly page: number,
    private readonly more: boolean,
  ) {}

  /** The records on the current page (the `items()` accessor). */
  items(): T[] {
    return this.itemsForPage
  }

  /** The configured page size. */
  perPage(): number {
    return this.perPageCount
  }

  /** The current (1-based) page number. */
  currentPage(): number {
    return this.page
  }

  /** Whether there is at least one more page after the current one. */
  hasMorePages(): boolean {
    return this.more
  }

  /** Whether the current page is the first page. */
  onFirstPage(): boolean {
    return this.page <= 1
  }

  /** Serialize to Laravel's simple-paginator shape (no `total`/`last_page`). */
  toJSON(): PaginatorJson<T> {
    return {
      data: this.itemsForPage,
      per_page: this.perPageCount,
      current_page: this.page,
    }
  }
}

/**
 * `Cursor` — an opaque, position-based pagination pointer (the
 * `Illuminate\Pagination\Cursor` equivalent). It carries the ordering-column values of a boundary
 * row plus a direction flag, and serialises to/from a URL-safe base64 string so it can travel in a
 * query parameter without exposing offsets.
 */
export class Cursor {
  /**
   * @param parameters         The ordering-column values of the boundary row, keyed by column.
   * @param pointsToNextItems  `true` when paging forward (the cursor sits after the last row of
   *                           the previous page), `false` when paging backward.
   */
  constructor(
    private readonly parameters: Readonly<Record<string, Binding>>,
    private readonly pointsToNextItems = true,
  ) {}

  /** The stored value for an ordering column, or `null` when absent. */
  parameter(name: string): Binding {
    return Object.prototype.hasOwnProperty.call(this.parameters, name)
      ? (this.parameters[name] ?? null)
      : null
  }

  /** Whether this cursor points at the items following the previous page (forward paging). */
  pointsToNext(): boolean {
    return this.pointsToNextItems
  }

  /** Encode to a URL-safe base64 string — the `Cursor::encode` equivalent. */
  encode(): string {
    const payload = { ...this.parameters, _pointsToNextItems: this.pointsToNextItems }
    return Buffer.from(JSON.stringify(payload), 'utf8')
      .toString('base64')
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')
  }

  /** Decode a cursor produced by {@link Cursor.encode}, or `null` when the string is invalid. */
  static fromEncoded(encoded: string): Cursor | null {
    try {
      const base64 = encoded.replaceAll('-', '+').replaceAll('_', '/')
      const json = Buffer.from(base64, 'base64').toString('utf8')
      const parsed: unknown = JSON.parse(json)
      if (typeof parsed !== 'object' || parsed === null) return null
      const record = parsed as Record<string, Binding>
      const pointsToNextItems = record['_pointsToNextItems'] !== false
      const parameters: Record<string, Binding> = {}
      for (const [key, value] of Object.entries(record)) {
        if (key !== '_pointsToNextItems') parameters[key] = value
      }
      return new Cursor(parameters, pointsToNextItems)
    } catch {
      return null
    }
  }
}

/**
 * The serialized JSON shape of a {@link CursorPaginator}, matching Laravel's
 * `CursorPaginator::toArray()` — it carries opaque next/previous cursor strings rather than page
 * numbers, and (like the simple paginator) never counts the full result set.
 */
export interface CursorPaginatorJson<T> {
  data: T[]
  per_page: number
  next_cursor: string | null
  prev_cursor: string | null
}

/**
 * `CursorPaginator` — the `Illuminate\Pagination\CursorPaginator` equivalent. Holds the current
 * page's items and the cursors used to fetch the next/previous page. Cursor pagination is stable
 * under inserts/deletes and avoids large `offset`s, at the cost of random page access.
 */
export class CursorPaginator<T> {
  /**
   * @param itemsForPage   The records belonging to the current page.
   * @param perPageCount   How many records make up a single page.
   * @param nextCursorRef  The cursor that fetches the next page, or `null` when none follows.
   * @param prevCursorRef  The cursor that fetches the previous page, or `null` when on page one.
   */
  constructor(
    private readonly itemsForPage: T[],
    private readonly perPageCount: number,
    private readonly nextCursorRef: Cursor | null,
    private readonly prevCursorRef: Cursor | null,
  ) {}

  /** The records on the current page (the `items()` accessor). */
  items(): T[] {
    return this.itemsForPage
  }

  /** The configured page size. */
  perPage(): number {
    return this.perPageCount
  }

  /** The cursor for the next page, or `null` when no further page exists. */
  nextCursor(): Cursor | null {
    return this.nextCursorRef
  }

  /** The cursor for the previous page, or `null` when on the first page. */
  previousCursor(): Cursor | null {
    return this.prevCursorRef
  }

  /** Whether there is at least one more page after the current one. */
  hasMorePages(): boolean {
    return this.nextCursorRef !== null
  }

  /** Serialize to Laravel's cursor-paginator shape (opaque cursor strings, no totals). */
  toJSON(): CursorPaginatorJson<T> {
    return {
      data: this.itemsForPage,
      per_page: this.perPageCount,
      next_cursor: this.nextCursorRef?.encode() ?? null,
      prev_cursor: this.prevCursorRef?.encode() ?? null,
    }
  }
}

/**
 * Paginate a {@link QueryBuilder} into a {@link LengthAwarePaginator} — the `Builder::paginate()`
 * equivalent. Runs a `count()` for the grand total and a windowed `forPage().get()` for the page's
 * rows, each against an independent {@link QueryBuilder.clone} so the source query is untouched.
 */
export async function paginate(
  query: QueryBuilder,
  page = 1,
  perPage = 15,
): Promise<LengthAwarePaginator<Row>> {
  const total = await query.clone().count()
  const items = await query.clone().forPage(page, perPage).get()
  return new LengthAwarePaginator(items, total, perPage, page)
}

/**
 * Paginate a {@link QueryBuilder} into a {@link Paginator} — the `Builder::simplePaginate()`
 * equivalent. Fetches `perPage + 1` rows so the presence of a next page can be detected without a
 * separate `count()`, then trims the result back down to `perPage` rows.
 */
export async function simplePaginate(
  query: QueryBuilder,
  page = 1,
  perPage = 15,
): Promise<Paginator<Row>> {
  const rows = await query
    .clone()
    .forPage(page, perPage)
    .limit(perPage + 1)
    .get()
  const hasMore = rows.length > perPage
  const items = hasMore ? rows.slice(0, perPage) : rows
  return new Paginator(items, perPage, page, hasMore)
}
