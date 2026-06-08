/**
 * The `Engine` contract and its deps-free default, the {@link CollectionEngine}. An engine is the
 * `Laravel\Scout\Engines\Engine` equivalent: it owns the indexed documents and knows how to upsert
 * ({@link Engine.update}), remove ({@link Engine.delete}), {@link Engine.search}, {@link Engine.paginate},
 * and {@link Engine.flush} them. A {@link Builder} is purely declarative — it collects constraints and
 * hands them to the engine, which does the actual matching.
 *
 * {@link CollectionEngine} keeps everything in memory (a `Map<index, Map<key, document>>`), matching
 * the way Laravel's `CollectionEngine` filters an in-memory collection rather than calling out to a
 * search service. Matching is token-based: a document matches when the concatenation of its field
 * values contains every token of the query (an empty query matches all), then `where`/`whereIn`
 * equality constraints filter, results are ranked by how many query tokens hit (relevance), and ties
 * break by key for a deterministic, stable order.
 */

import type { ScoutKey, SearchableDocument } from './searchable'

/** A `where(field, value)` equality constraint, the engine-level shape a {@link Builder} emits. */
export interface WhereConstraint {
  /** The document field to compare. */
  field: string
  /** The value the field must equal (loose, stringified equality so `1 === '1'`). */
  value: unknown
}

/** A `whereIn(field, values)` membership constraint. The field must equal one of `values`. */
export interface WhereInConstraint {
  /** The document field to compare. */
  field: string
  /** The allowed values; the field must (stringify-)equal one of them. */
  values: readonly unknown[]
}

/** A sort direction — `'asc'` (default) or `'desc'`, the `orderBy` direction. */
export type OrderDirection = 'asc' | 'desc'

/** An `orderBy(field, direction)` clause applied after matching/ranking. */
export interface OrderClause {
  /** The document field to sort by. */
  field: string
  /** The sort direction. */
  direction: OrderDirection
}

/**
 * The fully-resolved query an engine executes — the declarative state a {@link Builder} accumulates.
 * Engines read this; they never see the builder itself.
 */
export interface SearchQuery {
  /** The raw free-text query string. Empty matches every document in the index. */
  query: string
  /** `where` equality constraints, all of which must hold (AND). */
  wheres: readonly WhereConstraint[]
  /** `whereIn` membership constraints, all of which must hold (AND). */
  whereIns: readonly WhereInConstraint[]
  /** `orderBy` clauses, applied in order; an empty list keeps the relevance/key ordering. */
  orders: readonly OrderClause[]
  /** The `take` limit, or `undefined` for no limit. */
  limit: number | undefined
  /** Raw refinements (the `query(cb)` callbacks) applied to the matched documents before ordering. */
  callbacks: readonly ((documents: SearchableDocument[]) => SearchableDocument[])[]
}

/**
 * A single hit returned by {@link Engine.search}: the matched document, its key, and its relevance
 * score (token-match count). Higher `score` ranks first.
 */
export interface EngineHit {
  /** The matched document's key. */
  key: ScoutKey
  /** The matched document. */
  document: SearchableDocument
  /** Relevance — the number of query tokens that matched (0 for an empty/match-all query). */
  score: number
}

/** The result of {@link Engine.search}: the ordered hits plus the grand total before any `take`. */
export interface EngineResults {
  /** The ordered, `take`-limited hits. */
  hits: readonly EngineHit[]
  /** Total matches before `take`/pagination — what a length-aware paginator needs. */
  total: number
}

/**
 * The `Engine` contract — the document store + matcher a {@link Builder} runs against. Methods are
 * synchronous here (the in-memory engine needs no IO) but return concrete values a remote engine
 * could just as well produce.
 */
export interface Engine {
  /** Upsert `documents` into `index`, keyed by each document's scout key. The `update` of Scout. */
  update: (index: string, documents: readonly IndexedDocument[]) => void
  /** Remove the documents with `keys` from `index`. The `delete` of Scout. */
  delete: (index: string, keys: readonly ScoutKey[]) => void
  /** Match `query` against `index` and return ranked, ordered, limited {@link EngineResults}. */
  search: (index: string, query: SearchQuery) => EngineResults
  /**
   * Match `query` against `index` and return just the `perPage` slice for `page` (1-based) plus the
   * grand total — the engine half of {@link Builder.paginate}.
   */
  paginate: (index: string, query: SearchQuery, perPage: number, page: number) => EngineResults
  /** Drop every document in `index`. The `flush` of Scout. */
  flush: (index: string) => void
}

/** A document paired with its key, the unit {@link Engine.update} stores. */
export interface IndexedDocument {
  /** The document's stable key. */
  key: ScoutKey
  /** The document body to index. */
  document: SearchableDocument
}

/** Lowercase a query/field value into match tokens, splitting on any run of non-alphanumerics. */
function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0)
}

/** Flatten a document's field values into one lowercased haystack string for substring/token matching. */
function haystack(document: SearchableDocument): string {
  return Object.keys(document)
    .map((field) => stringify(document[field]))
    .join(' ')
    .toLowerCase()
}

/** Stringify a field value for comparison/concatenation; `null`/`undefined` become the empty string. */
function stringify(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map((item) => stringify(item)).join(' ')
  if (value instanceof Date) return value.toISOString()
  return JSON.stringify(value)
}

/** Loose equality for constraints: compare by stringified form so `1` and `'1'` match. */
function looseEquals(a: unknown, b: unknown): boolean {
  return stringify(a) === stringify(b)
}

