/**
 * Pagination — the Laravel `Illuminate\Pagination` equivalent. A {@link LengthAwarePaginator}
 * mirrors `Illuminate\Pagination\LengthAwarePaginator` (it knows the grand total, so it can report
 * a last page), while {@link Paginator} mirrors the lightweight `Illuminate\Pagination\Paginator`
 * (a "simple" paginator that only knows whether more pages exist). The {@link paginate} and
 * {@link simplePaginate} helpers are the `Builder::paginate()` / `Builder::simplePaginate()`
 * equivalents, executing a {@link QueryBuilder} into the matching paginator.
 */

import type { Row } from './driver'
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
