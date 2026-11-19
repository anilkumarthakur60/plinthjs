/**
 * The `Builder` - the fluent search query. A builder is
 * created by {@link search} (the `Model::search('phrase')` entry point), accumulates constraints
 * (`where`/`whereIn`/`orderBy`/`take`/`query`), then runs against its bound {@link Engine} via a
 * terminal method (`keys`/`get`/`raw`/`paginate`). The builder is declarative - all matching/ranking
 * happens in the engine; the builder just carries the {@link SearchQuery} state.
 */

import type {
  Engine,
  EngineResults,
  OrderClause,
  OrderDirection,
  SearchQuery,
  WhereConstraint,
  WhereInConstraint,
} from './engine'
import type { SearchKey, SearchableDocument } from './searchable'

/** A raw refinement callback - receives the matched documents and returns the kept/reordered subset. */
export type QueryCallback = (documents: SearchableDocument[]) => SearchableDocument[]

/**
 * A length-aware page of search results, the {@link Builder.paginate} return shape.
 */
export interface SearchPaginatedResults {
  /** The documents on the current page. */
  data: SearchableDocument[]
  /** The grand total of matches across every page. */
  total: number
  /** The page size. */
  perPage: number
  /** The current (1-based) page number. */
  currentPage: number
  /** The last page number - `ceil(total / perPage)`, never below 1. */
  lastPage: number
}

/**
 * `Builder` - the fluent, declarative search query. Chainable refinements mutate the builder in place
 * and return `this`; terminal methods execute against the bound {@link Engine}.
 */
export class Builder {
  private readonly wheres: WhereConstraint[] = []
  private readonly whereIns: WhereInConstraint[] = []
  private readonly orders: OrderClause[] = []
  private readonly callbacks: QueryCallback[] = []
  private limit: number | undefined

  /**
   * @param engine The engine the terminal methods run against.
   * @param index  The index to search.
   * @param phrase The free-text query; empty matches every document in the index.
   */
  constructor(
    private readonly engine: Engine,
    private readonly index: string,
    private readonly phrase: string,
  ) {}

  /** Add a `where(field, value)` equality constraint (loose, stringified equality). Returns `this`. */
  where(field: string, value: unknown): this {
    this.wheres.push({ field, value })
    return this
  }

  /** Add a `whereIn(field, values)` membership constraint. Returns `this`. */
  whereIn(field: string, values: readonly unknown[]): this {
    this.whereIns.push({ field, values: [...values] })
    return this
  }

  /** Add an `orderBy(field, direction)` clause (`direction` defaults to `'asc'`). Returns `this`. */
  orderBy(field: string, direction?: OrderDirection): this {
    this.orders.push({ field, direction: direction ?? 'asc' })
    return this
  }

  /** Limit the result set to `count` hits - the `take` of Search. Returns `this`. */
  take(count: number): this {
    this.limit = count
    return this
  }

  /** Register a raw refinement callback over the matched documents - the `query(cb)` of Search. Returns `this`. */
  query(callback: QueryCallback): this {
    this.callbacks.push(callback)
    return this
  }

  /** Snapshot the accumulated state into the {@link SearchQuery} the engine executes. */
  toSearchQuery(): SearchQuery {
    return {
      query: this.phrase,
      wheres: [...this.wheres],
      whereIns: [...this.whereIns],
      orders: [...this.orders],
      limit: this.limit,
      callbacks: [...this.callbacks],
    }
  }

  /**
   * The raw {@link EngineResults} (hits with keys/scores + grand total) - the `raw()` of Search.
   * Sync fast path: throws if the engine is asynchronous; use {@link Builder.rawAsync} then.
   */
  raw(): EngineResults {
    return settled(this.engine.search(this.index, this.toSearchQuery()))
  }

  /** Like {@link Builder.raw} but awaits the engine, so it works with sync and remote engines. */
  async rawAsync(): Promise<EngineResults> {
    return this.engine.search(this.index, this.toSearchQuery())
  }

  /** The matched documents' keys, in result order - the `keys()` of Search. */
  keys(): SearchKey[] {
    return this.raw().hits.map((hit) => hit.key)
  }

  /** Async form of {@link Builder.keys}. */
  async keysAsync(): Promise<SearchKey[]> {
    const results = await this.rawAsync()
    return results.hits.map((hit) => hit.key)
  }

  /** The matched documents, in result order - the `get()` of Search. */
  get(): SearchableDocument[] {
    return this.raw().hits.map((hit) => hit.document)
  }

  /** Async form of {@link Builder.get}. */
  async getAsync(): Promise<SearchableDocument[]> {
    const results = await this.rawAsync()
    return results.hits.map((hit) => hit.document)
  }

  /**
   * Run the search and return the `perPage` page (1-based `page`, default `1`) plus length-aware meta
   * - the `paginate()` of Search. Throws for an asynchronous engine; use {@link Builder.paginateAsync}.
   */
  paginate(perPage: number, page?: number): SearchPaginatedResults {
    return this.toPage(
      settled(this.engine.paginate(this.index, this.toSearchQuery(), perPage, page ?? 1)),
      perPage,
      page ?? 1,
    )
  }

  /** Async form of {@link Builder.paginate}. */
  async paginateAsync(perPage: number, page?: number): Promise<SearchPaginatedResults> {
    const results = await this.engine.paginate(this.index, this.toSearchQuery(), perPage, page ?? 1)
    return this.toPage(results, perPage, page ?? 1)
  }

  private toPage(results: EngineResults, perPage: number, page: number): SearchPaginatedResults {
    return {
      data: results.hits.map((hit) => hit.document),
      total: results.total,
      perPage,
      currentPage: page,
      lastPage: Math.max(1, Math.ceil(results.total / perPage)),
    }
  }
}

/** Swallow the rejection of a promise we are about to abandon, so it is not reported as unhandled. */
function ignore(): void {
  // intentionally empty
}

/** Unwrap an engine result on the sync path, failing clearly when the engine is asynchronous. */
export function settled<T>(value: T | Promise<T>): T {
  if (value instanceof Promise) {
    value.catch(ignore)
    throw new Error(
      'This search engine is asynchronous. Use rawAsync(), getAsync(), keysAsync() or paginateAsync() instead of the synchronous terminals.',
    )
  }
  return value
}

/**
 * Begin a search - the `Model::search('phrase')` entry point. Returns a {@link Builder} bound to
 * `engine` and `index`; `phrase` defaults to the empty string (match-all).
 */
export function search(engine: Engine, index: string, phrase?: string): Builder {
  return new Builder(engine, index, phrase ?? '')
}
