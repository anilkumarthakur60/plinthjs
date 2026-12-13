/**
 * Pagination. A {@link LengthAwarePaginator}
 * follows the conventional design (it knows the grand total, so it can report
 * a last page), while {@link Paginator} follows the lightweight conventional design
 * (a "simple" paginator that only knows whether more pages exist). The {@link paginate} and
 * {@link simplePaginate} helpers are the `Builder::paginate()` / `Builder::simplePaginate()`
 * equivalents, executing a {@link QueryBuilder} into the matching paginator.
 */

import type { Binding, Row } from './driver'
import type { QueryBuilder } from './query-builder'

/**
 * The serialized JSON shape of a {@link LengthAwarePaginator}, matching the reference framework's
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
  path: string | null
  first_page_url: string | null
  last_page_url: string | null
  next_page_url: string | null
  prev_page_url: string | null
}

/**
 * The serialized JSON shape of a {@link Paginator}, matching the conventional `Paginator::toArray()`
 * (the simple paginator omits `total`/`last_page` since it never counts the full result set).
 */
export interface PaginatorJson<T> {
  data: T[]
  per_page: number
  current_page: number
  path: string | null
  first_page_url: string | null
  next_page_url: string | null
  prev_page_url: string | null
}

/** Values allowed in a paginator's extra query string. */
export type PaginatorQuery = Readonly<Record<string, string | number | boolean | null | undefined>>

/** URL-building options shared by {@link LengthAwarePaginator} and {@link Paginator}. */
export interface PaginatorOptions {
  /** The base path (or absolute URL) page links are built on. Without it every URL helper returns `null`. */
  path?: string
  /** The query parameter that carries the page number. Defaults to `page`. */
  pageName?: string
  /** Extra query parameters kept on every page link (for example the active filters). */
  query?: PaginatorQuery
}

/** One entry of {@link LengthAwarePaginator.links}: a page link, a gap, or the previous/next arrows. */
export interface PaginatorLink {
  url: string | null
  label: string
  page: number | null
  active: boolean
}

/** Build `path?query&page=n`, appending to an existing query string when the path has one. */
function buildPageUrl(options: PaginatorOptions, page: number): string | null {
  if (options.path === undefined) return null
  const params = new URLSearchParams()
  const pageName = options.pageName ?? 'page'
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== null && value !== undefined && key !== pageName) params.set(key, String(value))
  }
  params.set(pageName, String(page))
  return `${options.path}${options.path.includes('?') ? '&' : '?'}${params.toString()}`
}

/**
 * `LengthAwarePaginator`. Holds the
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
    private readonly options: PaginatorOptions = {},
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

  /** The last page number - `ceil(total / perPage)`, never below 1. */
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

  /** The base path the page URLs are built on, or `null` when none was given. */
  path(): string | null {
    return this.options.path ?? null
  }

  /** The URL of a page, or `null` when the paginator has no `path`. */
  url(page: number): string | null {
    return buildPageUrl(this.options, Math.max(1, page))
  }

  /** The URL of the next page, or `null` on the last page or without a `path`. */
  nextPageUrl(): string | null {
    return this.hasMorePages() ? this.url(this.page + 1) : null
  }

  /** The URL of the previous page, or `null` on the first page or without a `path`. */
  previousPageUrl(): string | null {
    return this.page > 1 ? this.url(this.page - 1) : null
  }

  /**
   * Pagination links for rendering a pager: a "previous" arrow, the pages (a window around the
   * current page, with `...` gaps, always including the first and last page), and a "next" arrow.
   */
  links(): PaginatorLink[] {
    const last = this.lastPage()
    const link = (label: string, page: number | null, active = false): PaginatorLink => ({
      url: page === null ? null : this.url(page),
      label,
      page,
      active,
    })
    const out: PaginatorLink[] = [link('Previous', this.page > 1 ? this.page - 1 : null)]
    // Built in ascending order (first, window, last) so no sort is needed.
    const shown: number[] = [1]
    for (let p = Math.max(2, this.page - 2); p <= Math.min(last - 1, this.page + 2); p++) {
      shown.push(p)
    }
    if (last > 1) shown.push(last)
    let previous = 0
    for (const p of shown) {
      if (p - previous > 1) out.push(link('...', null))
      out.push(link(String(p), p, p === this.page))
      previous = p
    }
    out.push(link('Next', this.hasMorePages() ? this.page + 1 : null))
    return out
  }

  /** Serialize to the conventional snake_case paginator shape. */
  toJSON(): LengthAwarePaginatorJson<T> {
    return {
      data: this.itemsForPage,
      total: this.totalCount,
      per_page: this.perPageCount,
      current_page: this.page,
      last_page: this.lastPage(),
      from: this.firstItem(),
      to: this.lastItem(),
      path: this.path(),
      first_page_url: this.url(1),
      last_page_url: this.url(this.lastPage()),
      next_page_url: this.nextPageUrl(),
      prev_page_url: this.previousPageUrl(),
    }
  }
}

