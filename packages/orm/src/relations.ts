/**
 * Relation types. Each relation knows how to (a) build a constrained query for a single parent
 * (`toQuery`, behind `model.related(name)`), (b) build one batched `whereIn` query for many
 * parents (`eagerQuery`), and (c) match the fetched rows back onto the parents (`match`).
 *
 * ADR-0003 calls for prototyping `hasMany` + `belongsTo` + eager loading before building the
 * ORM; `hasOne` is included as the cheap single-result variant. `belongsToMany` (pivot) and the
 * morph relations follow in Tier 2.
 */
import type { DataSource } from './data-source'
import type { Model, ModelStatic } from './model'
import type { QueryBuilder } from './query-builder'

export abstract class Relation {
  constructor(
    protected readonly parent: Model,
    readonly related: ModelStatic,
  ) {}

  /** A query constrained to the single parent — for `model.related(name).where(...).get()`. */
  abstract toQuery(): QueryBuilder<Model>

  /** Resolve the relation for the single parent (used by `model.related(name)` callers). */
  abstract getResults(): Promise<Model | Model[] | null>

  /**
   * Batched eager-load onto `parents`. The default issues one {@link eagerQuery} and one
   * {@link match}; relations needing several queries (pivots, polymorphic parents) override this.
   */
  async eagerLoad(parents: Model[], name: string, nested: string[]): Promise<void> {
    const query = this.eagerQuery(parents)
    if (nested.length > 0) query.with(...nested)
    const results = await query.get()
    this.match(parents, results, name)
  }

  /** A single batched query covering all `parents` (the N+1-avoiding `whereIn`). */
  eagerQuery(_parents: Model[]): QueryBuilder<Model> {
    throw new Error(
      `[${this.constructor.name}] must implement eagerQuery() or override eagerLoad().`,
    )
  }

  /** Distribute `results` onto `parents`, setting the relation `name` on each. */
  match(_parents: Model[], _results: Model[], _name: string): void {
    throw new Error(`[${this.constructor.name}] must implement match() or override eagerLoad().`)
  }

  /** The parent model's data source — for relations that must query auxiliary tables (pivots). */
  protected dataSource(): DataSource {
    return (this.parent.constructor as ModelStatic).dataSource
  }
}

/** Shared base for the `hasOne`/`hasMany` family: children carry `foreignKey` → parent `localKey`. */
abstract class HasOneOrMany extends Relation {
  constructor(
    parent: Model,
    related: ModelStatic,
    protected readonly foreignKey: string,
    protected readonly localKey: string,
  ) {
    super(parent, related)
  }

  override toQuery(): QueryBuilder<Model> {
    return this.related.query().where(this.foreignKey, this.parent.getAttribute(this.localKey))
  }

  override eagerQuery(parents: Model[]): QueryBuilder<Model> {
    const keys = unique(parents.map((p) => p.getAttribute(this.localKey)))
    return this.related.query().whereIn(this.foreignKey, keys)
  }

  /** Group fetched children by their foreign-key value. */
  protected groupByForeignKey(results: Model[]): Map<unknown, Model[]> {
    const grouped = new Map<unknown, Model[]>()
    for (const result of results) {
      const key = result.getAttribute(this.foreignKey)
      const bucket = grouped.get(key) ?? []
      bucket.push(result)
      grouped.set(key, bucket)
    }
    return grouped
  }
}

/** Parent has many children. */
export class HasMany extends HasOneOrMany {
  override match(parents: Model[], results: Model[], name: string): void {
    const grouped = this.groupByForeignKey(results)
    for (const parent of parents) {
      parent.setRelation(name, grouped.get(parent.getAttribute(this.localKey)) ?? [])
    }
  }

  override async getResults(): Promise<Model[]> {
    return this.toQuery().get()
  }
}

/** Parent has exactly one child (or `null`). */
export class HasOne extends HasOneOrMany {
  override match(parents: Model[], results: Model[], name: string): void {
    const grouped = this.groupByForeignKey(results)
    for (const parent of parents) {
      const bucket = grouped.get(parent.getAttribute(this.localKey))
      parent.setRelation(name, bucket?.[0] ?? null)
    }
  }

