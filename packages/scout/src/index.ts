/**
 * `@plinthjs/scout` — Plinth's full-text search abstraction, the Laravel Scout equivalent. A {@link Builder}
 * describes a search; an {@link Engine} executes it; a {@link ScoutManager} resolves named engines.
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
  OrderClause,
  OrderDirection,
  SearchQuery,
  WhereConstraint,
  WhereInConstraint,
} from './engine'

export { ScoutManager } from './manager'
export type { EngineFactory, ScoutManagerOptions } from './manager'

export { makeSearchable } from './searchable'
export type { MakeSearchableOptions, ScoutKey, Searchable, SearchableDocument } from './searchable'

/** The package version. */
export const VERSION = '0.1.0'
