/**
 * `@plinthjs/search` - Plinth's full-text search abstraction. A {@link Builder}
 * describes a search; an {@link Engine} executes it; a {@link SearchManager} resolves named engines.
 * Ships a deps-free in-memory {@link CollectionEngine} as the default `collection` driver.
 */

export { Builder, search } from './builder'
export type { QueryCallback, SearchPaginatedResults } from './builder'

export { CollectionEngine } from './engine'
export type {
  Engine,
  EngineHit,
  EngineResults,
  IndexedDocument,
  MatchMode,
  MaybePromise,
  OrderClause,
  OrderDirection,
  SearchQuery,
  WhereConstraint,
  WhereInConstraint,
} from './engine'

export { SearchManager } from './manager'
export type { EngineFactory, SearchManagerOptions } from './manager'

export { makeSearchable } from './searchable'
export type { MakeSearchableOptions, SearchKey, Searchable, SearchableDocument } from './searchable'

/** The package version. */
export const VERSION = '0.1.0'
