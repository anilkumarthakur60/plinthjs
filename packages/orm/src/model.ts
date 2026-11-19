/**
 * `Model` - the active record base class.
 *
 * Two layers coexist on the one class:
 *
 * 1. **Relationships (ADR-0003).** There is no transparent lazy loading: Node I/O is async, so a
 *    property getter cannot fire a query and return rows synchronously. Relations are therefore
 *    explicit and async, talking to the read-only {@link DataSource} seam:
 *
 *    - eager:       `User.query().with('posts').get()`
 *    - lazy-eager:  `await user.load('posts')`
 *    - relation:    `await user.related('posts').where('published', true).get()`
 *    - access:      `user.posts` - populated only after loading; **throws if not loaded**.
 *
 * 2. **Active record (Tier 2).** Mass assignment, attribute casting, timestamps, soft deletes,
 *    dirty-tracked CRUD, scopes, and serialization, persisting through a `@plinthjs/database`
 *    {@link Connection} via the {@link ModelBuilder}.
 *
 * The two layers are kept independent on purpose: `Model.query()` still returns the relationship
 * {@link QueryBuilder} over the `DataSource`; `Model.newQuery()` returns the {@link ModelBuilder}
 * over the `Connection`. A model with no casts/hidden/visible/appends behaves exactly as the
 * relationship prototype did.
 */
import { castGet, castSet } from './casts'
import { ModelNotFoundError } from './errors'
import { ModelBuilder } from './model-builder'
import { eagerLoad, QueryBuilder } from './query-builder'
import {
  BelongsTo,
  BelongsToMany,
  HasMany,
  HasManyThrough,
  HasOne,
  HasOneThrough,
  MorphMany,
  MorphOne,
  MorphToMany,
  MorphTo,
} from './relations'
import { dataSourceFor } from './resolve-data-source'
import { resolveRelation } from './resolve-relation'

import type { CastType } from './casts'
import type { DataSource } from './data-source'
import type { GlobalScope, LocalScope } from './model-builder'
import type { EagerLoadSpec } from './query-builder'
import type { Relation } from './relations'
import type {
  Binding,
  Connection,
  LengthAwarePaginator,
  Paginator,
  PaginatorOptions,
  Row,
} from '@plinthjs/database'

/** Static shape of a concrete model class (covers both the relationship and active-record APIs). */
export type ModelStatic<M extends Model = Model> = (new (attributes?: Row) => M) & {
  table: string
  primaryKey: string
  dataSource: DataSource
  connection: Connection | undefined
  relations: Record<string, (model: Model) => Relation>
  casts: Record<string, CastType>
  fillable: string[]
  guarded: string[]
  hidden: string[]
  visible: string[]
  appends: string[]
  timestamps: boolean
  createdAtColumn: string
  updatedAtColumn: string
  softDeletes: boolean
  deletedAtColumn: string
  now: () => Date
  globalScopes: GlobalScope[]
  scopes: Record<string, LocalScope>
  hydrate(attributes: Row): M
  query(): QueryBuilder<M>
  newQuery(): ModelBuilder<M>
  where(column: string, operatorOrValue?: Binding, value?: Binding): ModelBuilder<M>
  scope(name: string, ...args: unknown[]): ModelBuilder<M>
  withTrashed(): ModelBuilder<M>
  onlyTrashed(): ModelBuilder<M>
  all(): Promise<M[]>
  first(): Promise<M | null>
  firstOrFail(): Promise<M>
  paginate(
    page?: number,
    perPage?: number,
    options?: PaginatorOptions,
  ): Promise<LengthAwarePaginator<M>>
  simplePaginate(page?: number, perPage?: number, options?: PaginatorOptions): Promise<Paginator<M>>
  find(id: unknown): Promise<M | null>
  findOrFail(id: unknown): Promise<M>
  create(attributes: Row): Promise<M>
  newInstance(attributes?: Row): M
  firstOrNew(attributes: Row, values?: Row): Promise<M>
  firstOrCreate(attributes: Row, values?: Row): Promise<M>
  updateOrCreate(attributes: Row, values?: Row): Promise<M>
  upsert(
    rows: Row[],
    uniqueBy: string | readonly string[],
    update?: readonly string[],
  ): Promise<number>
  chunk(size: number, fn: (models: M[]) => unknown): Promise<boolean>
  each(fn: (model: M, index: number) => unknown, size?: number): Promise<boolean>
  cursor(chunkSize?: number): AsyncIterableIterator<M>
  lazy(chunkSize?: number): AsyncIterableIterator<M>
  prunable(): ModelBuilder<Model>
  pruneAll(chunkSize?: number): Promise<number>
  on(event: ModelEvent, listener: ModelEventListener<M>): void
  observe(observer: ModelObserver<M>): void
  flushEventListeners(): void
}

/** Thrown when a relation property is read before it has been loaded (ADR-0003). */
export class RelationNotLoadedError extends Error {
  constructor(relation: string, model: string) {
    super(
      `Relation [${relation}] has not been loaded on [${model}]. ` +
        `Load it first with .with('${relation}') (eager) or await model.load('${relation}') (lazy-eager).`,
    )
    this.name = 'RelationNotLoadedError'
  }
}

