/**
 * Relation types. Each relation knows how to (a) build a constrained query for a single parent
 * (`toQuery`, behind `model.related(name)`), (b) build one batched `whereIn` query for many
 * parents (`eagerQuery`), and (c) match the fetched rows back onto the parents (`match`).
 *
 * ADR-0003 calls for prototyping `hasMany` + `belongsTo` + eager loading before building the
 * ORM; `hasOne` is included as the cheap single-result variant. `belongsToMany` (pivot) and the
 * morph relations follow in Tier 2.
 */
import { dataSourceFor } from './resolve-data-source'

import type { Constraint, DataSource, Row } from './data-source'
import type { Model, ModelStatic } from './model'
import type { EagerConstraint, EagerLoadSpec, QueryBuilder } from './query-builder'

/** The result of {@link BelongsToMany.sync}: which ids were attached, detached, or left in place. */
export interface SyncResult {
  attached: unknown[]
  detached: unknown[]
  updated: unknown[]
}

/** The result of {@link BelongsToMany.toggle}: which ids were attached and which detached. */
export interface ToggleResult {
  attached: unknown[]
  detached: unknown[]
}

export abstract class Relation {
  /** The relation's property name, tagged by `resolveRelation` (used by mutation methods). */
  name: string | undefined

  constructor(
    protected readonly parent: Model,
    readonly related: ModelStatic,
  ) {}

  /** A query constrained to the single parent - for `model.related(name).where(...).get()`. */
  abstract toQuery(): QueryBuilder<Model>

  /** Resolve the relation for the single parent (used by `model.related(name)` callers). */
  abstract getResults(): Promise<Model | Model[] | null>