  override async getResults(): Promise<Model | null> {
    return this.toQuery().first()
  }
}

/** Child belongs to a parent; the child carries `foreignKey` pointing at the owner's `ownerKey`. */
export class BelongsTo extends Relation {
  constructor(
    child: Model,
    related: ModelStatic,
    protected readonly foreignKey: string,
    protected readonly ownerKey: string,
  ) {
    super(child, related)
  }

  override toQuery(): QueryBuilder<Model> {
    return this.related.query().where(this.ownerKey, this.parent.getAttribute(this.foreignKey))
  }

  override eagerQuery(parents: Model[]): QueryBuilder<Model> {
    const keys = unique(
      parents
        .map((p) => p.getAttribute(this.foreignKey))
        .filter((k) => k !== null && k !== undefined),
    )
    return this.related.query().whereIn(this.ownerKey, keys)
  }

  override match(parents: Model[], results: Model[], name: string): void {
    const byKey = new Map<unknown, Model>()
    for (const result of results) {
      byKey.set(result.getAttribute(this.ownerKey), result)
    }
    for (const parent of parents) {
      parent.setRelation(name, byKey.get(parent.getAttribute(this.foreignKey)) ?? null)
    }
  }

  override async getResults(): Promise<Model | null> {
    return this.toQuery().first()
  }
}

/**
 * Many-to-many through a pivot table. Two queries (pivot + related) over the no-join {@link DataSource}
 * seam, so `related()` is unsupported — use eager loading (`with`/`load`) or {@link getResults}.
 */
export class BelongsToMany extends Relation {
  constructor(
    parent: Model,
    related: ModelStatic,
    private readonly pivotTable: string,
    private readonly foreignPivotKey: string,
    private readonly relatedPivotKey: string,
    private readonly parentKey: string,
    private readonly relatedKey: string,
  ) {
    super(parent, related)
  }

  override toQuery(): QueryBuilder<Model> {
    throw new Error(
      'belongsToMany does not support related() over the no-join DataSource seam; use with()/load() (eager) or getResults().',
    )
  }

  override async getResults(): Promise<Model[]> {
    const pivot = await this.dataSource().select({
      table: this.pivotTable,
      constraints: [
        {
          kind: 'where',
          column: this.foreignPivotKey,
          op: '=',
          value: this.parent.getAttribute(this.parentKey),
        },
      ],
    })
    const relatedIds = unique(pivot.map((row) => row[this.relatedPivotKey]))
    return this.related.query().whereIn(this.relatedKey, relatedIds).get()
  }

  override async eagerLoad(parents: Model[], name: string, nested: string[]): Promise<void> {
    const parentKeys = unique(parents.map((parent) => parent.getAttribute(this.parentKey)))
    const pivot = await this.dataSource().select({
      table: this.pivotTable,
      constraints: [{ kind: 'whereIn', column: this.foreignPivotKey, values: parentKeys }],
    })

    const relatedIds = unique(pivot.map((row) => row[this.relatedPivotKey]))
    const query = this.related.query().whereIn(this.relatedKey, relatedIds)
    if (nested.length > 0) query.with(...nested)
    const related = await query.get()
    const relatedByKey = new Map(
      related.map((model) => [model.getAttribute(this.relatedKey), model]),
    )

    const idsByParent = new Map<unknown, unknown[]>()
    for (const row of pivot) {
      const parentValue = row[this.foreignPivotKey]
      const ids = idsByParent.get(parentValue) ?? []
      ids.push(row[this.relatedPivotKey])
      idsByParent.set(parentValue, ids)
    }

    for (const parent of parents) {
      const ids = idsByParent.get(parent.getAttribute(this.parentKey)) ?? []
      const models = ids
        .map((id) => relatedByKey.get(id))
        .filter((model): model is Model => model !== undefined)
      parent.setRelation(name, models)
    }
  }
}

/** Shared base for the polymorphic `morphOne`/`morphMany` family (children carry `*_id` + `*_type`). */
abstract class MorphOneOrMany extends Relation {
  constructor(
    parent: Model,
    related: ModelStatic,
    protected readonly typeColumn: string,
    protected readonly idColumn: string,
    protected readonly morphType: string,
    protected readonly localKey: string,
  ) {
    super(parent, related)
  }

