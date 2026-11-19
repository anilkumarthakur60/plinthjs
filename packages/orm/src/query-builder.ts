/**
 * `QueryBuilder` - the fluent query surface plus the **batched eager-loading** algorithm that
 * makes the explicit relationship API avoid N+1: one query for the parents, then one query per
 * eager relation (`whereIn` over the collected keys), then an in-memory match.
 *
 * This prototype talks to a {@link DataSource}; the Tier-2 flagship replaces the body with the
 * TypeORM-backed builder while keeping this surface.
 */
import { ModelNotFoundError } from './errors'
import { resolveRelation } from './resolve-relation'

import type { Constraint, DataSource, Operator } from './data-source'
import type { Model, ModelStatic } from './model'

/** A constraint applied to a relation's eager-load query (`with({ posts: (q) => q.where(...) })`). */
export type EagerConstraint = (query: QueryBuilder<Model>) => void

/** An eager-load spec: a relation path (`'posts.comments'`) or a `{ path: constraint }` map. */
export type EagerLoadSpec = string | Record<string, EagerConstraint>

/** A relationship aggregate to load alongside the models (`withCount`/`withSum`/…). */
interface AggregateSpec {
  name: string
  type: 'count' | 'sum' | 'avg' | 'min' | 'max'
  column: string | undefined
  alias: string
  constrain: EagerConstraint | undefined
}

const NOARG = Symbol('noarg')

export class QueryBuilder<M extends Model> {
  private readonly constraints: Constraint[] = []
  private readonly eager: EagerLoadSpec[] = []
  private readonly aggregates: AggregateSpec[] = []
  /** Constraints computed at execution time (a pivot or intermediate lookup), see {@link whereResolved}. */
  private readonly resolvers: (() => Promise<Constraint>)[] = []
  /** Soft-delete scoping: `default` excludes trashed rows, `with` includes them, `only` restricts. */
  private trashMode: 'default' | 'with' | 'only' = 'default'

  constructor(
    private readonly model: ModelStatic<M>,
    private readonly dataSource: DataSource,
  ) {}

  /** `where('col', value)` or `where('col', op, value)`. */
  where(column: string, opOrValue: unknown, value: unknown = NOARG): this {
    let op: Operator = '='
    let val = opOrValue
    if (value !== NOARG) {
      op = opOrValue as Operator
      val = value
    }
    this.constraints.push({ kind: 'where', column, op, value: val })
    return this
  }

  whereIn(column: string, values: unknown[]): this {
    this.constraints.push({ kind: 'whereIn', column, values })
    return this
  }

  /** `column is null`. */
  whereNull(column: string): this {
    this.constraints.push({ kind: 'whereNull', column })
    return this
  }

  /** `column is not null`. */
  whereNotNull(column: string): this {
    this.constraints.push({ kind: 'whereNull', column, not: true })
    return this
  }

  /**
   * Add a constraint that is computed when the query runs, so a relation that needs a lookup first
   * (the pivot rows of a many-to-many, the intermediate rows of a has-many-through) can still hand
   * out a builder synchronously.
   */
  whereResolved(resolver: () => Promise<Constraint>): this {
    this.resolvers.push(resolver)
    return this
  }

  /** Include soft-deleted rows (only matters for a model with `softDeletes`). */
  withTrashed(): this {
    this.trashMode = 'with'
    return this
  }

  /** Restrict the results to soft-deleted rows (only matters for a model with `softDeletes`). */
  onlyTrashed(): this {
    this.trashMode = 'only'
    return this
  }

  /** The constraints to run: the explicit ones, the resolved ones, and the soft-delete filter. */
  private async effectiveConstraints(): Promise<Constraint[]> {
    const all = [...this.constraints]
    for (const resolve of this.resolvers) all.push(await resolve())
    if (this.model.softDeletes && this.trashMode !== 'with') {
      all.push({
        kind: 'whereNull',
        column: this.model.deletedAtColumn,
        not: this.trashMode === 'only',
      })
    }
    return all
  }

  /**
   * Register relations to eager-load. Accepts nested dot-paths (`'posts.comments'`) and constrained
   * specs (`{ posts: (q) => q.where('published', true) }`, also at depth: `{ 'posts.comments': cb }`).
   */
  with(...specs: EagerLoadSpec[]): this {
    this.eager.push(...specs)
    return this
  }

  /** Load a count of each relation as `${name}_count`. */
  withCount(...names: (string | Record<string, EagerConstraint>)[]): this {
    for (const spec of names) {
      if (typeof spec === 'string') {
        this.pushAggregate(spec, 'count')
      } else {
        for (const [name, constrain] of Object.entries(spec)) {
          this.pushAggregate(name, 'count', undefined, constrain)
        }
      }
    }
    return this
  }

  /** Load the sum of `column` over a relation as `${name}_sum_${column}`. */
  withSum(name: string, column: string, constrain?: EagerConstraint): this {
    return this.pushAggregate(name, 'sum', column, constrain)
  }

  /** Load the average of `column` over a relation as `${name}_avg_${column}`. */
  withAvg(name: string, column: string, constrain?: EagerConstraint): this {
    return this.pushAggregate(name, 'avg', column, constrain)
  }

  /** Load the minimum of `column` over a relation as `${name}_min_${column}`. */
  withMin(name: string, column: string, constrain?: EagerConstraint): this {
    return this.pushAggregate(name, 'min', column, constrain)
  }

  /** Load the maximum of `column` over a relation as `${name}_max_${column}`. */
  withMax(name: string, column: string, constrain?: EagerConstraint): this {
    return this.pushAggregate(name, 'max', column, constrain)
  }

