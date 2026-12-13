/**
 * `ModelBuilder` - the persistence/read builder. It wraps a `@plinthjs/database` {@link DbQueryBuilder} so the full fluent surface
 * (`where`/`orderBy`/`limit`/…) is available, while its terminal reads (`get`/`first`) **hydrate
 * model instances** - applying the model's global scopes (soft-delete excluded by default), any
 * registered local scopes, and eager `with()` loads.
 *
 * It is deliberately separate from the relationship-layer `QueryBuilder` (over the read-only
 * `DataSource` seam): `Model.query()` keeps returning that builder unchanged, and `Model.newQuery()`
 * returns this one.
 */
import {
  LengthAwarePaginator,
  normalizePage,
  normalizePerPage,
  Paginator,
} from '@plinthjs/database'

import { ModelNotFoundError } from './errors'
import { eagerLoad } from './query-builder'

import type { Model, ModelStatic } from './model'
import type { EagerLoadSpec } from './query-builder'
import type {
  Binding,
  QueryBuilder as DbQueryBuilder,
  PaginatorOptions,
  Row,
} from '@plinthjs/database'

/** A global scope: mutates every {@link ModelBuilder} for the model. */
export type GlobalScope = (builder: ModelBuilder<Model>) => void

/** A local scope: invoked by name via {@link ModelBuilder.scope}. */
export type LocalScope = (builder: ModelBuilder<Model>, ...args: unknown[]) => void

export class ModelBuilder<M extends Model> {
  private readonly eager: EagerLoadSpec[] = []
  /** Soft-delete trash filtering: `default` excludes, `with` includes, `only` restricts. */
  private trashMode: 'default' | 'with' | 'only' = 'default'

  constructor(
    private readonly model: ModelStatic<M>,
    private readonly query: DbQueryBuilder,
  ) {}

  /** The underlying `@plinthjs/database` query builder. */
  getQuery(): DbQueryBuilder {
    return this.query
  }

  /** The model class this builder hydrates. */
  getModel(): ModelStatic<M> {
    return this.model
  }

  // --- Fluent where surface (delegates to the DB builder) ------------------

  /** `where('col', value)` or `where('col', op, value)`. */
  where(column: string, operatorOrValue?: Binding, value?: Binding): this {
    if (value === undefined) {
      this.query.where(column, operatorOrValue)
    } else {
      this.query.where(column, operatorOrValue, value)
    }
    return this
  }

  orWhere(column: string, operatorOrValue?: Binding, value?: Binding): this {
    if (value === undefined) {
      this.query.orWhere(column, operatorOrValue)
    } else {
      this.query.orWhere(column, operatorOrValue, value)
    }
    return this
  }

  whereIn(column: string, values: Binding[]): this {
    this.query.whereIn(column, values)
    return this
  }

  whereNotIn(column: string, values: Binding[]): this {
    this.query.whereNotIn(column, values)
    return this
  }

  whereNull(column: string): this {
    this.query.whereNull(column)
    return this
  }

  whereNotNull(column: string): this {
    this.query.whereNotNull(column)
    return this
  }

  whereBetween(column: string, range: [Binding, Binding]): this {
    this.query.whereBetween(column, range)
    return this
  }

  whereRaw(sql: string, bindings: Binding[] = []): this {
    this.query.whereRaw(sql, bindings)
    return this
  }

  orderBy(column: string, direction: 'asc' | 'desc' = 'asc'): this {
    this.query.orderBy(column, direction)
    return this
  }

  orderByDesc(column: string): this {
    this.query.orderByDesc(column)
    return this
  }

  latest(column?: string): this {
    this.query.latest(column ?? this.model.createdAtColumn)
    return this
  }

  oldest(column?: string): this {
    this.query.oldest(column ?? this.model.createdAtColumn)
    return this
  }

  limit(value: number): this {
    this.query.limit(value)
    return this
  }

  offset(value: number): this {
    this.query.offset(value)
    return this
  }

  take(value: number): this {
    return this.limit(value)
  }

  skip(value: number): this {
    return this.offset(value)
  }

  forPage(page: number, perPage = 15): this {
    this.query.forPage(page, perPage)
    return this
  }

  // --- Eager loading -------------------------------------------------------

  /** Register relations to eager-load on hydrated models, with nested/constrained specs (`with`). */
  with(...specs: EagerLoadSpec[]): this {
    this.eager.push(...specs)
    return this
  }

