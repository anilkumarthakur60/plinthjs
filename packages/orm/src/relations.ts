/**
 * Relation types. Each relation knows how to (a) build a constrained query for a single parent
 * (`toQuery`, behind `model.related(name)`), (b) build one batched `whereIn` query for many
 * parents (`eagerQuery`), and (c) match the fetched rows back onto the parents (`match`).
 *
 * ADR-0003 calls for prototyping `hasMany` + `belongsTo` + eager loading before building the
 * ORM; `hasOne` is included as the cheap single-result variant. `belongsToMany` (pivot) and the
 * morph relations follow in Tier 2.
 */
import type { Model, ModelStatic } from './model'
import type { QueryBuilder } from './query-builder'

export abstract class Relation {
  constructor(
    protected readonly parent: Model,
    readonly related: ModelStatic,
  ) {}

  /** A query constrained to the single parent — for `model.related(name).where(...).get()`. */
  abstract toQuery(): QueryBuilder<Model>

  /** A single batched query covering all `parents` (the N+1-avoiding `whereIn`). */
  abstract eagerQuery(parents: Model[]): QueryBuilder<Model>

  /** Distribute `results` onto `parents`, setting the relation `name` on each. */
  abstract match(parents: Model[], results: Model[], name: string): void

  /** Resolve the relation for the single parent (used by `model.related(name)` callers). */
  abstract getResults(): Promise<Model | Model[] | null>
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

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}