/** The lifecycle events a {@link Model} fires around persistence. */
export type ModelEvent =
  | 'creating'
  | 'created'
  | 'updating'
  | 'updated'
  | 'saving'
  | 'saved'
  | 'deleting'
  | 'deleted'
  | 'restoring'
  | 'restored'
  | 'forceDeleting'
  | 'forceDeleted'

/** A lifecycle listener; returning `false` from a "…ing" event cancels the operation. */
export type ModelEventListener<M extends Model = Model> = (model: M) => unknown

/** A grouped set of listeners, keyed by event. */
export type ModelObserver<M extends Model = Model> = Partial<
  Record<ModelEvent, ModelEventListener<M>>
>

/** Every lifecycle event, used when wiring up an observer. */
const MODEL_EVENTS: readonly ModelEvent[] = [
  'creating',
  'created',
  'updating',
  'updated',
  'saving',
  'saved',
  'deleting',
  'deleted',
  'restoring',
  'restored',
  'forceDeleting',
  'forceDeleted',
]

/** Per-model-class listeners, keyed by the concrete model constructor. */
const modelListeners = new WeakMap<object, Map<ModelEvent, ModelEventListener[]>>()

const booted = new WeakSet()

export abstract class Model {
  static table = ''
  static primaryKey = 'id'
  /**
   * The data source relationships and `Model.query()` read through. Optional in practice: when it
   * is not set, one is derived from {@link connection}. Set it to override that (for example the
   * in-memory `ArrayDataSource` in tests).
   */
  static dataSource: DataSource
  /** The `@plinthjs/database` connection CRUD persists through (and the default data source). */
  static connection: Connection | undefined
  /** Relation factories, keyed by name. The bare name (`posts`) is the loaded-data property. */
  static relations: Record<string, (model: Model) => Relation> = {}

  /** Attribute casts, keyed by column. Empty ⇒ raw pass-through. */
  static casts: Record<string, CastType> = {}
  /** Mass-assignable columns; when non-empty it is an allow-list. */
  static fillable: string[] = []
  /** Mass-guarded columns used when `fillable` is empty. */
  static guarded: string[] = ['*']
  /** Columns hidden from serialization. */
  static hidden: string[] = []
  /** Columns shown in serialization; when non-empty it wins over `hidden`. */
  static visible: string[] = []
  /** Computed accessors appended to serialization. */
  static appends: string[] = []

  /** Whether to maintain `created_at`/`updated_at` on writes. */
  static timestamps = true
  static createdAtColumn = 'created_at'
  static updatedAtColumn = 'updated_at'

  /** Opt-in soft deletes: `delete()` sets `deleted_at` instead of removing the row. */
  static softDeletes = false
  static deletedAtColumn = 'deleted_at'

  /** Injectable clock; default returns the current system time. Tests override for determinism. */
  static now: () => Date = () => new Date()

  /** Global scopes applied to every {@link ModelBuilder} (SoftDeletes registers one). */
  static globalScopes: GlobalScope[] = []
  /** Named local scopes callable via `builder.scope(name)`. */
  static scopes: Record<string, LocalScope> = {}

  readonly $attributes: Row
  /** The clean snapshot since the last sync; drives dirty-tracking for partial UPDATEs. */
  private $original: Row
  /** Whether this instance corresponds to a row that exists in the database. */
  private $exists = false
  private readonly $relations = new Map<string, unknown>()
  /** Per-instance serialization overrides set by {@link makeHidden}/{@link makeVisible}. */
  private readonly $madeHidden = new Set<string>()
  private readonly $madeVisible = new Set<string>()

  constructor(attributes: Row = {}) {
    this.$attributes = {}
    this.$original = {}
    Model.bootRelationAccessors(this.constructor as ModelStatic)
    // Constructor fill respects mass-assignment.
    this.fill(attributes)
  }

  // --- Hydration -----------------------------------------------------------

  /**
   * Build a model from a raw database row: bypass mass-assignment, mark it as existing, and treat
   * the row as the clean baseline.
   */
  static hydrate<M extends Model>(this: ModelStatic<M>, attributes: Row): M {
    const model = new this()
    model.setRawAttributes(attributes, true)
    return model
  }