/** Whether `document` satisfies every `where`/`whereIn` constraint in `query`. */
function matchesConstraints(document: SearchableDocument, query: SearchQuery): boolean {
  for (const where of query.wheres) {
    if (!looseEquals(document[where.field], where.value)) return false
  }
  for (const whereIn of query.whereIns) {
    const fieldValue = document[whereIn.field]
    if (!whereIn.values.some((candidate) => looseEquals(fieldValue, candidate))) return false
  }
  return true
}

/**
 * Score `document` against the query tokens: 0 when the query is empty (match-all), otherwise the
 * number of tokens found in the haystack — but `-1` (a sentinel "no match") if any token is missing,
 * since a document must contain *all* tokens to match at all.
 */
function score(document: SearchableDocument, tokens: readonly string[]): number {
  if (tokens.length === 0) return 0
  const hay = haystack(document)
  let hits = 0
  for (const token of tokens) {
    if (!hay.includes(token)) return -1
    hits += 1
  }
  return hits
}

/** Compare two field values for `orderBy`: numbers numerically, everything else by stringified form. */
function compareValues(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  const sa = stringify(a)
  const sb = stringify(b)
  if (sa < sb) return -1
  if (sa > sb) return 1
  return 0
}

/** Stable comparator for two hits under `query`'s `orderBy` clauses, falling back to score then key. */
function compareHits(a: EngineHit, b: EngineHit, orders: readonly OrderClause[]): number {
  for (const order of orders) {
    const result = compareValues(a.document[order.field], b.document[order.field])
    if (result !== 0) return order.direction === 'desc' ? -result : result
  }
  if (a.score !== b.score) return b.score - a.score
  return compareValues(a.key, b.key)
}

/**
 * `CollectionEngine` — the deps-free, in-memory default engine, the `Laravel\Scout\Engines\CollectionEngine`
 * equivalent. Documents live in a `Map<index, Map<key, document>>`; matching is token-based with
 * `where`/`whereIn` filtering, relevance ranking, and a deterministic stable order.
 */
export class CollectionEngine implements Engine {
  private readonly indexes = new Map<string, Map<ScoutKey, SearchableDocument>>()

  /** The index's document map, created empty on first access. */
  private indexFor(index: string): Map<ScoutKey, SearchableDocument> {
    let store = this.indexes.get(index)
    if (store === undefined) {
      store = new Map<ScoutKey, SearchableDocument>()
      this.indexes.set(index, store)
    }
    return store
  }

  /** Upsert each document into `index` under its key, replacing any existing document for that key. */
  update(index: string, documents: readonly IndexedDocument[]): void {
    const store = this.indexFor(index)
    for (const { key, document } of documents) {
      store.set(key, document)
    }
  }

  /** Remove the documents with `keys` from `index` (no-op for keys that are absent). */
  delete(index: string, keys: readonly ScoutKey[]): void {
    const store = this.indexes.get(index)
    if (store === undefined) return
    for (const key of keys) {
      store.delete(key)
    }
  }

  /** Match, rank, order, and `take`-limit the documents in `index` against `query`. */
  search(index: string, query: SearchQuery): EngineResults {
    const ordered = this.matchAndOrder(index, query)
    const limited = query.limit === undefined ? ordered : ordered.slice(0, query.limit)
    return { hits: limited, total: ordered.length }
  }

  /** Match/rank/order, then return the `perPage` slice for the 1-based `page` plus the grand total. */
  paginate(index: string, query: SearchQuery, perPage: number, page: number): EngineResults {
    const ordered = this.matchAndOrder(index, query)
    const start = (page - 1) * perPage
    return { hits: ordered.slice(start, start + perPage), total: ordered.length }
  }

  /** Drop every document in `index`. */
  flush(index: string): void {
    this.indexes.delete(index)
  }

  /** Run matching + constraints + raw callbacks + ordering, returning every matched hit (no `take`). */
  private matchAndOrder(index: string, query: SearchQuery): EngineHit[] {
    const store = this.indexes.get(index)
    if (store === undefined) return []

    const tokens = tokenize(query.query)
    const matched: EngineHit[] = []
    for (const [key, document] of store) {
      if (!matchesConstraints(document, query)) continue
      const relevance = score(document, tokens)
      if (relevance < 0) continue
      matched.push({ key, document, score: relevance })
    }

    const refined = applyCallbacks(matched, query.callbacks)
    refined.sort((a, b) => compareHits(a, b, query.orders))
    return refined
  }
}

/**
 * Apply the raw `query(cb)` refinements. Each callback rewrites the matched *documents*; the result is
 * re-paired with the original hits by reference so keys and scores survive the round-trip, and any
 * document a callback drops is filtered out.
 */
function applyCallbacks(
  hits: readonly EngineHit[],
  callbacks: readonly ((documents: SearchableDocument[]) => SearchableDocument[])[],
): EngineHit[] {
  if (callbacks.length === 0) return [...hits]
  const byDocument = new Map<SearchableDocument, EngineHit>()
  for (const hit of hits) {
    byDocument.set(hit.document, hit)
  }
  let documents = hits.map((hit) => hit.document)
  for (const callback of callbacks) {
    documents = callback(documents)
  }
  const refined: EngineHit[] = []
  for (const document of documents) {
    const hit = byDocument.get(document)
    if (hit !== undefined) refined.push(hit)
  }
  return refined
}