  private pushAggregate(
    name: string,
    type: AggregateSpec['type'],
    column?: string,
    constrain?: EagerConstraint,
  ): this {
    const alias = type === 'count' ? `${name}_count` : `${name}_${type}_${column ?? ''}`
    this.aggregates.push({ name, type, column, alias, constrain })
    return this
  }

  /** Execute and hydrate models, applying any eager loads and aggregates. */
  async get(): Promise<M[]> {
    const rows = await this.dataSource.select({
      table: this.model.table,
      constraints: await this.effectiveConstraints(),
    })
    // Hydrate (raw, exists=true) rather than mass-assign: rows from the DB bypass `fillable`.
    const models = rows.map((row) => this.model.hydrate(row))
    if (this.eager.length > 0) await eagerLoad(models, this.eager)
    if (this.aggregates.length > 0) await this.loadAggregates(models)
    return models
  }

  /** The first matching model (loads relations for just that one), or `null`. */
  async first(): Promise<M | null> {
    const rows = await this.dataSource.select({
      table: this.model.table,
      constraints: await this.effectiveConstraints(),
    })
    if (rows.length === 0) return null
    const model = this.model.hydrate(rows[0]!)
    if (this.eager.length > 0) await eagerLoad([model], this.eager)
    if (this.aggregates.length > 0) await this.loadAggregates([model])
    return model
  }

  /** The first matching model, or throws {@link ModelNotFoundError}. */
  async firstOrFail(): Promise<M> {
    const model = await this.first()
    if (model === null) throw new ModelNotFoundError(this.model.name)
    return model
  }

  /**
   * Compute each registered aggregate per model and store it under its alias. Reuses each relation's
   * own `eagerLoad` (into a throwaway relation name) so every relation type - and any per-aggregate
   * constraint - is honoured, then folds the loaded rows down to a number.
   */
  private async loadAggregates(models: M[]): Promise<void> {
    if (models.length === 0) return
    for (const spec of this.aggregates) {
      const relation = resolveRelation(models[0]!, spec.name)
      const tempName = `__plinth_aggregate__${spec.alias}`
      await relation.eagerLoad(models, tempName, [], spec.constrain)
      for (const model of models) {
        const loaded = model.getRelation(tempName)
        const related =
          loaded === null || loaded === undefined ? [] : Array.isArray(loaded) ? loaded : [loaded]
        model.setAttribute(spec.alias, computeAggregate(spec.type, spec.column, related as Model[]))
        model.unsetRelation(tempName)
      }
    }
  }
}

/** Fold a relation's loaded rows down to a single aggregate value (`null` when undefined). */
function computeAggregate(
  type: AggregateSpec['type'],
  column: string | undefined,
  models: Model[],
): number | null {
  if (type === 'count') return models.length
  if (column === undefined) return null
  const values: number[] = []
  for (const model of models) {
    const value = Number(model.getAttribute(column))
    if (!Number.isNaN(value)) values.push(value)
  }
  if (type === 'sum') return values.reduce((total, value) => total + value, 0)
  if (values.length === 0) return null
  if (type === 'avg') return values.reduce((total, value) => total + value, 0) / values.length
  if (type === 'min') return Math.min(...values)
  return Math.max(...values)
}

/**
 * Eager-load `relations` onto an existing set of `models`. Shared by `QueryBuilder.with` and
 * `Model.load`. Issues exactly one query per top-level relation regardless of `models.length`.
 */
export async function eagerLoad(models: Model[], relations: EagerLoadSpec[]): Promise<void> {
  if (models.length === 0) return
  for (const [name, spec] of normalizeEager(relations)) {
    const relation = resolveRelation(models[0]!, name)
    await relation.eagerLoad(models, name, spec.nested, spec.constrain)
  }
}

/** One normalized eager-load: its nested sub-specs and an optional constraint on its query. */
interface NormalizedEager {
  nested: EagerLoadSpec[]
  constrain: EagerConstraint | undefined
}

/**
 * Group eager specs by their top-level relation, preserving nested sub-specs and per-relation
 * constraints. `'posts.comments'` nests `'comments'` under `posts`; `{ 'posts.comments': cb }` nests
 * `{ comments: cb }` so the constraint reaches the right depth.
 */
function normalizeEager(relations: EagerLoadSpec[]): Map<string, NormalizedEager> {
  const grouped = new Map<string, NormalizedEager>()
  const entryFor = (head: string): NormalizedEager => {
    let entry = grouped.get(head)
    if (entry === undefined) {
      entry = { nested: [], constrain: undefined }
      grouped.set(head, entry)
    }
    return entry
  }
  for (const spec of relations) {
    if (typeof spec === 'string') {
      const { head, tail } = splitPath(spec)
      const entry = entryFor(head)
      if (tail !== undefined) entry.nested.push(tail)
    } else {
      for (const [path, constrain] of Object.entries(spec)) {
        const { head, tail } = splitPath(path)
        const entry = entryFor(head)
        if (tail === undefined) entry.constrain = constrain
        else entry.nested.push({ [tail]: constrain })
      }
    }
  }
  return grouped
}

/** Split `'posts.comments'` into `{ head: 'posts', tail: 'comments' }` (tail `undefined` if no dot). */
function splitPath(path: string): { head: string; tail: string | undefined } {
  const dot = path.indexOf('.')
  if (dot === -1) return { head: path, tail: undefined }
  return { head: path.slice(0, dot), tail: path.slice(dot + 1) }
}