  /** Replace the attribute bag wholesale; optionally sync the clean baseline (`exists=true`). */
  setRawAttributes(attributes: Row, sync = false): this {
    // Mutate in place so the `readonly` bag identity is preserved. Real `delete` (not `= undefined`)
    // is required so cleared keys vanish from `Object.keys`/serialization.
    for (const key of Object.keys(this.$attributes)) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- clearing the attribute record in place; undefined would leak into Object.keys/toJSON
      delete this.$attributes[key]
    }
    Object.assign(this.$attributes, attributes)
    if (sync) this.syncOriginal()
    return this
  }

  /** Snapshot the current attributes as the clean baseline and mark the row as existing. */
  syncOriginal(): this {
    this.$original = { ...this.$attributes }
    this.$exists = true
    return this
  }

  // --- Attributes ----------------------------------------------------------

  /**
   * Read an attribute. Resolution order: a
   * `get<Name>Attribute()` accessor wins, then a declared cast, then the raw stored value. A model
   * with no accessor and no cast for the key returns the raw value untouched.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- caller-supplied return type, e.g. getAttribute<Date>('x'); public API
  getAttribute<T = unknown>(key: string): T {
    const accessor = accessorName(key)
    const fn = (this as unknown as Record<string, unknown>)[accessor]
    if (typeof fn === 'function') {
      return (fn as () => unknown).call(this) as T
    }
    const value = this.$attributes[key]
    const cast = (this.constructor as ModelStatic).casts[key]
    if (cast === undefined) return value as T
    return castGet(cast, value, this) as T
  }

  /**
   * Write an attribute. A `set<Name>Attribute(value)` mutator runs first and the value it returns
   * is what gets stored (a mutator that returns `undefined` stores nothing, so it can write other
   * attributes itself); then the cast's `set` side makes the stored value DB-shaped.
   */
  setAttribute(key: string, value: unknown): this {
    const mutator = (this as unknown as Record<string, unknown>)[mutatorName(key)]
    if (typeof mutator === 'function') {
      value = (mutator as (value: unknown) => unknown).call(this, value)
      if (value === undefined) return this
    }
    const cast = (this.constructor as ModelStatic).casts[key]
    this.$attributes[key] = cast === undefined ? value : castSet(cast, value, this)
    return this
  }

  /** The raw (uncast) stored value for a column. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- caller-supplied return type; public API
  getRawAttribute<T = unknown>(key: string): T {
    return this.$attributes[key] as T
  }

  /** The primary-key value. */
  getKey(): unknown {
    return this.$attributes[(this.constructor as ModelStatic).primaryKey]
  }

  /** Whether this instance corresponds to a persisted row. */
  get exists(): boolean {
    return this.$exists
  }

  // --- Mass assignment -----------------------------------------------------

  /** Whether a column may be mass-assigned. */
  isFillable(key: string): boolean {
    const klass = this.constructor as ModelStatic
    if (klass.fillable.length > 0) return klass.fillable.includes(key)
    // Guarded mode: `['*']` guards everything; otherwise guard only the listed columns.
    if (klass.guarded.includes('*')) return false
    return !klass.guarded.includes(key)
  }

  /** Mass-assign the fillable subset of `attributes`. */
  fill(attributes: Row): this {
    for (const [key, value] of Object.entries(attributes)) {
      if (this.isFillable(key)) this.setAttribute(key, value)
    }
    return this
  }

  /** Mass-assign every attribute, bypassing the guard. */
  forceFill(attributes: Row): this {
    for (const [key, value] of Object.entries(attributes)) {
      this.setAttribute(key, value)
    }
    return this
  }

  // --- Dirty tracking ------------------------------------------------------

  /** Whether the attribute differs from its clean baseline. */
  isDirty(key?: string): boolean {
    if (key !== undefined) return !sameValue(this.$attributes[key], this.$original[key])
    return Object.keys(this.getDirty()).length > 0
  }

  /** The attributes changed since the last sync. */
  getDirty(): Row {
    const dirty: Row = {}
    for (const [key, value] of Object.entries(this.$attributes)) {
      if (!sameValue(value, this.$original[key])) dirty[key] = value
    }
    return dirty
  }

  // --- Query entry points --------------------------------------------------

  /** The relationship-layer query builder over the {@link DataSource} (unchanged behaviour). */
  static query<M extends Model>(
    this: (new (attributes?: Row) => M) & { table: string; dataSource: DataSource },
  ): QueryBuilder<M> {
    const klass = this as unknown as ModelStatic<M>
    return new QueryBuilder<M>(klass, dataSourceFor(klass))
  }

  /** The active-record builder over the {@link Connection} - hydrates models. */
  static newQuery<M extends Model>(this: ModelStatic<M>): ModelBuilder<M> {
    return new ModelBuilder<M>(this, requireConnection(this).table(this.table))
  }

  /** Start a constrained active-record query. */
  static where<M extends Model>(
    this: ModelStatic<M>,
    column: string,
    operatorOrValue?: Binding,
    value?: Binding,
  ): ModelBuilder<M> {
    const builder = this.newQuery()
    return builder.where(column, operatorOrValue, value)
  }

  /** Begin a query with a named local scope applied. */
  static scope<M extends Model>(
    this: ModelStatic<M>,
    name: string,
    ...args: unknown[]
  ): ModelBuilder<M> {
    return this.newQuery().scope(name, ...args)
  }

  /** Begin a query that includes soft-deleted rows. */
  static withTrashed<M extends Model>(this: ModelStatic<M>): ModelBuilder<M> {
    return this.newQuery().withTrashed()
  }

  /** Begin a query restricted to soft-deleted rows. */
  static onlyTrashed<M extends Model>(this: ModelStatic<M>): ModelBuilder<M> {
    return this.newQuery().onlyTrashed()
  }

  // --- Active-record finders -----------------------------------------------

  /** All rows as hydrated models. */
  static async all<M extends Model>(this: ModelStatic<M>): Promise<M[]> {
    return this.newQuery().get()
  }

  /** The first row as a hydrated model, or `null`. */
  static async first<M extends Model>(this: ModelStatic<M>): Promise<M | null> {
    return this.newQuery().first()
  }

  /** The first row as a hydrated model, or throws {@link ModelNotFoundError}. */
  static async firstOrFail<M extends Model>(this: ModelStatic<M>): Promise<M> {
    return this.newQuery().firstOrFail()
  }

  /** One page of models with the grand total (see `ModelBuilder.paginate`). */
  static async paginate<M extends Model>(
    this: ModelStatic<M>,
    page = 1,
    perPage = 15,
    options: PaginatorOptions = {},
  ): Promise<LengthAwarePaginator<M>> {
    return this.newQuery().paginate(page, perPage, options)
  }

  /** One page of models without a total (see `ModelBuilder.simplePaginate`). */
  static async simplePaginate<M extends Model>(
    this: ModelStatic<M>,
    page = 1,
    perPage = 15,
    options: PaginatorOptions = {},
  ): Promise<Paginator<M>> {
    return this.newQuery().simplePaginate(page, perPage, options)
  }

  /** Find a model by primary key, or `null`. */
  static async find<M extends Model>(this: ModelStatic<M>, id: unknown): Promise<M | null> {
    return this.newQuery()
      .where(this.primaryKey, id as never)
      .first()
  }

  /** Find a model by primary key or throw {@link ModelNotFoundError}. */
  static async findOrFail<M extends Model>(this: ModelStatic<M>, id: unknown): Promise<M> {
    const model = await this.find(id)
    if (model === null) throw new ModelNotFoundError(this.name, id)
    return model
  }

  /** Create, fill, and persist a new model in one call. */
  static async create<M extends Model>(this: ModelStatic<M>, attributes: Row): Promise<M> {
    const model = new this()
    model.fill(attributes)
    await model.save()
    return model
  }

  /** A new (unsaved) instance, mass-assigning `attributes`. */
  static newInstance<M extends Model>(this: ModelStatic<M>, attributes: Row = {}): M {
    return new this(attributes)
  }

  /**
   * The first model matching `attributes`, or a **new unsaved** instance filled with
   * `attributes` + `values`. The result is not persisted.
   */
  static async firstOrNew<M extends Model>(
    this: ModelStatic<M>,
    attributes: Row,
    values: Row = {},
  ): Promise<M> {
    return this.newQuery().firstOrNew(attributes, values)
  }

  /**
   * The first model matching `attributes`, or one **created and persisted** from
   * `attributes` + `values`.
   */
  static async firstOrCreate<M extends Model>(
    this: ModelStatic<M>,
    attributes: Row,
    values: Row = {},
  ): Promise<M> {
    return this.newQuery().firstOrCreate(attributes, values)
  }

  /**
   * Update the first model matching `attributes` with `values`, or create and persist a new one
   * from `attributes` + `values`.
   */
  static async updateOrCreate<M extends Model>(
    this: ModelStatic<M>,
    attributes: Row,
    values: Row = {},
  ): Promise<M> {
    return this.newQuery().updateOrCreate(attributes, values)
  }

  /**
   * Bulk insert `rows`, updating existing ones on a unique-constraint conflict on `uniqueBy`. `update` (when omitted) defaults to every inserted column not in
   * `uniqueBy`. When timestamps are enabled, `created_at`/`updated_at` are stamped on every row and
   * `updated_at` is added to the updated columns. Returns the affected-row count.
   */
  static async upsert<M extends Model>(
    this: ModelStatic<M>,
    rows: Row[],
    uniqueBy: string | readonly string[],
    update?: readonly string[],
  ): Promise<number> {
    if (rows.length === 0) return 0
    const connection = requireConnection(this)
    let payload = rows
    let updateColumns = update

    if (this.timestamps) {
      const now = this.now().toISOString()
      payload = rows.map((row) => ({
        [this.createdAtColumn]: now,
        [this.updatedAtColumn]: now,
        ...row,
      }))
      // Refresh updated_at on conflict; only when caller pinned an explicit column list.
      if (update !== undefined && !update.includes(this.updatedAtColumn)) {
        updateColumns = [...update, this.updatedAtColumn]
      }
    }

    return connection.table(this.table).upsert(payload, uniqueBy, updateColumns)
  }

  // --- Chunking / streaming ------------------------------------------------

  /** Page through every row in blocks of `size`, invoking `fn` per chunk. */
  static async chunk<M extends Model>(
    this: ModelStatic<M>,
    size: number,
    fn: (models: M[]) => unknown,
  ): Promise<boolean> {
    return this.newQuery().chunk(size, fn)
  }

  /** Run `fn` for every row across the whole table, paged under the hood. */
  static async each<M extends Model>(
    this: ModelStatic<M>,
    fn: (model: M, index: number) => unknown,
    size = 1000,
  ): Promise<boolean> {
    return this.newQuery().each(fn, size)
  }

  /** Stream every row one model at a time as an async iterable. */
  static cursor<M extends Model>(this: ModelStatic<M>, chunkSize = 1000): AsyncIterableIterator<M> {
    return this.newQuery().cursor(chunkSize)
  }

  /** Alias of {@link cursor}: a chunked async stream of every row. */
  static lazy<M extends Model>(this: ModelStatic<M>, chunkSize = 1000): AsyncIterableIterator<M> {
    return this.newQuery().lazy(chunkSize)
  }

  // --- Pruning -------------------------------------------------------------

  /**
   * A query for the records eligible for pruning. The base
   * implementation matches nothing; override it on a model - e.g. return
   * `this.newQuery().where('expires_at', '<', cutoff)` - to make `pruneAll` remove stale rows.
   * The return type is `ModelBuilder<Model>` (not `<M>`) so subclasses can
   * `static override prunable(): ModelBuilder<Model>` cleanly.
   */
  static prunable<M extends Model>(this: ModelStatic<M>): ModelBuilder<Model> {
    return this.newQuery().whereRaw('1 = 0')
  }

  /**
   * Delete the {@link prunable} records in blocks of `chunkSize`, returning the number pruned. Each model is deleted individually so soft-deletes and
   * model events still fire. Pages from the front, since deletes shrink the result set.
   */
  static async pruneAll<M extends Model>(this: ModelStatic<M>, chunkSize = 1000): Promise<number> {
    let pruned = 0
    for (;;) {
      const models = await this.prunable().limit(chunkSize).get()
      if (models.length === 0) break
      for (const model of models) {
        await model.delete()
        pruned += 1
      }
      if (models.length < chunkSize) break
    }
    return pruned
  }

  // --- Events --------------------------------------------------------------

  /** Register a lifecycle listener for this model class. */
  static on<M extends Model>(
    this: ModelStatic<M>,
    event: ModelEvent,
    listener: ModelEventListener<M>,
  ): void {
    let map = modelListeners.get(this)
    if (map === undefined) {
      map = new Map()
      modelListeners.set(this, map)
    }
    const list = map.get(event) ?? []
    list.push(listener as ModelEventListener)
    map.set(event, list)
  }

  /** Register an observer whose methods map to lifecycle events. */
  static observe<M extends Model>(this: ModelStatic<M>, observer: ModelObserver<M>): void {
    for (const event of MODEL_EVENTS) {
      const listener = observer[event]
      if (listener !== undefined) this.on(event, listener)
    }
  }

  /** Remove every listener registered on this exact class (listeners on a parent class stay). */
  static flushEventListeners(): void {
    modelListeners.delete(this)
  }

  /** Fire a lifecycle event; when `halt`, a listener returning `false` cancels (returns `false`). */
  private async fireModelEvent(event: ModelEvent, halt: boolean): Promise<boolean> {
    // Listeners registered on a parent class apply to its subclasses, so walk the chain from the
    // base class down and run each level's listeners in registration order.
    const chain: object[] = []
    for (
      let klass: object | null = this.constructor;
      klass !== null && klass !== Function.prototype;
      klass = Object.getPrototypeOf(klass) as object | null
    ) {
      chain.unshift(klass)
    }
    for (const klass of chain) {
      const list = modelListeners.get(klass)?.get(event)
      if (list === undefined) continue
      for (const listener of list) {
        const result = await listener(this)
        if (halt && result === false) return false
      }
    }
    return true
  }

  // --- Persistence ---------------------------------------------------------

  /**
   * Persist the model: INSERT when it does not yet exist, otherwise UPDATE only the dirty columns
   * by primary key. Maintains timestamps and resyncs the clean baseline.
   */
  async save(): Promise<this> {
    const klass = this.constructor as ModelStatic
    const connection = requireConnection(klass)

    if (!(await this.fireModelEvent('saving', true))) return this

    if (this.$exists) {
      // A clean model writes nothing, so it announces no update either (`saving`/`saved` still fire).
      if (this.isDirty()) {
        if (!(await this.fireModelEvent('updating', true))) return this
        await this.performUpdate(klass, connection)
        await this.fireModelEvent('updated', false)
      }
    } else {
      if (!(await this.fireModelEvent('creating', true))) return this
      await this.performInsert(klass, connection)
      await this.fireModelEvent('created', false)
    }

    this.syncOriginal()
    await this.fireModelEvent('saved', false)
    return this
  }

  private async performInsert(klass: ModelStatic, connection: Connection): Promise<void> {
    if (klass.timestamps) {
      const now = klass.now().toISOString()
      if (this.$attributes[klass.createdAtColumn] === undefined) {
        this.$attributes[klass.createdAtColumn] = now
      }
      if (this.$attributes[klass.updatedAtColumn] === undefined) {
        this.$attributes[klass.updatedAtColumn] = now
      }
    }

    const table = connection.table(klass.table)
    const id = await table.insertGetId({ ...this.$attributes })
    // Adopt the auto-increment id only when the key was not explicitly set.
    if (this.$attributes[klass.primaryKey] === undefined) {
      this.$attributes[klass.primaryKey] = typeof id === 'bigint' ? Number(id) : id
    }
    this.$exists = true
  }

  private async performUpdate(klass: ModelStatic, connection: Connection): Promise<void> {
    if (klass.timestamps && this.isDirty()) {
      this.$attributes[klass.updatedAtColumn] = klass.now().toISOString()
    }
    const dirty = this.getDirty()
    if (Object.keys(dirty).length === 0) return
    await connection
      .table(klass.table)
      .where(klass.primaryKey, '=', this.getKey() as never)
      .update({ ...dirty })
  }

  /** Fill the model from `attributes` and persist it. */
  async update(attributes: Row): Promise<this> {
    this.fill(attributes)
    return this.save()
  }

  /**
   * Delete the model: a soft delete (UPDATE `deleted_at`) when `softDeletes` is on, otherwise a
   * hard DELETE by primary key.
   */
  async delete(): Promise<boolean> {
    const klass = this.constructor as ModelStatic
    const connection = requireConnection(klass)
    if (!this.$exists) return false
    if (!(await this.fireModelEvent('deleting', true))) return false

    let result: boolean
    if (klass.softDeletes) {
      const now = klass.now().toISOString()
      this.$attributes[klass.deletedAtColumn] = now
      await connection
        .table(klass.table)
        .where(klass.primaryKey, '=', this.getKey() as never)
        .update({ [klass.deletedAtColumn]: now })
      this.syncOriginal()
      result = true
    } else {
      const affected = await connection
        .table(klass.table)
        .where(klass.primaryKey, '=', this.getKey() as never)
        .delete()
      this.$exists = false
      result = affected > 0
    }

    await this.fireModelEvent('deleted', false)
    return result
  }

  /** Force a hard DELETE even when soft deletes are enabled. */
  async forceDelete(): Promise<boolean> {
    const klass = this.constructor as ModelStatic
    const connection = requireConnection(klass)
    if (!this.$exists) return false
    if (!(await this.fireModelEvent('forceDeleting', true))) return false
    if (!(await this.fireModelEvent('deleting', true))) return false
    const affected = await connection
      .table(klass.table)
      .where(klass.primaryKey, '=', this.getKey() as never)
      .delete()
    this.$exists = false
    await this.fireModelEvent('deleted', false)
    await this.fireModelEvent('forceDeleted', false)
    return affected > 0
  }

  // --- Soft deletes --------------------------------------------------------

  /** Whether this model has been soft-deleted. */
  trashed(): boolean {
    const klass = this.constructor as ModelStatic
    if (!klass.softDeletes) return false
    const value = this.$attributes[klass.deletedAtColumn]
    return value !== null && value !== undefined
  }

  /** Restore a soft-deleted model by clearing `deleted_at`. */
  async restore(): Promise<this> {
    const klass = this.constructor as ModelStatic
    if (!klass.softDeletes) return this
    const connection = requireConnection(klass)
    if (!(await this.fireModelEvent('restoring', true))) return this
    this.$attributes[klass.deletedAtColumn] = null
    await connection
      .table(klass.table)
      .where(klass.primaryKey, '=', this.getKey() as never)
      .update({ [klass.deletedAtColumn]: null })
    this.syncOriginal()
    await this.fireModelEvent('restored', false)
    return this
  }

  // --- Reloading -----------------------------------------------------------

  /** A fresh copy of this model reloaded from the database. */
  async fresh(): Promise<this | null> {
    const klass = this.constructor as ModelStatic
    if (!this.$exists) return null
    const builder = klass.newQuery().withTrashed()
    const fresh = await builder.where(klass.primaryKey, this.getKey() as never).first()
    return fresh as this | null
  }

  /** Reload this model's attributes in place from the database. */
  async refresh(): Promise<this> {
    const fresh = await this.fresh()
    if (fresh === null) return this
    this.setRawAttributes({ ...fresh.$attributes }, true)
    this.$relations.clear()
    return this
  }

  /**
   * A new, unsaved copy of this model - every attribute except the primary key, the timestamps, and
   * anything in `except`. The clone does not exist yet, so a `save()`
   * inserts a fresh row.
   */
  replicate(except: string[] = []): this {
    const klass = this.constructor as ModelStatic
    const skip = new Set([
      klass.primaryKey,
      klass.createdAtColumn,
      klass.updatedAtColumn,
      ...except,
    ])
    const attributes: Row = {}
    for (const [key, value] of Object.entries(this.$attributes)) {
      if (!skip.has(key)) attributes[key] = value
    }
    const clone = new (this.constructor as new () => this)()
    clone.setRawAttributes(attributes)
    return clone
  }

  /**
   * Bump only `updated_at` and persist it. A no-op returning `false` when
   * timestamps are disabled or the model does not yet exist.
   */
  async touch(): Promise<boolean> {
    const klass = this.constructor as ModelStatic
    if (!klass.timestamps || !this.$exists) return false
    const previous = this.$attributes[klass.updatedAtColumn]
    const now = klass.now().toISOString()
    // The timestamp is dirty while `updating` runs, like any other update.
    this.$attributes[klass.updatedAtColumn] = now
    if (!(await this.fireModelEvent('updating', true))) {
      this.$attributes[klass.updatedAtColumn] = previous
      return false
    }
    await requireConnection(klass)
      .table(klass.table)
      .where(klass.primaryKey, '=', this.getKey() as never)
      .update({ [klass.updatedAtColumn]: this.$attributes[klass.updatedAtColumn] })
    this.$original[klass.updatedAtColumn] = this.$attributes[klass.updatedAtColumn]
    await this.fireModelEvent('updated', false)
    return true
  }

  // --- Relation definitions (called inside `static relations` factories) ---

  hasMany(related: ModelStatic, foreignKey: string, localKey = 'id'): HasMany {
    return new HasMany(this, related, foreignKey, localKey)
  }

  hasOne(related: ModelStatic, foreignKey: string, localKey = 'id'): HasOne {
    return new HasOne(this, related, foreignKey, localKey)
  }

  belongsTo(related: ModelStatic, foreignKey: string, ownerKey = 'id'): BelongsTo {
    return new BelongsTo(this, related, foreignKey, ownerKey)
  }

  /** Many-to-many through a pivot table. */
  belongsToMany(
    related: ModelStatic,
    pivotTable: string,
    foreignPivotKey: string,
    relatedPivotKey: string,
    parentKey = 'id',
    relatedKey = 'id',
  ): BelongsToMany {
    return new BelongsToMany(
      this,
      related,
      pivotTable,
      foreignPivotKey,
      relatedPivotKey,
      parentKey,
      relatedKey,
    )
  }

  /** Polymorphic one-to-many: children carry `${name}_id` + `${name}_type`. */
  morphMany(related: ModelStatic, name: string, localKey = 'id'): MorphMany {
    return new MorphMany(this, related, `${name}_type`, `${name}_id`, this.morphClass(), localKey)
  }

  /** Polymorphic one-to-one. */
  morphOne(related: ModelStatic, name: string, localKey = 'id'): MorphOne {
    return new MorphOne(this, related, `${name}_type`, `${name}_id`, this.morphClass(), localKey)
  }

  /** Polymorphic child → parent; pass a morph map (type → model), since JS lacks class-name reflection. */
  morphTo(name: string, morphMap: Record<string, ModelStatic>, ownerKey = 'id'): MorphTo {
    return new MorphTo(this, `${name}_type`, `${name}_id`, morphMap, ownerKey)
  }

  /** Many related reached through an intermediate model. */
  hasManyThrough(
    related: ModelStatic,
    through: ModelStatic,
    firstKey: string,
    secondKey: string,
    localKey = 'id',
    secondLocalKey = 'id',
  ): HasManyThrough {
    return new HasManyThrough(this, related, through, firstKey, secondKey, localKey, secondLocalKey)
  }

  /** One related reached through an intermediate model. */
  hasOneThrough(
    related: ModelStatic,
    through: ModelStatic,
    firstKey: string,
    secondKey: string,
    localKey = 'id',
    secondLocalKey = 'id',
  ): HasOneThrough {
    return new HasOneThrough(this, related, through, firstKey, secondKey, localKey, secondLocalKey)
  }

  /**
   * Polymorphic many-to-many where the parent is the morphable side.
   * `name` is the morph name (e.g. `taggable`): the pivot defaults to `${name}s`, with the parent on
   * `${name}_id`/`${name}_type` and the related on `relatedPivotKey` (e.g. `tag_id`).
   */
  morphToMany(
    related: ModelStatic,
    name: string,
    relatedPivotKey: string,
    pivotTable = `${name}s`,
    parentKey = 'id',
    relatedKey = 'id',
  ): MorphToMany {
    return new MorphToMany(
      this,
      related,
      pivotTable,
      `${name}_id`,
      relatedPivotKey,
      parentKey,
      relatedKey,
      `${name}_type`,
      this.morphClass(),
    )
  }

  /**
   * The inverse polymorphic many-to-many: the parent is reached *by*
   * the morphable side. `relatedPivotKey` is the parent's pivot column (e.g. `tag_id`); the related
   * (morphable) side uses `${name}_id`/`${name}_type`, scoped to `related`'s morph class.
   */
  morphedByMany(
    related: ModelStatic,
    name: string,
    relatedPivotKey: string,
    pivotTable = `${name}s`,
    parentKey = 'id',
    relatedKey = 'id',
  ): MorphToMany {
    return new MorphToMany(
      this,
      related,
      pivotTable,
      relatedPivotKey,
      `${name}_id`,
      parentKey,
      relatedKey,
      `${name}_type`,
      related.name,
    )
  }

  /** The polymorphic type string stored in `*_type` columns (the class name by default). */
  morphClass(): string {
    return this.constructor.name
  }

  // --- Relation access -----------------------------------------------------

  /** A constrained query for this model's relation - `user.related('posts').where(...).get()`. */
  related(name: string): QueryBuilder<Model> {
    return resolveRelation(this, name).toQuery()
  }

  /**
   * The relation *instance* for `name`, for mutation:
   * `await user.relation('roles')` then `.attach(id)`, or `comment.relation('post').associate(post)`.
   * Cast to the concrete relation for its mutation API (e.g. `as BelongsToMany`).
   */
  relation(name: string): Relation {
    return resolveRelation(this, name)
  }

  /** Lazy-eager load: fetch the named relation(s) onto this model (batched, nested/constrained). */
  async load(...specs: EagerLoadSpec[]): Promise<this> {
    await eagerLoad([this], specs)
    return this
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- caller-supplied return type for typed relation getters, e.g. getRelation<Post[]>(); public API
  getRelation<T = unknown>(name: string): T {
    if (!this.$relations.has(name)) {
      throw new RelationNotLoadedError(name, (this.constructor as ModelStatic).name)
    }
    return this.$relations.get(name) as T
  }

  setRelation(name: string, value: unknown): this {
    this.$relations.set(name, value)
    return this
  }

  /** Remove a loaded relation. */
  unsetRelation(name: string): this {
    this.$relations.delete(name)
    return this
  }

  relationLoaded(name: string): boolean {
    return this.$relations.has(name)
  }

  // --- Serialization -------------------------------------------------------

  /**
   * Attributes as plain JSON, honouring `hidden`/`visible`/`appends` (and {@link makeHidden}/
   * {@link makeVisible}), plus any *loaded* relations. Every stored column goes through its
   * `get<Name>Attribute` accessor and cast when it has one; a column with neither is emitted raw.
   * A loaded relation is skipped when its name is hidden; each related model is serialized with its
   * own `hidden`/`visible`/`appends`.
   */
  toJSON(): Row {
    const out: Row = {}
    const klass = this.constructor as ModelStatic

    for (const key of Object.keys(this.$attributes)) {
      if (!this.isVisible(key, klass)) continue
      out[key] = this.hasAccessorOrCast(key, klass)
        ? this.serializeValue(this.getAttribute(key))
        : this.$attributes[key]
    }

    for (const name of klass.appends) {
      if (!this.isVisible(name, klass)) continue
      out[name] = this.serializeValue(this.getAttribute(name))
    }

    for (const [name, value] of this.$relations) {
      if (this.isRelationHidden(name, klass)) continue
      out[name] = serializeRelation(value)
    }
    return out
  }

  /** Alias for {@link toJSON}. */
  toObject(): Row {
    return this.toJSON()
  }

  /** Alias for {@link toJSON}. */
  toArray(): Row {
    return this.toJSON()
  }

  /** Hide attributes (or loaded relation names) from this instance's serialization only. */
  makeHidden(...keys: (string | string[])[]): this {
    for (const key of keys.flat()) {
      this.$madeVisible.delete(key)
      this.$madeHidden.add(key)
    }
    return this
  }

  /** Show attributes that the class hides (or that a `visible` allow-list omits), on this instance only. */
  makeVisible(...keys: (string | string[])[]): this {
    for (const key of keys.flat()) {
      this.$madeHidden.delete(key)
      this.$madeVisible.add(key)
    }
    return this
  }

  /** Whether `key` has an accessor method or a declared cast. */
  private hasAccessorOrCast(key: string, klass: ModelStatic): boolean {
    return (
      typeof (this as unknown as Record<string, unknown>)[accessorName(key)] === 'function' ||
      klass.casts[key] !== undefined
    )
  }

  /** Whether a key survives the `hidden`/`visible` filters and the per-instance overrides. */
  private isVisible(key: string, klass: ModelStatic): boolean {
    if (this.$madeHidden.has(key)) return false
    if (this.$madeVisible.has(key)) return true
    if (klass.visible.length > 0) return klass.visible.includes(key)
    if (klass.hidden.length > 0) return !klass.hidden.includes(key)
    return true
  }

  /**
   * Whether a loaded relation is left out of the output. Only hiding applies to relation names
   * (`hidden`, {@link makeHidden}); a `visible` allow-list lists columns, so it does not drop
   * relations.
   */
  private isRelationHidden(name: string, klass: ModelStatic): boolean {
    if (this.$madeHidden.has(name)) return true
    if (this.$madeVisible.has(name)) return false
    return klass.visible.length === 0 && klass.hidden.includes(name)
  }

  /** Serialize cast values for JSON (Dates → ISO strings); pass everything else through. */
  private serializeValue(value: unknown): unknown {
    if (value instanceof Date) return value.toISOString()
    return value
  }

  /**
   * Install, once per model class, a getter for each declared relation name so `user.posts`
   * returns the loaded value (or throws via {@link getRelation}). The bare name is reserved for
   * loaded data; the relation *definition* lives in `static relations`.
   */
  private static bootRelationAccessors(klass: ModelStatic): void {
    if (booted.has(klass)) return
    booted.add(klass)
    for (const name of Object.keys(klass.relations)) {
      if (Object.getOwnPropertyDescriptor(klass.prototype, name)) continue
      Object.defineProperty(klass.prototype, name, {
        configurable: true,
        get(this: Model): unknown {
          return this.getRelation(name)
        },
      })
    }
  }
}

