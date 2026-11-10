/**
 * `Model` — the Eloquent-equivalent active record (`Illuminate\Database\Eloquent\Model`).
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
 *    - access:      `user.posts` — populated only after loading; **throws if not loaded**.
 *
 * 2. **Active record (Tier 2).** Mass assignment, attribute casting, timestamps, soft deletes,
 *    dirty-tracked CRUD, scopes, and serialization, persisting through a `@plinthjs/database`
 *    {@link Connection} via the {@link EloquentBuilder}.
 *
 * The two layers are kept independent on purpose: `Model.query()` still returns the relationship
 * {@link QueryBuilder} over the `DataSource`; `Model.newQuery()` returns the {@link EloquentBuilder}
 * over the `Connection`. A model with no casts/hidden/visible/appends behaves exactly as the
 * relationship prototype did.
 */
import { castGet, castSet } from './casts'
import { EloquentBuilder } from './eloquent'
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
import { resolveRelation } from './resolve-relation'

import type { CastType } from './casts'
import type { DataSource } from './data-source'
import type { GlobalScope, LocalScope } from './eloquent'
import type { EagerLoadSpec } from './query-builder'
import type { Relation } from './relations'
import type { Binding, Connection, Row } from '@plinthjs/database'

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
  newQuery(): EloquentBuilder<M>
  where(column: string, operatorOrValue?: Binding, value?: Binding): EloquentBuilder<M>
  scope(name: string, ...args: unknown[]): EloquentBuilder<M>
  withTrashed(): EloquentBuilder<M>
  onlyTrashed(): EloquentBuilder<M>
  all(): Promise<M[]>
  first(): Promise<M | null>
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
  prunable(): EloquentBuilder<Model>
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

/** Thrown by `findOrFail`/`firstOrFail` when no matching row exists (the Laravel exception). */
export class ModelNotFoundError extends Error {
  constructor(model: string, id?: unknown) {
    super(
      id === undefined
        ? `No query results for model [${model}].`
        : `No query results for model [${model}] ${stringifyKey(id)}.`,
    )
    this.name = 'ModelNotFoundError'
  }
}

/** The lifecycle events a {@link Model} fires around persistence (the Laravel model events). */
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

/** A lifecycle listener; returning `false` from a "…ing" event cancels the operation. */
export type ModelEventListener<M extends Model = Model> = (model: M) => unknown

/** A grouped set of listeners, keyed by event (the Laravel observer class). */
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
]

/** Per-model-class listeners, keyed by the concrete model constructor. */
const modelListeners = new WeakMap<object, Map<ModelEvent, ModelEventListener[]>>()

const booted = new WeakSet()

export abstract class Model {
  static table = ''
  static primaryKey = 'id'
  // Set globally for the relationship prototype; swapped per-test in CRUD specs.
  static dataSource: DataSource
  /** The `@plinthjs/database` connection CRUD persists through (the Laravel default connection). */
  static connection: Connection | undefined
  /** Relation factories, keyed by name. The bare name (`posts`) is the loaded-data property. */
  static relations: Record<string, (model: Model) => Relation> = {}

  /** Attribute casts, keyed by column (the Laravel `$casts`). Empty ⇒ raw pass-through. */
  static casts: Record<string, CastType> = {}
  /** Mass-assignable columns; when non-empty it is an allow-list (the Laravel `$fillable`). */
  static fillable: string[] = []
  /** Mass-guarded columns used when `fillable` is empty (the Laravel `$guarded`). */
  static guarded: string[] = ['*']
  /** Columns hidden from serialization (the Laravel `$hidden`). */
  static hidden: string[] = []
  /** Columns shown in serialization; when non-empty it wins over `hidden` (the Laravel `$visible`). */
  static visible: string[] = []
  /** Computed accessors appended to serialization (the Laravel `$appends`). */
  static appends: string[] = []

  /** Whether to maintain `created_at`/`updated_at` on writes (the Laravel `$timestamps`). */
  static timestamps = true
  static createdAtColumn = 'created_at'
  static updatedAtColumn = 'updated_at'

  /** Opt-in soft deletes: `delete()` sets `deleted_at` instead of removing the row. */
  static softDeletes = false
  static deletedAtColumn = 'deleted_at'

  /** Injectable clock; default returns the current system time. Tests override for determinism. */
  static now: () => Date = () => new Date()

