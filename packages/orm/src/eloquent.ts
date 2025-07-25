/**
 * `EloquentBuilder` — the persistence/read builder (the Laravel `Illuminate\Database\Eloquent\
 * Builder`). It wraps a `@mason/database` {@link DbQueryBuilder} so the full fluent surface
 * (`where`/`orderBy`/`limit`/…) is available, while its terminal reads (`get`/`first`) **hydrate
 * model instances** — applying the model's global scopes (soft-delete excluded by default), any
 * registered local scopes, and eager `with()` loads.
 *
 * It is deliberately separate from the relationship-layer `QueryBuilder` (over the read-only
 * `DataSource` seam): `Model.query()` keeps returning that builder unchanged, and `Model.newQuery()`
 * returns this one.
 */
import type { Binding, QueryBuilder as DbQueryBuilder, Operator, Row } from '@mason/database'
import type { Model, ModelStatic } from './model'
import { eagerLoad } from './query-builder'

/** A global scope: mutates every {@link EloquentBuilder} for the model (the Laravel global scope). */
export type GlobalScope = (builder: EloquentBuilder<Model>) => void

/** A local scope: invoked by name via {@link EloquentBuilder.scope} (the Laravel `scopeFoo`). */
export type LocalScope = (builder: EloquentBuilder<Model>, ...args: unknown[]) => void

export class EloquentBuilder<M extends Model> {
  private readonly eager: string[] = []
  /** Soft-delete trash filtering: `default` excludes, `with` includes, `only` restricts. */
  private trashMode: 'default' | 'with' | 'only' = 'default'

  constructor(
    private readonly model: ModelStatic<M>,
    private readonly query: DbQueryBuilder,
  ) {}

  /** The underlying `@mason/database` query builder (the Laravel `getQuery()` equivalent). */
  getQuery(): DbQueryBuilder {
    return this.query
  }

  /** The model class this builder hydrates (the Laravel `getModel()` equivalent). */
  getModel(): ModelStatic<M> {
    return this.model
  }

  // --- Fluent where surface (delegates to the DB builder) ------------------

  /** `where('col', value)` or `where('col', op, value)` (the Laravel `where`). */
  where(column: string, operatorOrValue?: Operator | Binding, value?: Binding): this {
    if (value === undefined) {
      this.query.where(column, operatorOrValue as Binding)
    } else {
      this.query.where(column, operatorOrValue as Operator, value)
    }
    return this
  }

  orWhere(column: string, operatorOrValue?: Operator | Binding, value?: Binding): this {
    if (value === undefined) {
      this.query.orWhere(column, operatorOrValue as Binding)
    } else {
      this.query.orWhere(column, operatorOrValue as Operator, value)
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

  /** Register relations to eager-load on hydrated models (the Laravel `with`). */
  with(...names: string[]): this {
    this.eager.push(...names)
    return this
  }

  // --- Scopes --------------------------------------------------------------

  /** Invoke a named local scope from `static scopes` (the Laravel `scopeFoo` / `->foo()`). */
  scope(name: string, ...args: unknown[]): this {
    const scope = this.model.scopes[name]
    if (!scope) {
      throw new Error(`Scope [${name}] is not defined on [${this.model.name}].`)
    }
    scope(this as unknown as EloquentBuilder<Model>, ...args)
    return this
  }

  // --- Soft-delete scoping -------------------------------------------------

  /** Include soft-deleted rows in the results (the Laravel `withTrashed`). */
  withTrashed(): this {
    this.trashMode = 'with'
    return this
  }

  /** Restrict the results to only soft-deleted rows (the Laravel `onlyTrashed`). */
  onlyTrashed(): this {
    this.trashMode = 'only'
    return this
  }

  // --- Terminal reads (hydrate models) -------------------------------------

  /** Apply all scopes, run the query, and hydrate model instances (the Laravel `get`). */
  async get(): Promise<M[]> {
    this.applyScopes()
    const rows = (await this.query.get()) as Row[]
    const models = rows.map((row) => this.model.hydrate(row))
    if (this.eager.length) await eagerLoad(models, this.eager)
    return models
  }

  /** The first hydrated model, or `null` (the Laravel `first`). */
  async first(): Promise<M | null> {
    this.limit(1)
    const models = await this.get()
    return models[0] ?? null
  }

  /** The underlying scalar count, with scopes applied (the Laravel `count`). */
  async count(): Promise<number> {
    this.applyScopes()
    return this.query.count()
  }

  /** Whether any matching row exists, with scopes applied (the Laravel `exists`). */
  async exists(): Promise<boolean> {
    this.applyScopes()
    return this.query.exists()
  }

  /** Update the matching rows in bulk, returning the affected-row count (the Laravel `update`). */
  async update(values: Row): Promise<number> {
    this.applyScopes()
    return this.query.update(values)
  }

  /** Delete the matching rows in bulk, returning the affected-row count (the Laravel `delete`). */
  async delete(): Promise<number> {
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
      scope(this as unknown as EloquentBuilder<Model>)
    }
  }
}