  override toQuery(): QueryBuilder<Model> {
    return this.related
      .query()
      .where(this.idColumn, this.parent.getAttribute(this.localKey))
      .where(this.typeColumn, this.morphType)
  }

  override eagerQuery(parents: Model[]): QueryBuilder<Model> {
    const keys = unique(parents.map((parent) => parent.getAttribute(this.localKey)))
    return this.related.query().whereIn(this.idColumn, keys).where(this.typeColumn, this.morphType)
  }

  protected groupById(results: Model[]): Map<unknown, Model[]> {
    const grouped = new Map<unknown, Model[]>()
    for (const result of results) {
      const key = result.getAttribute(this.idColumn)
      const bucket = grouped.get(key) ?? []
      bucket.push(result)
      grouped.set(key, bucket)
    }
    return grouped
  }
}

/** Polymorphic parent has many children. */
export class MorphMany extends MorphOneOrMany {
  override match(parents: Model[], results: Model[], name: string): void {
    const grouped = this.groupById(results)
    for (const parent of parents) {
      parent.setRelation(name, grouped.get(parent.getAttribute(this.localKey)) ?? [])
    }
  }

  override async getResults(): Promise<Model[]> {
    return this.toQuery().get()
  }
}

/** Polymorphic parent has exactly one child (or `null`). */
export class MorphOne extends MorphOneOrMany {
  override match(parents: Model[], results: Model[], name: string): void {
    const grouped = this.groupById(results)
    for (const parent of parents) {
      parent.setRelation(name, grouped.get(parent.getAttribute(this.localKey))?.[0] ?? null)
    }
  }

  override async getResults(): Promise<Model | null> {
    return this.toQuery().first()
  }
}

/**
 * Polymorphic child → parent (the Laravel `morphTo`). The child carries `${name}_id` + `${name}_type`;
 * a morph map resolves the type string to a model class (explicit — JS has no class-name reflection).
 * Eager loading issues one query per distinct type, so it stays N+1-safe.
 */
export class MorphTo extends Relation {
  private readonly resolved: ModelStatic | undefined

  constructor(
    child: Model,
    private readonly typeColumn: string,
    private readonly idColumn: string,
    private readonly morphMap: Record<string, ModelStatic>,
    private readonly ownerKey: string,
  ) {
    const type = child.getAttribute(typeColumn)
    const resolved = typeof type === 'string' ? morphMap[type] : undefined
    super(child, resolved ?? (child.constructor as ModelStatic))
    this.resolved = resolved
  }

  override toQuery(): QueryBuilder<Model> {
    if (this.resolved === undefined) {
      throw new Error(`No morph type resolved for [${this.typeColumn}]; cannot build a query.`)
    }
    return this.resolved.query().where(this.ownerKey, this.parent.getAttribute(this.idColumn))
  }

  override async getResults(): Promise<Model | null> {
    if (this.resolved === undefined) return null
    return this.resolved
      .query()
      .where(this.ownerKey, this.parent.getAttribute(this.idColumn))
      .first()
  }

  override async eagerLoad(parents: Model[], name: string, nested: string[]): Promise<void> {
    const byType = new Map<string, Model[]>()
    for (const parent of parents) {
      const type = parent.getAttribute(this.typeColumn)
      if (typeof type !== 'string') {
        parent.setRelation(name, null)
        continue
      }
      const bucket = byType.get(type) ?? []
      bucket.push(parent)
      byType.set(type, bucket)
    }

    for (const [type, children] of byType) {
      const model = this.morphMap[type]
      if (model === undefined) {
        for (const child of children) child.setRelation(name, null)
        continue
      }
      const ids = unique(children.map((child) => child.getAttribute(this.idColumn)))
      const query = model.query().whereIn(this.ownerKey, ids)
      if (nested.length > 0) query.with(...nested)
      const results = await query.get()
      const byKey = new Map(results.map((result) => [result.getAttribute(this.ownerKey), result]))
      for (const child of children) {
        child.setRelation(name, byKey.get(child.getAttribute(this.idColumn)) ?? null)
      }
    }
  }
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}