  /** Global scopes applied to every {@link EloquentBuilder} (SoftDeletes registers one). */
  static globalScopes: GlobalScope[] = []
  /** Named local scopes callable via `builder.scope(name)` (the Laravel `scopeFoo`). */
  static scopes: Record<string, LocalScope> = {}

  readonly $attributes: Row
  /** The clean snapshot since the last sync; drives dirty-tracking for partial UPDATEs. */
  private $original: Row
  /** Whether this instance corresponds to a row that exists in the database. */
  private $exists = false
  private readonly $relations = new Map<string, unknown>()

  constructor(attributes: Row = {}) {
    this.$attributes = {}
    this.$original = {}
    Model.bootRelationAccessors(this.constructor as ModelStatic)
    // Constructor fill respects mass-assignment, matching `new Model(attrs)` in Eloquent.
    this.fill(attributes)
  }

  // --- Hydration -----------------------------------------------------------

  /**
   * Build a model from a raw database row: bypass mass-assignment, mark it as existing, and treat
   * the row as the clean baseline (the Laravel `newFromBuilder` equivalent).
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
   * Read an attribute (the Laravel `getAttribute`). Resolution order mirrors Eloquent: a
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

  /** Write an attribute, applying the cast's `set` side so the stored value is DB-shaped. */
  setAttribute(key: string, value: unknown): this {
    const cast = (this.constructor as ModelStatic).casts[key]
    this.$attributes[key] = cast === undefined ? value : castSet(cast, value, this)
    return this
  }

  /** The raw (uncast) stored value for a column (the Laravel `getRawOriginal`/raw access). */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- caller-supplied return type; public API
  getRawAttribute<T = unknown>(key: string): T {
    return this.$attributes[key] as T
  }

  /** The primary-key value. */
  getKey(): unknown {
    return this.$attributes[(this.constructor as ModelStatic).primaryKey]
  }

  /** Whether this instance corresponds to a persisted row (the Laravel `$exists`). */
  get exists(): boolean {
    return this.$exists
  }

  // --- Mass assignment -----------------------------------------------------

  /** Whether a column may be mass-assigned (the Laravel `isFillable`). */
  isFillable(key: string): boolean {
    const klass = this.constructor as ModelStatic
    if (klass.fillable.length > 0) return klass.fillable.includes(key)
    // Guarded mode: `['*']` guards everything; otherwise guard only the listed columns.
    if (klass.guarded.includes('*')) return false
    return !klass.guarded.includes(key)
  }

  /** Mass-assign the fillable subset of `attributes` (the Laravel `fill`). */
  fill(attributes: Row): this {
    for (const [key, value] of Object.entries(attributes)) {
      if (this.isFillable(key)) this.setAttribute(key, value)
    }
    return this
  }

  /** Mass-assign every attribute, bypassing the guard (the Laravel `forceFill`). */
  forceFill(attributes: Row): this {
    for (const [key, value] of Object.entries(attributes)) {
      this.setAttribute(key, value)
    }
    return this
  }

  // --- Dirty tracking ------------------------------------------------------

  /** Whether the attribute differs from its clean baseline (the Laravel `isDirty` per-key). */
  isDirty(key?: string): boolean {
    if (key !== undefined) return !sameValue(this.$attributes[key], this.$original[key])
    return Object.keys(this.getDirty()).length > 0
  }