  // --- Scopes --------------------------------------------------------------

  /** Invoke a named local scope from `static scopes`. */
  scope(name: string, ...args: unknown[]): this {
    const scope = this.model.scopes[name]
    if (!scope) {
      throw new Error(`Scope [${name}] is not defined on [${this.model.name}].`)
    }
    scope(this, ...args)
    return this
  }

  // --- Soft-delete scoping -------------------------------------------------

  /** Include soft-deleted rows in the results. */
  withTrashed(): this {
    this.trashMode = 'with'
    return this
  }

  /** Restrict the results to only soft-deleted rows. */
  onlyTrashed(): this {
    this.trashMode = 'only'
    return this
  }

  // --- Terminal reads (hydrate models) -------------------------------------

  /** Apply all scopes, run the query, and hydrate model instances. */
  async get(): Promise<M[]> {
    return this.runChunk()
  }

  /** The first hydrated model, or `null`. */
  async first(): Promise<M | null> {
    this.limit(1)
    const models = await this.get()
    return models[0] ?? null
  }

  /** The first hydrated model, or throws {@link ModelNotFoundError}. */
  async firstOrFail(): Promise<M> {
    const model = await this.first()
    if (model === null) throw new ModelNotFoundError(this.model.name)
    return model
  }

  // --- Pagination ----------------------------------------------------------

  /**
   * One page of hydrated models plus the grand total, as a `LengthAwarePaginator<M>`. Scopes (soft
   * deletes included) apply to both the count and the page; eager `with()` loads apply to the page.
   * Pass `path`/`pageName`/`query` to get page URLs.
   */
  async paginate(
    page = 1,
    perPage = 15,
    options: PaginatorOptions = {},
  ): Promise<LengthAwarePaginator<M>> {
    page = normalizePage(page)
    perPage = normalizePerPage(perPage)
    this.applyScopes()
    const total = await this.query.countForPagination()
    const models = await this.hydratePage(this.query.clone().forPage(page, perPage))
    return new LengthAwarePaginator(models, total, perPage, page, options)
  }

  /** One page of hydrated models without a total, as a `Paginator<M>` (fetches one extra row). */
  async simplePaginate(
    page = 1,
    perPage = 15,
    options: PaginatorOptions = {},
  ): Promise<Paginator<M>> {
    page = normalizePage(page)
    perPage = normalizePerPage(perPage)
    this.applyScopes()
    const models = await this.hydratePage(
      this.query
        .clone()
        .forPage(page, perPage)
        .limit(perPage + 1),
    )
    const hasMore = models.length > perPage
    return new Paginator(
      hasMore ? models.slice(0, perPage) : models,
      perPage,
      page,
      hasMore,
      options,
    )
  }

  /** Run an already-scoped query and hydrate its rows, with eager loads. */
  private async hydratePage(query: DbQueryBuilder): Promise<M[]> {
    const rows = await query.get()
    const models = rows.map((row) => this.model.hydrate(row))
    if (this.eager.length > 0) await eagerLoad(models, this.eager)
    return models
  }

  // --- firstOrNew / firstOrCreate / updateOrCreate -------------------------

  /**
   * The first model matching `attributes`, or a **new unsaved** instance filled with
   * `attributes` + `values`. The returned model is not persisted.
   */
  async firstOrNew(attributes: Row, values: Row = {}): Promise<M> {
    const existing = await this.whereAll(attributes).first()
    if (existing !== null) return existing
    return this.model.newInstance({ ...attributes, ...values })
  }

  /**
   * The first model matching `attributes`, or one **created and persisted** from
   * `attributes` + `values`.
   */
  async firstOrCreate(attributes: Row, values: Row = {}): Promise<M> {
    const existing = await this.whereAll(attributes).first()
    if (existing !== null) return existing
    const model = this.model.newInstance({ ...attributes, ...values })
    await model.save()
    return model
  }

  /**
   * Find the first model matching `attributes` and update it with `values`, or create and persist
   * a new one from `attributes` + `values`.
   */
  async updateOrCreate(attributes: Row, values: Row = {}): Promise<M> {
    const model = await this.firstOrNew(attributes)
    await model.fill(values).save()
    return model
  }

  /** Add each key of `attributes` as an equality `where`, returning `this`. */
  private whereAll(attributes: Row): this {
    for (const [column, value] of Object.entries(attributes)) {
      this.query.where(column, '=', value as Binding)
    }
    return this
  }

