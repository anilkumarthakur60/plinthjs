/**
 * The `ScoutManager` — the `Laravel\Scout\EngineManager` equivalent. It resolves named search engines
 * to {@link Engine} instances (building each on first use and caching it) and tracks a default engine,
 * mirroring Laravel's `app(EngineManager::class)->engine('algolia')` surface. The built-in
 * `collection` driver (the deps-free {@link CollectionEngine}) is registered up front; an application
 * adds its own with {@link ScoutManager.extend}.
 *
 * It also exposes the two artisan-command equivalents as methods: {@link ScoutManager.import} (the
 * `scout:import` / `make:searchable` flow — push {@link Searchable} records into their index) and
 * {@link ScoutManager.flush} (`scout:flush` — empty an index).
 */

import { CollectionEngine } from './engine'

import type { Engine, IndexedDocument } from './engine'
import type { Searchable } from './searchable'

/** Builds an {@link Engine} for a named driver on demand — the `config/scout.php` driver closure. */
export type EngineFactory = () => Engine

/** Options for a {@link ScoutManager}: the default engine name and any extra engine factories. */
export interface ScoutManagerOptions {
  /** The engine name {@link ScoutManager.engine} resolves when called with no argument. Defaults to `'collection'`. */
  default?: string
  /** Named engine factories registered up front, alongside the built-in `collection` driver. */
  engines?: Record<string, EngineFactory>
}

/**
 * `ScoutManager` — resolves and caches named search engines, the `Laravel\Scout\EngineManager`
 * equivalent. Application code asks for `engine(name)`; the manager builds the backing {@link Engine}
 * from the registered factory once and reuses it thereafter.
 */
export class ScoutManager {
  private readonly defaultEngine: string
  private readonly factories = new Map<string, EngineFactory>()
  private readonly resolved = new Map<string, Engine>()

  /**
   * @param options The default engine name (`'collection'` when omitted) and any extra factories.
   */
  constructor(options: ScoutManagerOptions = {}) {
    this.defaultEngine = options.default ?? 'collection'
    this.factories.set('collection', () => new CollectionEngine())
    for (const [name, factory] of Object.entries(options.engines ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the engine {@link ScoutManager.engine} returns when called with no argument. */
  getDefaultEngine(): string {
    return this.defaultEngine
  }

  /**
   * Register (or replace) an engine factory under `name` — the `Scout::extend` equivalent. Drops any
   * previously resolved engine for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(name: string, factory: EngineFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the engine `name` (or the default engine), building it from the registered factory on
   * first use and caching it — the `EngineManager::engine` equivalent. Throws when no factory is
   * registered for the name.
   */
  engine(name?: string): Engine {
    const resolvedName = name ?? this.defaultEngine
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Scout engine [${resolvedName}] is not defined.`)
    }
    const engine = factory()
    this.resolved.set(resolvedName, engine)
    return engine
  }

  /**
   * Import `records` into their index on the engine `name` — the `scout:import` / `make:searchable`
   * flow. Each {@link Searchable} reports its own `searchableAs()` index and `getScoutKey()`, so a
   * single call can span multiple indexes; documents are grouped by index and upserted per index.
   * Returns `this`.
   */
  import(name: string | undefined, records: readonly Searchable[]): this {
    const engine = this.engine(name)
    const grouped = new Map<string, IndexedDocument[]>()
    for (const record of records) {
      const index = record.searchableAs()
      const bucket = grouped.get(index) ?? []
      bucket.push({ key: record.getScoutKey(), document: record.toSearchableArray() })
      grouped.set(index, bucket)
    }
    for (const [index, documents] of grouped) {
      engine.update(index, documents)
    }
    return this
  }

  /** Empty `index` on the engine `name` — the `scout:flush` equivalent. Returns `this`. */
  flush(name: string | undefined, index: string): this {
    this.engine(name).flush(index)
    return this
  }
}