  /** The attributes changed since the last sync (the Laravel `getDirty`). */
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
    return new QueryBuilder<M>(this as unknown as ModelStatic<M>, this.dataSource)
  }

  /** The active-record builder over the {@link Connection} — hydrates models (the Laravel `newQuery`). */
  static newQuery<M extends Model>(this: ModelStatic<M>): EloquentBuilder<M> {
    return new EloquentBuilder<M>(this, requireConnection(this).table(this.table))
  }

  /** Start a constrained active-record query (the Laravel `Model::where`). */
  static where<M extends Model>(
    this: ModelStatic<M>,
    column: string,
    operatorOrValue?: Binding,
    value?: Binding,
  ): EloquentBuilder<M> {
    const builder = this.newQuery()
    return builder.where(column, operatorOrValue, value)
  }

  /** Begin a query with a named local scope applied (the Laravel `Model::scopeFoo`). */
  static scope<M extends Model>(
    this: ModelStatic<M>,
    name: string,
    ...args: unknown[]
  ): EloquentBuilder<M> {
    return this.newQuery().scope(name, ...args)
  }

  /** Begin a query that includes soft-deleted rows (the Laravel `withTrashed`). */
  static withTrashed<M extends Model>(this: ModelStatic<M>): EloquentBuilder<M> {
    return this.newQuery().withTrashed()
  }

  /** Begin a query restricted to soft-deleted rows (the Laravel `onlyTrashed`). */
  static onlyTrashed<M extends Model>(this: ModelStatic<M>): EloquentBuilder<M> {
    return this.newQuery().onlyTrashed()
  }

  // --- Active-record finders -----------------------------------------------

  /** All rows as hydrated models (the Laravel `Model::all`). */
  static async all<M extends Model>(this: ModelStatic<M>): Promise<M[]> {
    return this.newQuery().get()
  }

  /** The first row as a hydrated model, or `null` (the Laravel `Model::first`). */
  static async first<M extends Model>(this: ModelStatic<M>): Promise<M | null> {
    return this.newQuery().first()
  }

  /** Find a model by primary key, or `null` (the Laravel `Model::find`). */
  static async find<M extends Model>(this: ModelStatic<M>, id: unknown): Promise<M | null> {
    return this.newQuery()
      .where(this.primaryKey, id as never)
      .first()
  }

  /** Find a model by primary key or throw {@link ModelNotFoundError} (the Laravel `findOrFail`). */
  static async findOrFail<M extends Model>(this: ModelStatic<M>, id: unknown): Promise<M> {
    const model = await this.find(id)
    if (model === null) throw new ModelNotFoundError(this.name, id)
    return model
  }

  /** Create, fill, and persist a new model in one call (the Laravel `Model::create`). */
  static async create<M extends Model>(this: ModelStatic<M>, attributes: Row): Promise<M> {
    const model = new this()
    model.fill(attributes)
    await model.save()
    return model
  }

  /** A new (unsaved) instance, mass-assigning `attributes` (the Laravel `newInstance`). */
  static newInstance<M extends Model>(this: ModelStatic<M>, attributes: Row = {}): M {
    return new this(attributes)
  }

  /**
   * The first model matching `attributes`, or a **new unsaved** instance filled with
   * `attributes` + `values` (the Laravel `Model::firstOrNew`). The result is not persisted.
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
   * `attributes` + `values` (the Laravel `Model::firstOrCreate`).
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
   * from `attributes` + `values` (the Laravel `Model::updateOrCreate`).
   */
  static async updateOrCreate<M extends Model>(
    this: ModelStatic<M>,
    attributes: Row,
    values: Row = {},
  ): Promise<M> {
    return this.newQuery().updateOrCreate(attributes, values)
  }

  /**
   * Bulk insert `rows`, updating existing ones on a unique-constraint conflict on `uniqueBy`
   * (the Laravel `Model::upsert`). `update` (when omitted) defaults to every inserted column not in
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

  /** Page through every row in blocks of `size`, invoking `fn` per chunk (the Laravel `chunk`). */
  static async chunk<M extends Model>(
    this: ModelStatic<M>,
    size: number,
    fn: (models: M[]) => unknown,
  ): Promise<boolean> {
    return this.newQuery().chunk(size, fn)
  }

  /** Run `fn` for every row across the whole table, paged under the hood (the Laravel `each`). */
  static async each<M extends Model>(
    this: ModelStatic<M>,
    fn: (model: M, index: number) => unknown,
    size = 1000,
  ): Promise<boolean> {
    return this.newQuery().each(fn, size)
  }

  /** Stream every row one model at a time as an async iterable (the Laravel `cursor`). */
  static cursor<M extends Model>(this: ModelStatic<M>, chunkSize = 1000): AsyncIterableIterator<M> {
    return this.newQuery().cursor(chunkSize)
  }

  /** Alias of {@link cursor}: a chunked async stream of every row (the Laravel `lazy`). */
  static lazy<M extends Model>(this: ModelStatic<M>, chunkSize = 1000): AsyncIterableIterator<M> {
    return this.newQuery().lazy(chunkSize)
  }

  // --- Pruning -------------------------------------------------------------

  /**
   * A query for the records eligible for pruning (the Laravel `Prunable::prunable`). The base
   * implementation matches nothing; override it on a model — e.g. return
   * `this.newQuery().where('expires_at', '<', cutoff)` — to make `pruneAll` remove stale rows.
   * The return type is `EloquentBuilder<Model>` (not `<M>`) so subclasses can
   * `static override prunable(): EloquentBuilder<Model>` cleanly.
   */
  static prunable<M extends Model>(this: ModelStatic<M>): EloquentBuilder<Model> {
    return this.newQuery().whereRaw('1 = 0')
  }

  /**
   * Delete the {@link prunable} records in blocks of `chunkSize`, returning the number pruned (the
   * Laravel `php artisan model:prune` loop). Each model is deleted individually so soft-deletes and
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

  /** Register a lifecycle listener for this model class (the Laravel `Model::registerModelEvent`). */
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

  /** Register an observer whose methods map to lifecycle events (the Laravel `Model::observe`). */
  static observe<M extends Model>(this: ModelStatic<M>, observer: ModelObserver<M>): void {
    for (const event of MODEL_EVENTS) {
      const listener = observer[event]
      if (listener !== undefined) this.on(event, listener)
    }
  }

  /** Remove every registered listener for this model class (the Laravel `flushEventListeners`). */
  static flushEventListeners(): void {
    modelListeners.delete(this)
  }

  /** Fire a lifecycle event; when `halt`, a listener returning `false` cancels (returns `false`). */
  private async fireModelEvent(event: ModelEvent, halt: boolean): Promise<boolean> {
    const list = modelListeners.get(this.constructor)?.get(event)
    if (list === undefined) return true
    for (const listener of list) {
      const result = await listener(this)
      if (halt && result === false) return false
    }
    return true
  }

  // --- Persistence ---------------------------------------------------------

  /**
   * Persist the model: INSERT when it does not yet exist, otherwise UPDATE only the dirty columns
   * by primary key. Maintains timestamps and resyncs the clean baseline (the Laravel `save`).
   */
  async save(): Promise<this> {
    const klass = this.constructor as ModelStatic
    const connection = requireConnection(klass)

    if (!(await this.fireModelEvent('saving', true))) return this

    if (this.$exists) {
      if (!(await this.fireModelEvent('updating', true))) return this
      await this.performUpdate(klass, connection)
      await this.fireModelEvent('updated', false)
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

  /** Fill the model from `attributes` and persist it (the Laravel `update`). */
  async update(attributes: Row): Promise<this> {
    this.fill(attributes)
    return this.save()
  }

  /**
   * Delete the model: a soft delete (UPDATE `deleted_at`) when `softDeletes` is on, otherwise a
   * hard DELETE by primary key (the Laravel `delete`).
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

  /** Force a hard DELETE even when soft deletes are enabled (the Laravel `forceDelete`). */
  async forceDelete(): Promise<boolean> {
    const klass = this.constructor as ModelStatic
    const connection = requireConnection(klass)
    if (!this.$exists) return false
    const affected = await connection
      .table(klass.table)
      .where(klass.primaryKey, '=', this.getKey() as never)
      .delete()
    this.$exists = false
    return affected > 0
  }

  // --- Soft deletes --------------------------------------------------------

  /** Whether this model has been soft-deleted (the Laravel `trashed`). */
  trashed(): boolean {
    const klass = this.constructor as ModelStatic
    if (!klass.softDeletes) return false
    const value = this.$attributes[klass.deletedAtColumn]
    return value !== null && value !== undefined
  }

  /** Restore a soft-deleted model by clearing `deleted_at` (the Laravel `restore`). */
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

  /** A fresh copy of this model reloaded from the database (the Laravel `fresh`). */
  async fresh(): Promise<this | null> {
    const klass = this.constructor as ModelStatic
    if (!this.$exists) return null
    const builder = klass.newQuery().withTrashed()
    const fresh = await builder.where(klass.primaryKey, this.getKey() as never).first()
    return fresh as this | null
  }

  /** Reload this model's attributes in place from the database (the Laravel `refresh`). */
  async refresh(): Promise<this> {
    const fresh = await this.fresh()
    if (fresh === null) return this
    this.setRawAttributes({ ...fresh.$attributes }, true)
    this.$relations.clear()
    return this
  }

  /**
   * A new, unsaved copy of this model — every attribute except the primary key, the timestamps, and
   * anything in `except` (the Laravel `replicate`). The clone does not exist yet, so a `save()`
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
   * Bump only `updated_at` and persist it (the Laravel `touch`). A no-op returning `false` when
   * timestamps are disabled or the model does not yet exist.
   */
  async touch(): Promise<boolean> {
    const klass = this.constructor as ModelStatic
    if (!klass.timestamps || !this.$exists) return false
    const now = klass.now().toISOString()
    this.$attributes[klass.updatedAtColumn] = now
    await requireConnection(klass)
      .table(klass.table)
      .where(klass.primaryKey, '=', this.getKey() as never)
      .update({ [klass.updatedAtColumn]: now })
    this.syncOriginal()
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

  /** Many-to-many through a pivot table (the Laravel `belongsToMany`). */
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

  /** Polymorphic one-to-many: children carry `${name}_id` + `${name}_type` (the Laravel `morphMany`). */
  morphMany(related: ModelStatic, name: string, localKey = 'id'): MorphMany {
    return new MorphMany(this, related, `${name}_type`, `${name}_id`, this.morphClass(), localKey)
  }

  /** Polymorphic one-to-one (the Laravel `morphOne`). */
  morphOne(related: ModelStatic, name: string, localKey = 'id'): MorphOne {
    return new MorphOne(this, related, `${name}_type`, `${name}_id`, this.morphClass(), localKey)
  }

  /** Polymorphic child → parent; pass a morph map (type → model), since JS lacks class-name reflection. */
  morphTo(name: string, morphMap: Record<string, ModelStatic>, ownerKey = 'id'): MorphTo {
    return new MorphTo(this, `${name}_type`, `${name}_id`, morphMap, ownerKey)
  }

  /** Many related reached through an intermediate model (the Laravel `hasManyThrough`). */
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

  /** One related reached through an intermediate model (the Laravel `hasOneThrough`). */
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
   * Polymorphic many-to-many where the parent is the morphable side (the Laravel `morphToMany`).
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
   * The inverse polymorphic many-to-many (the Laravel `morphedByMany`): the parent is reached *by*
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

  /** A constrained query for this model's relation — `user.related('posts').where(...).get()`. */
  related(name: string): QueryBuilder<Model> {
    return resolveRelation(this, name).toQuery()
  }

  /**
   * The relation *instance* for `name` (the Laravel `$model->relation()`), for mutation:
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

  /** Remove a loaded relation (the Laravel `unsetRelation`). */
  unsetRelation(name: string): this {
    this.$relations.delete(name)
    return this
  }

  relationLoaded(name: string): boolean {
    return this.$relations.has(name)
  }

  // --- Serialization -------------------------------------------------------

  /**
   * Cast-applied attributes, honouring `hidden`/`visible` and `appends`, plus any *loaded*
   * relations (the Laravel `attributesToArray` + relations). With no casts/hidden/visible/appends
   * this returns the raw attribute bag, matching the relationship prototype.
   */
  toJSON(): Row {
    const out: Row = {}
    const klass = this.constructor as ModelStatic
    const hasCasts = Object.keys(klass.casts).length > 0

    for (const key of Object.keys(this.$attributes)) {
      if (!this.isVisible(key, klass)) continue
      out[key] = hasCasts ? this.serializeValue(this.getAttribute(key)) : this.$attributes[key]
    }

    for (const name of klass.appends) {
      if (!this.isVisible(name, klass)) continue
      out[name] = this.serializeValue(this.getAttribute(name))
    }

    for (const [name, value] of this.$relations) {
      out[name] = serializeRelation(value)
    }
    return out
  }

  /** Alias for {@link toJSON} (the Laravel `toArray`). */
  toObject(): Row {
    return this.toJSON()
  }

  /** Whether a key survives the `hidden`/`visible` filters (visible wins, the Laravel rule). */
  private isVisible(key: string, klass: ModelStatic): boolean {
    if (klass.visible.length > 0) return klass.visible.includes(key)
    if (klass.hidden.length > 0) return !klass.hidden.includes(key)
    return true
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

/** Stringify a primary-key value for error messages without falling back to `[object Object]`. */
function stringifyKey(id: unknown): string {
  if (typeof id === 'string') return id
  if (typeof id === 'number' || typeof id === 'bigint' || typeof id === 'boolean') {
    return id.toString()
  }
  return JSON.stringify(id)
}

/** Map an attribute name to its accessor method: `full_name` → `getFullNameAttribute`. */
function accessorName(key: string): string {
  const studly = key
    .split(/[_\s-]+/)
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : ''))
    .join('')
  return `get${studly}Attribute`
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

export { type CastType, type Cast } from './casts'
export { resolveRelation } from './resolve-relation'
