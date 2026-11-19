/**
 * The `SearchManager`. It resolves named search engines
 * to {@link Engine} instances (building each on first use and caching it) and tracks a default engine,
 * following the usual `app(EngineManager::class)->engine('algolia')` surface. The built-in
 * `collection` driver (the deps-free {@link CollectionEngine}) is registered up front; an application
 * adds its own with {@link SearchManager.extend}.
 *
 * It also exposes two indexing helpers as methods: {@link SearchManager.import} (push {@link Searchable} records into their index) and
 * {@link SearchManager.flush} (empty an index).
 */

import { settled } from './builder'
import { CollectionEngine } from './engine'

import type { Engine, IndexedDocument } from './engine'
import type { Searchable } from './searchable'

/** Builds an {@link Engine} for a named driver on demand */
export type EngineFactory = () => Engine

/** Options for a {@link SearchManager}: the default engine name and any extra engine factories. */
export interface SearchManagerOptions {
  /** The engine name {@link SearchManager.engine} resolves when called with no argument. Defaults to `'collection'`. */
  default?: string
  /** Named engine factories registered up front, alongside the built-in `collection` driver. */
  engines?: Record<string, EngineFactory>
}

/**
 * `SearchManager` - resolves and caches named search engines, the conventional API
 * equivalent. Application code asks for `engine(name)`; the manager builds the backing {@link Engine}
 * from the registered factory once and reuses it thereafter.
 */
export class SearchManager {
  private readonly defaultEngine: string
  private readonly factories = new Map<string, EngineFactory>()
  private readonly resolved = new Map<string, Engine>()

  /**
   * @param options The default engine name (`'collection'` when omitted) and any extra factories.
   */
  constructor(options: SearchManagerOptions = {}) {
    this.defaultEngine = options.default ?? 'collection'
    this.factories.set('collection', () => new CollectionEngine())
    for (const [name, factory] of Object.entries(options.engines ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the engine {@link SearchManager.engine} returns when called with no argument. */
  getDefaultEngine(): string {
    return this.defaultEngine
  }

  /**
   * Register (or replace) an engine factory under `name` - the `Search::extend` equivalent. Drops any
   * previously resolved engine for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(name: string, factory: EngineFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the engine `name` (or the default engine), building it from the registered factory on
   * first use and caching it - the `EngineManager::engine` equivalent. Throws when no factory is
   * registered for the name.
   */
  engine(name?: string): Engine {
    const resolvedName = name ?? this.defaultEngine
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Search engine [${resolvedName}] is not defined.`)
    }
    const engine = factory()
    this.resolved.set(resolvedName, engine)
    return engine
  }

  /**
   * Import `records` into their index on the engine `name` - the `search:import` / `make:searchable`
   * flow. Each {@link Searchable} reports its own `searchableAs()` index and `getSearchKey()`, so a
   * single call can span multiple indexes; documents are grouped by index and upserted per index.
   * Returns `this`. Throws for an asynchronous engine; use {@link SearchManager.importAsync}.
   */
  import(name: string | undefined, records: readonly Searchable[]): this {
    const engine = this.engine(name)
    for (const [index, documents] of groupByIndex(records)) {
      settled(engine.update(index, documents))
    }
    return this
  }

  /** Async form of {@link SearchManager.import}; awaits sync and remote engines alike. */
  async importAsync(name: string | undefined, records: readonly Searchable[]): Promise<this> {
    const engine = this.engine(name)
    for (const [index, documents] of groupByIndex(records)) {
      await engine.update(index, documents)
    }
    return this
  }

  /** Empty `index` on the engine `name` - the `search:flush` equivalent. Returns `this`. */
  flush(name: string | undefined, index: string): this {
    settled(this.engine(name).flush(index))
    return this
  }

  /** Async form of {@link SearchManager.flush}. */
  async flushAsync(name: string | undefined, index: string): Promise<this> {
    await this.engine(name).flush(index)
    return this
  }
}

/** Group records by their index, preserving order, as engine-ready documents. */
function groupByIndex(records: readonly Searchable[]): Map<string, IndexedDocument[]> {
  const grouped = new Map<string, IndexedDocument[]>()
  for (const record of records) {
    const index = record.searchableAs()
    const bucket = grouped.get(index) ?? []
    bucket.push({ key: record.getSearchKey(), document: record.toSearchableArray() })
    grouped.set(index, bucket)
  }
  return grouped
}
