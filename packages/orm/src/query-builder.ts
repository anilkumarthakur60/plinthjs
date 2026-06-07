/**
 * `QueryBuilder` — the fluent query surface plus the **batched eager-loading** algorithm that
 * makes the explicit relationship API avoid N+1: one query for the parents, then one query per
 * eager relation (`whereIn` over the collected keys), then an in-memory match.
 *
 * This prototype talks to a {@link DataSource}; the Tier-2 flagship replaces the body with the
 * TypeORM-backed builder while keeping this surface.
 */
import { resolveRelation } from './resolve-relation'

import type { Constraint, DataSource, Operator } from './data-source'
import type { Model, ModelStatic } from './model'

/** A constraint applied to a relation's eager-load query (`with({ posts: (q) => q.where(...) })`). */
export type EagerConstraint = (query: QueryBuilder<Model>) => void

/** An eager-load spec: a relation path (`'posts.comments'`) or a `{ path: constraint }` map. */
export type EagerLoadSpec = string | Record<string, EagerConstraint>

const NOARG = Symbol('noarg')

export class QueryBuilder<M extends Model> {
  private readonly constraints: Constraint[] = []
  private readonly eager: EagerLoadSpec[] = []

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

  /**
   * Register relations to eager-load. Accepts nested dot-paths (`'posts.comments'`) and constrained
   * specs (`{ posts: (q) => q.where('published', true) }`, also at depth: `{ 'posts.comments': cb }`).
   */
  with(...specs: EagerLoadSpec[]): this {
    this.eager.push(...specs)
    return this
  }

  /** Execute and hydrate models, applying any eager loads. */
  async get(): Promise<M[]> {
    const rows = await this.dataSource.select({
      table: this.model.table,
      constraints: this.constraints,
    })
    // Hydrate (raw, exists=true) rather than mass-assign: rows from the DB bypass `fillable`.
    const models = rows.map((row) => this.model.hydrate(row))
    if (this.eager.length > 0) await eagerLoad(models, this.eager)
    return models
  }

  /** The first matching model (loads relations for just that one), or `null`. */
  async first(): Promise<M | null> {
    const rows = await this.dataSource.select({
      table: this.model.table,
      constraints: this.constraints,
    })
    if (rows.length === 0) return null
    const model = this.model.hydrate(rows[0]!)
    if (this.eager.length > 0) await eagerLoad([model], this.eager)
    return model
  }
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
