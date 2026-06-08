/**
 * The `Builder` — the fluent search query, the `Laravel\Scout\Builder` equivalent. A builder is
 * created by {@link search} (the `Model::search('phrase')` entry point), accumulates constraints
 * (`where`/`whereIn`/`orderBy`/`take`/`query`), then runs against its bound {@link Engine} via a
 * terminal method (`keys`/`get`/`raw`/`paginate`). The builder is declarative — all matching/ranking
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
import type { ScoutKey, SearchableDocument } from './searchable'

/** A raw refinement callback — receives the matched documents and returns the kept/reordered subset. */
export type QueryCallback = (documents: SearchableDocument[]) => SearchableDocument[]

/**
 * A length-aware page of search results, the {@link Builder.paginate} return shape (the camelCase
 * projection of Laravel's `LengthAwarePaginator`).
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
  /** The last page number — `ceil(total / perPage)`, never below 1. */
  lastPage: number
}

/**
 * `Builder` — the fluent, declarative scout query. Chainable refinements mutate the builder in place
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

  /** Limit the result set to `count` hits — the `take` of Scout. Returns `this`. */
  take(count: number): this {
    this.limit = count
    return this
  }

  /** Register a raw refinement callback over the matched documents — the `query(cb)` of Scout. Returns `this`. */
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

  /** The raw {@link EngineResults} (hits with keys/scores + grand total) — the `raw()` of Scout. */
  raw(): EngineResults {
    return this.engine.search(this.index, this.toSearchQuery())
  }

  /** The matched documents' keys, in result order — the `keys()` of Scout. */
  keys(): ScoutKey[] {
    return this.raw().hits.map((hit) => hit.key)
  }

  /** The matched documents, in result order — the `get()` of Scout. */
  get(): SearchableDocument[] {
    return this.raw().hits.map((hit) => hit.document)
  }

  /**
   * Run the search and return the `perPage` page (1-based `page`, default `1`) plus length-aware meta
   * — the `paginate()` of Scout.
   */
  paginate(perPage: number, page?: number): SearchPaginatedResults {
    const results = this.engine.paginate(this.index, this.toSearchQuery(), perPage, page ?? 1)
    return {
      data: results.hits.map((hit) => hit.document),
      total: results.total,
      perPage,
      currentPage: page ?? 1,
      lastPage: Math.max(1, Math.ceil(results.total / perPage)),
    }
  }
}

/**
 * Begin a search — the `Model::search('phrase')` entry point. Returns a {@link Builder} bound to
 * `engine` and `index`; `phrase` defaults to the empty string (match-all).
 */
export function search(engine: Engine, index: string, phrase?: string): Builder {
  return new Builder(engine, index, phrase ?? '')
}
