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

const NOARG = Symbol('noarg')

export class QueryBuilder<M extends Model> {
  private readonly constraints: Constraint[] = []
  private readonly eager: string[] = []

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

  /** Register relations to eager-load. Supports nested dot-paths (`posts.comments`). */
  with(...names: string[]): this {
    this.eager.push(...names)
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
export async function eagerLoad(models: Model[], relations: string[]): Promise<void> {
  if (models.length === 0) return
  for (const [name, nested] of groupNested(relations)) {
    const relation = resolveRelation(models[0]!, name)
    const query = relation.eagerQuery(models)
    if (nested.length > 0) query.with(...nested)
    const results = await query.get()
    relation.match(models, results, name)
  }
}

/** Group `['posts.comments', 'posts.tags', 'author']` → `Map { posts: ['comments','tags'], author: [] }`. */
function groupNested(relations: string[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>()
  for (const path of relations) {
    const dot = path.indexOf('.')
    const head = dot === -1 ? path : path.slice(0, dot)
    const tail = dot === -1 ? undefined : path.slice(dot + 1)
    const children = grouped.get(head) ?? []
    if (tail) children.push(tail)
    grouped.set(head, children)
  }
  return grouped
}