/**
 * `Paginator` - the lightweight. It never counts the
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
    private readonly options: PaginatorOptions = {},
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

  /** The base path the page URLs are built on, or `null` when none was given. */
  path(): string | null {
    return this.options.path ?? null
  }

  /** The URL of a page, or `null` when the paginator has no `path`. */
  url(page: number): string | null {
    return buildPageUrl(this.options, Math.max(1, page))
  }

  /** The URL of the next page, or `null` when no page follows or there is no `path`. */
  nextPageUrl(): string | null {
    return this.more ? this.url(this.page + 1) : null
  }

  /** The URL of the previous page, or `null` on the first page or without a `path`. */
  previousPageUrl(): string | null {
    return this.page > 1 ? this.url(this.page - 1) : null
  }

  /** Previous and next links (a simple paginator knows no page count to list). */
  links(): PaginatorLink[] {
    return [
      {
        url: this.previousPageUrl(),
        label: 'Previous',
        page: this.page > 1 ? this.page - 1 : null,
        active: false,
      },
      {
        url: this.nextPageUrl(),
        label: 'Next',
        page: this.more ? this.page + 1 : null,
        active: false,
      },
    ]
  }

  /** Serialize to the conventional simple-paginator shape (no `total`/`last_page`). */
  toJSON(): PaginatorJson<T> {
    return {
      data: this.itemsForPage,
      per_page: this.perPageCount,
      current_page: this.page,
      path: this.path(),
      first_page_url: this.url(1),
      next_page_url: this.nextPageUrl(),
      prev_page_url: this.previousPageUrl(),
    }
  }
}

/** Thrown when a cursor string from a request cannot be decoded (tampered or truncated). */
export class InvalidCursorError extends Error {
  constructor(readonly cursor: string) {
    super(
      `The pagination cursor "${cursor.length > 40 ? `${cursor.slice(0, 40)}...` : cursor}" is malformed. ` +
        'Pass a cursor string returned by a previous page, or omit it to get the first page.',
    )
    this.name = 'InvalidCursorError'
  }
}

/**
 * `Cursor` - an opaque, position-based pagination pointer. It carries the ordering-column values of a boundary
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

  /** Encode to a URL-safe base64 string - the `Cursor::encode` equivalent. */
  encode(): string {
    const payload = { ...this.parameters, _pointsToNextItems: this.pointsToNextItems }
    return Buffer.from(JSON.stringify(payload), 'utf8')
      .toString('base64')
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')
  }

  /**
   * Decode a cursor produced by {@link Cursor.encode}.
   *
   * @throws InvalidCursorError when the string is not a cursor this class produced.
   */
  static decode(encoded: string): Cursor {
    const cursor = Cursor.fromEncoded(encoded)
    if (cursor === null) throw new InvalidCursorError(encoded)
    return cursor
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
 * The serialized JSON shape of a {@link CursorPaginator}, matching the reference framework's
 * `CursorPaginator::toArray()` - it carries opaque next/previous cursor strings rather than page
 * numbers, and (like the simple paginator) never counts the full result set.
 */
export interface CursorPaginatorJson<T> {
  data: T[]
  per_page: number
  next_cursor: string | null
  prev_cursor: string | null
}

/**
 * `CursorPaginator`. Holds the current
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

  /** Serialize to the conventional cursor-paginator shape (opaque cursor strings, no totals). */
  toJSON(): CursorPaginatorJson<T> {
    return {
      data: this.itemsForPage,
      per_page: this.perPageCount,
      next_cursor: this.nextCursorRef?.encode() ?? null,
      prev_cursor: this.prevCursorRef?.encode() ?? null,
    }
  }
}

/** The highest page number honoured; anything above reads as this page (an empty page in practice). */
export const MAX_PAGE = 1_000_000

/**
 * A page number from untrusted input (`?page=`): a positive integer, `1` for anything else (0,
 * negatives, `NaN`), at most {@link MAX_PAGE}. Keeps `OFFSET` a small non-negative integer.
 */
export function normalizePage(page: number): number {
  if (!Number.isFinite(page) || page < 1) return 1
  return Math.min(Math.floor(page), MAX_PAGE)
}

/** A page size from untrusted input: a positive integer, `fallback` for anything else. */
export function normalizePerPage(perPage: number, fallback = 15): number {
  if (!Number.isFinite(perPage) || perPage < 1) return fallback
  return Math.floor(perPage)
}

/**
 * Paginate a {@link QueryBuilder} into a {@link LengthAwarePaginator} - the conventional `paginate()`
 * helper. Runs a `count()` for the grand total and a windowed `forPage().get()` for the page's
 * rows, each against an independent {@link QueryBuilder.clone} so the source query is untouched.
 * A grouped query is counted by group. Pass `path`/`pageName`/`query` to get page URLs.
 */
export async function paginate(
  query: QueryBuilder,
  page = 1,
  perPage = 15,
  options: PaginatorOptions = {},
): Promise<LengthAwarePaginator<Row>> {
  page = normalizePage(page)
  perPage = normalizePerPage(perPage)
  const total = await query.clone().countForPagination()
  const items = await query.clone().forPage(page, perPage).get()
  return new LengthAwarePaginator(items, total, perPage, page, options)
}

/**
 * Paginate a {@link QueryBuilder} into a {@link Paginator} - the `Builder::simplePaginate()`
 * equivalent. Fetches `perPage + 1` rows so the presence of a next page can be detected without a
 * separate `count()`, then trims the result back down to `perPage` rows.
 */
export async function simplePaginate(
  query: QueryBuilder,
  page = 1,
  perPage = 15,
  options: PaginatorOptions = {},
): Promise<Paginator<Row>> {
  page = normalizePage(page)
  perPage = normalizePerPage(perPage)
  const rows = await query
    .clone()
    .forPage(page, perPage)
    .limit(perPage + 1)
    .get()
  const hasMore = rows.length > perPage
  const items = hasMore ? rows.slice(0, perPage) : rows
  return new Paginator(items, perPage, page, hasMore, options)
}