  // --- Chunking / streaming ------------------------------------------------

  /**
   * Page through the results in blocks of `size`, invoking `fn` with each chunk of hydrated
   * models. Returning `false` from `fn` stops iteration early. Resolves to
   * `false` when stopped, otherwise `true`.
   */
  async chunk(size: number, fn: (models: M[]) => unknown): Promise<boolean> {
    let page = 0
    for (;;) {
      this.query.offset(page * size).limit(size)
      const models = await this.runChunk()
      if (models.length === 0) break
      if ((await fn(models)) === false) return false
      // A short page means we have reached the end; avoid an extra empty round-trip.
      if (models.length < size) break
      page += 1
    }
    return true
  }

  /**
   * Run `fn` once per model across the whole result set, paging in blocks of `size` under the hood. Returning `false` from `fn` stops iteration; resolves likewise.
   */
  async each(fn: (model: M, index: number) => unknown, size = 1000): Promise<boolean> {
    let index = 0
    return this.chunk(size, async (models) => {
      for (const model of models) {
        if ((await fn(model, index)) === false) return false
        index += 1
      }
      return true
    })
  }

  /**
   * Stream hydrated models one row at a time as an async iterable, paging in blocks of `chunkSize`. Eager `with()` loads apply per page.
   */
  cursor(chunkSize = 1000): AsyncIterableIterator<M> {
    return this.lazyIterator(chunkSize)
  }

  /** Alias of {@link cursor} returning a chunked async stream of models. */
  lazy(chunkSize = 1000): AsyncIterableIterator<M> {
    return this.lazyIterator(chunkSize)
  }

  private async *lazyIterator(chunkSize: number): AsyncIterableIterator<M> {
    let page = 0
    for (;;) {
      this.query.offset(page * chunkSize).limit(chunkSize)
      const models = await this.runChunk()
      yield* models
      if (models.length < chunkSize) break
      page += 1
    }
  }

  /**
   * Execute the current (paged) query and hydrate models, applying scopes and eager loads. Unlike
   * {@link get} this may be called repeatedly across pages, so eager state is not consumed.
   */
  private async runChunk(): Promise<M[]> {
    this.applyScopes()
    const rows = await this.query.get()
    const models = rows.map((row) => this.model.hydrate(row))
    if (this.eager.length > 0) await eagerLoad(models, this.eager)
    return models
  }

  /** The underlying scalar count, with scopes applied. */
  async count(): Promise<number> {
    this.applyScopes()
    return this.query.count()
  }

  /** Whether any matching row exists, with scopes applied. */
  async exists(): Promise<boolean> {
    this.applyScopes()
    return this.query.exists()
  }

  /** Update the matching rows in bulk, returning the affected-row count. */
  async update(values: Row): Promise<number> {
    this.applyScopes()
    return this.query.update(values)
  }

  /**
   * Delete the matching rows in bulk, returning the affected-row count. On a `softDeletes` model
   * this sets `deleted_at` (and `updated_at` when timestamps are on) instead of removing the rows;
   * use {@link forceDelete} for the real DELETE. Bulk deletes fire no model events.
   */
  async delete(): Promise<number> {
    this.applyScopes()
    if (!this.model.softDeletes) return this.query.delete()
    const now = this.model.now().toISOString()
    const values: Row = { [this.model.deletedAtColumn]: now }
    if (this.model.timestamps) values[this.model.updatedAtColumn] = now
    return this.query.update(values)
  }

  /** Really delete the matching rows in bulk, even on a `softDeletes` model. */
  async forceDelete(): Promise<number> {
    this.applyScopes()
    return this.query.delete()
  }

  /**
   * Apply the model's global scopes and the soft-delete trash filter once, just before execution.
   * Guarded so repeated terminal calls on the same builder do not double-apply.
   */
  private scopesApplied = false
  private applyScopes(): void {
    if (this.scopesApplied) return
    this.scopesApplied = true

    if (this.model.softDeletes) {
      if (this.trashMode === 'default') {
        this.query.whereNull(this.model.deletedAtColumn)
      } else if (this.trashMode === 'only') {
        this.query.whereNotNull(this.model.deletedAtColumn)
      }
    }

    for (const scope of this.model.globalScopes) {
      scope(this)
    }
  }
}
