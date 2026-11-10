/**
 * @plinthjs/orm — the Eloquent-equivalent ORM (Tier-2 flagship).
 *
 * **Current scope:** the async relationship layer (ADR-0003) — the explicit `with`/`load`/
 * `related` API and batched eager loading — running over a pluggable {@link DataSource}. The
 * in-memory `ArrayDataSource` backs unit tests; `ConnectionDataSource` runs it against real SQL
 * via `@plinthjs/database`. The rest of the ORM (models/casts/scopes/events/factories/serialization,
 * `belongsToMany`, morphs) builds out from here in Tier 2.
 */

export const VERSION = '0.1.0'

export type { Cast, CastEncrypter, CastType } from './casts'
export { castGet, castSet, encryptedCast, enumCast } from './casts'
export { ConnectionDataSource } from './connection-data-source'
export {
  ArrayDataSource,
  type Constraint,
  type DataSource,
  type Operator,
  type Row,
  type SelectQuery,
  type Write,
} from './data-source'
export { EloquentBuilder, type GlobalScope, type LocalScope } from './eloquent'
export {
  defineFactory,
  Factory,
  type FactoryDefinition,
  type FactoryHook,
  type FactoryState,
  type FactoryStateArg,
  factoryFor,
  type ForRelation,
  type HasRelation,
  type SequenceValue,
} from './factory'
export {
  Model,
  type ModelEvent,
  type ModelEventListener,
  ModelNotFoundError,
  type ModelObserver,
  type ModelStatic,
  RelationNotLoadedError,
  resolveRelation,
} from './model'
export { eagerLoad, type EagerConstraint, type EagerLoadSpec, QueryBuilder } from './query-builder'
export {
  JsonResource,
  PaginatedResourceCollection,
  type PaginatedResourceJson,
  ResourceCollection,
} from './resource'
export {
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
  Relation,
  type SyncResult,
  type ToggleResult,
} from './relations'