  /**
   * Batched eager-load onto `parents`. The default issues one {@link eagerQuery} and one
   * {@link match}; relations needing several queries (pivots, polymorphic parents) override this.
   */
  async eagerLoad(
    parents: Model[],
    name: string,
    nested: EagerLoadSpec[],
    constrain?: EagerConstraint,
  ): Promise<void> {
    const query = this.eagerQuery(parents)
    if (constrain) constrain(query)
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

  /** The parent model's data source - for relations that must query auxiliary tables (pivots). */
  protected dataSource(): DataSource {
    return dataSourceFor(this.parent.constructor as ModelStatic)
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

  /** Point a child's foreign key at this parent's local key. */
  protected setForeignKeyOn(child: Model): void {
    child.setAttribute(this.foreignKey, this.parent.getAttribute(this.localKey))
  }

  /** Persist an existing child against this parent (sets the foreign key, then saves) - `save`. */
  async save<C extends Model>(child: C): Promise<C> {
    this.setForeignKeyOn(child)
    await child.save()
    return child
  }

  /** Persist many children against this parent. */
  async saveMany<C extends Model>(children: C[]): Promise<C[]> {
    for (const child of children) await this.save(child)
    return children
  }

  /** Create, fill, and persist a new related model against this parent. */
  async create(attributes: Row): Promise<Model> {
    const child = new this.related()
    child.fill(attributes)
    this.setForeignKeyOn(child)
    await child.save()
    return child
  }

  /** Create and persist many related models against this parent. */
  async createMany(records: Row[]): Promise<Model[]> {
    const created: Model[] = []
    for (const record of records) created.push(await this.create(record))
    return created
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

  /** Point the child at `owner`: copy its owner key into the foreign key. */
  associate(owner: Model): Model {
    this.parent.setAttribute(this.foreignKey, owner.getAttribute(this.ownerKey))
    if (this.name !== undefined) this.parent.setRelation(this.name, owner)
    return this.parent
  }

  /** Clear the association: null the foreign key on the child. */
  dissociate(): Model {
    this.parent.setAttribute(this.foreignKey, null)
    if (this.name !== undefined) this.parent.setRelation(this.name, null)
    return this.parent
  }
}

/**
 * Many-to-many through a pivot table. Two queries (pivot + related) over the no-join {@link DataSource}
 * seam; `related()` returns a builder that runs the pivot lookup first (see {@link toQuery}).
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

  /**
   * The related query for this parent. The seam cannot join, so the pivot lookup runs lazily when
   * the builder executes and becomes a `whereIn` on the related key; `where()` constraints added
   * to the builder apply on top of it. `orderBy`/`limit` are not part of this builder.
   */
  override toQuery(): QueryBuilder<Model> {
    return this.related.query().whereResolved(async () => {
      const pivot = await this.dataSource().select({
        table: this.pivotTable,
        constraints: this.ownerConstraints(),
      })
      return {
        kind: 'whereIn',
        column: this.relatedKey,
        values: unique(pivot.map((row) => row[this.relatedPivotKey])),
      }
    })
  }

  /** Extra pivot constraints applied to every read/delete (the morph-type filter); none by default. */
  protected pivotConstraints(): Constraint[] {
    return []
  }

  /** Extra columns written on every inserted pivot row (the morph type); none by default. */
  protected pivotColumns(): Row {
    return {}
  }

  /** Pivot constraints scoped to this single parent, plus any {@link pivotConstraints}. */
  private ownerConstraints(): Constraint[] {
    return [
      {
        kind: 'where',
        column: this.foreignPivotKey,
        op: '=',
        value: this.parent.getAttribute(this.parentKey),
      },
      ...this.pivotConstraints(),
    ]
  }

  override async getResults(): Promise<Model[]> {
    const pivot = await this.dataSource().select({
      table: this.pivotTable,
      constraints: this.ownerConstraints(),
    })
    const relatedIds = unique(pivot.map((row) => row[this.relatedPivotKey]))
    return this.related.query().whereIn(this.relatedKey, relatedIds).get()
  }

  override async eagerLoad(
    parents: Model[],
    name: string,
    nested: EagerLoadSpec[],
    constrain?: EagerConstraint,
  ): Promise<void> {
    const parentKeys = unique(parents.map((parent) => parent.getAttribute(this.parentKey)))
    const pivot = await this.dataSource().select({
      table: this.pivotTable,
      constraints: [
        { kind: 'whereIn', column: this.foreignPivotKey, values: parentKeys },
        ...this.pivotConstraints(),
      ],
    })

    const relatedIds = unique(pivot.map((row) => row[this.relatedPivotKey]))
    const query = this.related.query().whereIn(this.relatedKey, relatedIds)
    if (constrain) constrain(query)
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

  /** Attach related ids (or models) to the parent, with optional shared pivot data - `attach`. */
  async attach(ids: unknown, pivotAttributes: Row = {}): Promise<void> {
    await this.insertPivot(this.toIdList(ids).map((id) => ({ id, attributes: pivotAttributes })))
  }

  /** Detach related ids (or all, when omitted) from the parent; returns the count - `detach`. */
  async detach(ids?: unknown): Promise<number> {
    const constraints = this.ownerConstraints()
    if (ids !== undefined) {
      constraints.push({
        kind: 'whereIn',
        column: this.relatedPivotKey,
        values: this.toIdList(ids),
      })
    }
    return this.dataSource().delete({ table: this.pivotTable, constraints })
  }

  /**
   * Make the pivot match exactly `ids` (detaching everything else unless `detaching` is `false`).
   * Accepts an id/model array, or a `Map<id, pivotRow>` for per-id pivot data.
   */
  async sync(ids: unknown, detaching = true): Promise<SyncResult> {
    const desired = this.toSyncMap(ids)
    const rows = await this.currentPivotRows()
    const current = rows.map((row) => row[this.relatedPivotKey])
    const toAttach = [...desired.keys()].filter((id) => !current.includes(id))
    const toDetach = detaching ? current.filter((id) => !desired.has(id)) : []
    if (toDetach.length > 0) await this.detach(toDetach)
    await this.insertPivot(toAttach.map((id) => ({ id, attributes: desired.get(id) ?? {} })))

    // Rows that stay attached but whose pivot data changed.
    const updated: unknown[] = []
    for (const row of rows) {
      const id = row[this.relatedPivotKey]
      const attributes = desired.get(id)
      if (attributes === undefined) continue
      const changed: Row = {}
      for (const [column, value] of Object.entries(attributes)) {
        if (!samePivotValue(row[column], value)) changed[column] = value
      }
      if (Object.keys(changed).length === 0) continue
      await this.updatePivotRow(id, changed)
      updated.push(id)
    }
    return { attached: toAttach, detached: toDetach, updated }
  }

  /**
   * Change pivot columns of one attached row. A data source without `update()` gets the row
   * replaced (deleted, then inserted with the merged values) instead.
   */
  private async updatePivotRow(id: unknown, changed: Row): Promise<void> {
    const source = this.dataSource()
    const query = {
      table: this.pivotTable,
      constraints: [
        ...this.ownerConstraints(),
        { kind: 'where', column: this.relatedPivotKey, op: '=', value: id } as const,
      ],
    }
    if (source.update !== undefined) {
      await source.update(query, changed)
      return
    }
    const [existing] = await source.select(query)
    await source.delete(query)
    await source.insert(this.pivotTable, [{ ...existing, ...changed }])
  }

  /** Attach the ids that are absent and detach the ids that are present. */
  async toggle(ids: unknown): Promise<ToggleResult> {
    const list = this.toIdList(ids)
    const current = await this.currentIds()
    const toDetach = list.filter((id) => current.includes(id))
    const toAttach = list.filter((id) => !current.includes(id))
    if (toDetach.length > 0) await this.detach(toDetach)
    await this.insertPivot(toAttach.map((id) => ({ id, attributes: {} })))
    return { attached: toAttach, detached: toDetach }
  }

  /** Normalize an id, model, or array thereof into a list of related-key values. */
  private toIdList(ids: unknown): unknown[] {
    const list = Array.isArray(ids) ? (ids as unknown[]) : [ids]
    return list.map((id) => (isModelLike(id) ? id.getAttribute(this.relatedKey) : id))
  }

  /** Normalize `sync` input into a `Map<relatedId, pivotRow>`. */
  private toSyncMap(ids: unknown): Map<unknown, Row> {
    if (ids instanceof Map) return ids as Map<unknown, Row>
    const map = new Map<unknown, Row>()
    for (const id of this.toIdList(ids)) map.set(id, {})
    return map
  }

  /** The pivot rows currently attached to the parent. */
  private async currentPivotRows(): Promise<Row[]> {
    return this.dataSource().select({
      table: this.pivotTable,
      constraints: this.ownerConstraints(),
    })
  }

  /** The related ids currently attached to the parent via the pivot. */
  private async currentIds(): Promise<unknown[]> {
    const rows = await this.currentPivotRows()
    return rows.map((row) => row[this.relatedPivotKey])
  }

  /** Insert pivot rows for `entries` in a single batched write (no-op when empty). */
  private async insertPivot(entries: { id: unknown; attributes: Row }[]): Promise<void> {
    if (entries.length === 0) return
    const parentValue = this.parent.getAttribute(this.parentKey)
    const rows = entries.map((entry) => ({
      [this.foreignPivotKey]: parentValue,
      [this.relatedPivotKey]: entry.id,
      ...entry.attributes,
      ...this.pivotColumns(),
    }))
    await this.dataSource().insert(this.pivotTable, rows)
  }
}

/**
 * Polymorphic many-to-many. A `belongsToMany` whose
 * pivot also carries a `*_type` discriminator, so one pivot table can relate many model types (e.g.
 * `taggables` linking posts *and* videos to tags). The morph type is added to every pivot read,
 * delete, and insert, so `attach`/`detach`/`sync`/`toggle` all stay scoped to this type.
 */
export class MorphToMany extends BelongsToMany {
  constructor(
    parent: Model,
    related: ModelStatic,
    pivotTable: string,
    foreignPivotKey: string,
    relatedPivotKey: string,
    parentKey: string,
    relatedKey: string,
    private readonly morphTypeColumn: string,
    private readonly morphTypeValue: string,
  ) {
    super(parent, related, pivotTable, foreignPivotKey, relatedPivotKey, parentKey, relatedKey)
  }

  protected override pivotConstraints(): Constraint[] {
    return [{ kind: 'where', column: this.morphTypeColumn, op: '=', value: this.morphTypeValue }]
  }

  protected override pivotColumns(): Row {
    return { [this.morphTypeColumn]: this.morphTypeValue }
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

  /** Point a child at this parent: its id column and its type column (the parent's morph class). */
  protected setMorphOn(child: Model): void {
    child.setAttribute(this.idColumn, this.parent.getAttribute(this.localKey))
    child.setAttribute(this.typeColumn, this.morphType)
  }

  /** Persist an existing child against this parent (sets the id and type columns, then saves). */
  async save<C extends Model>(child: C): Promise<C> {
    this.setMorphOn(child)
    await child.save()
    return child
  }

  /** Persist many children against this parent. */
  async saveMany<C extends Model>(children: C[]): Promise<C[]> {
    for (const child of children) await this.save(child)
    return children
  }

  /** Create, fill, and persist a new related model against this parent. */
  async create(attributes: Row): Promise<Model> {
    const child = new this.related()
    child.fill(attributes)
    this.setMorphOn(child)
    await child.save()
    return child
  }

  /** Create and persist many related models against this parent. */
  async createMany(records: Row[]): Promise<Model[]> {
    const created: Model[] = []
    for (const record of records) created.push(await this.create(record))
    return created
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
 * Polymorphic child → parent. The child carries `${name}_id` + `${name}_type`;
 * a morph map resolves the type string to a model class (explicit - JS has no class-name reflection).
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

  override async eagerLoad(
    parents: Model[],
    name: string,
    nested: EagerLoadSpec[],
    constrain?: EagerConstraint,
  ): Promise<void> {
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
      if (constrain) constrain(query)
      if (nested.length > 0) query.with(...nested)
      const results = await query.get()
      const byKey = new Map(results.map((result) => [result.getAttribute(this.ownerKey), result]))
      for (const child of children) {
        child.setRelation(name, byKey.get(child.getAttribute(this.idColumn)) ?? null)
      }
    }
  }
}

/**
 * Shared base for `hasManyThrough`/`hasOneThrough`. The
 * parent reaches the related models through an intermediate: parent `localKey` → through `firstKey`,
 * through `secondLocalKey` → related `secondKey`. Over the no-join {@link DataSource} seam this is two
 * queries (through, then related), so `related()` is unsupported - use `with`/`load` or
 * {@link getResults}. Both stay N+1-safe: eager loading issues exactly two queries for any number of
 * parents.
 */
abstract class HasManyOrOneThrough extends Relation {
  constructor(
    parent: Model,
    related: ModelStatic,
    private readonly through: ModelStatic,
    private readonly firstKey: string,
    private readonly secondKey: string,
    private readonly localKey: string,
    private readonly secondLocalKey: string,
  ) {
    super(parent, related)
  }

  /**
   * The related query for this parent. The intermediate rows are looked up lazily, when the builder
   * executes, and become a `whereIn` on the related `secondKey`; `where()` constraints added to the
   * builder apply on top of it. `orderBy`/`limit` are not part of this builder.
   */
  override toQuery(): QueryBuilder<Model> {
    return this.related.query().whereResolved(async () => {
      const throughs = await this.through
        .query()
        .where(this.firstKey, this.parent.getAttribute(this.localKey))
        .get()
      return {
        kind: 'whereIn',
        column: this.secondKey,
        values: unique(throughs.map((t) => t.getAttribute(this.secondLocalKey))),
      }
    })
  }

  /** The related models reachable from this single parent (through, then related). */
  protected async fetch(): Promise<Model[]> {
    const throughs = await this.through
      .query()
      .where(this.firstKey, this.parent.getAttribute(this.localKey))
      .get()
    const throughIds = unique(throughs.map((t) => t.getAttribute(this.secondLocalKey)))
    if (throughIds.length === 0) return []
    return this.related.query().whereIn(this.secondKey, throughIds).get()
  }

  override async eagerLoad(
    parents: Model[],
    name: string,
    nested: EagerLoadSpec[],
    constrain?: EagerConstraint,
  ): Promise<void> {
    const parentKeys = unique(parents.map((p) => p.getAttribute(this.localKey)))
    const throughs = await this.through.query().whereIn(this.firstKey, parentKeys).get()

    // through-key (its secondLocalKey) → owning parent key (its firstKey value).
    const throughToParent = new Map<unknown, unknown>()
    for (const t of throughs) {
      throughToParent.set(t.getAttribute(this.secondLocalKey), t.getAttribute(this.firstKey))
    }
    const throughIds = [...throughToParent.keys()]

    const query = this.related.query().whereIn(this.secondKey, throughIds)
    if (constrain) constrain(query)
    if (nested.length > 0) query.with(...nested)
    const related = throughIds.length > 0 ? await query.get() : []

    const byParent = new Map<unknown, Model[]>()
    for (const model of related) {
      const parentKey = throughToParent.get(model.getAttribute(this.secondKey))
      const bucket = byParent.get(parentKey) ?? []
      bucket.push(model)
      byParent.set(parentKey, bucket)
    }

    for (const parent of parents) {
      const bucket = byParent.get(parent.getAttribute(this.localKey)) ?? []
      parent.setRelation(name, this.shape(bucket))
    }
  }

  /** Shape a parent's grouped results: an array for many, the first/`null` for one. */
  protected abstract shape(models: Model[]): Model | Model[] | null
}

/** Parent has many related, reached through an intermediate model. */
export class HasManyThrough extends HasManyOrOneThrough {
  override async getResults(): Promise<Model[]> {
    return this.fetch()
  }

  protected override shape(models: Model[]): Model[] {
    return models
  }
}

/** Parent has one related, reached through an intermediate model. */
export class HasOneThrough extends HasManyOrOneThrough {
  override async getResults(): Promise<Model | null> {
    const models = await this.fetch()
    return models[0] ?? null
  }

  protected override shape(models: Model[]): Model | null {
    return models[0] ?? null
  }
}

/** Pivot values compare as equal across the number/string/boolean shapes a driver may return. */
function samePivotValue(stored: unknown, wanted: unknown): boolean {
  if (stored === wanted) return true
  if (stored === null || stored === undefined || wanted === null || wanted === undefined) {
    return false
  }
  if (typeof wanted === 'boolean') return Number(stored) === Number(wanted)
  if (typeof stored === 'object' || typeof wanted === 'object') {
    return JSON.stringify(stored) === JSON.stringify(wanted)
  }
  return `${stored as string | number}` === `${wanted as string | number}`
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

/** Duck-typed `Model` check (avoids a value import of `Model`, which would re-introduce a cycle). */
function isModelLike(value: unknown): value is Model {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { getAttribute?: unknown }).getAttribute === 'function'
  )
}