/** Resolve the model's connection or throw a clear, actionable error. */
function requireConnection(klass: ModelStatic): Connection {
  if (!klass.connection) {
    throw new Error(
      `Model [${klass.name}] has no connection. Set \`static connection\` to a @plinthjs/database Connection before using CRUD.`,
    )
  }
  return klass.connection
}

function serializeRelation(value: unknown): unknown {
  if (value === null || value === undefined) return value
  if (value instanceof Model) return value.toJSON()
  if (Array.isArray(value)) return value.map((item: unknown) => serializeRelation(item))
  return value
}

/** Map an attribute name to its accessor method: `full_name` → `getFullNameAttribute`. */
function accessorName(key: string): string {
  return `get${studlyAttribute(key)}Attribute`
}

function studlyAttribute(key: string): string {
  return key
    .split(/[_\s-]+/)
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : ''))
    .join('')
}

/** Map an attribute name to its mutator method: `full_name` → `setFullNameAttribute`. */
function mutatorName(key: string): string {
  return `set${studlyAttribute(key)}Attribute`
}

/** Dirty-comparison: identical primitives, or structurally-equal JSON-serialisable values. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b)
  }
  return false
}

export { ModelNotFoundError } from './errors'
export { type CastType, type Cast } from './casts'
export { resolveRelation } from './resolve-relation'
