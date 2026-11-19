/**
 * Model factories. A {@link Factory}
 * pairs a model class with a definition (a function returning default attributes per index) and
 * builds unsaved ({@link Factory.make}) or persisted ({@link Factory.create}) models, with chainable
 * {@link Factory.count}, {@link Factory.state}, and {@link Factory.sequence}. Factories are immutable:
 * every builder returns a new {@link Factory}, so a base factory can be reused freely.
 *
 * Unlike the reference framework, no Faker is bundled (Plinth stays dependency-free) - the definition supplies values,
 * receiving a zero-based `index` that keeps counting across calls (see {@link Factory.resetSequence}),
 * so unique fields are easy to derive. Plug in any
 * data generator you like inside the definition.
 *
 * **Array contract.** Unlike the reference framework (where `make()` returns a single model when `count` is unset and
 * a collection otherwise), Plinth's `make`/`create`/`raw` *always* return arrays of length
 * {@link Factory.count} - singular {@link Factory.makeOne}/{@link Factory.createOne}/{@link Factory.rawOne}
 * cover the one-model case. This preserves the package's original behaviour; {@link Factory.makeMany}/
 * {@link Factory.createMany} are added as the conventionally named conveniences over the same array contract.
 */
import { BelongsTo, HasMany, HasOne } from './relations'

import type { Model, ModelStatic } from './model'
import type { Relation } from './relations'
import type { Row } from '@plinthjs/database'

/** Produces the default attributes for the model at zero-based `index`. */
export type FactoryDefinition = (index: number) => Row

/** Transforms attributes for a state/sequence; merged over the definition's output. */
export type FactoryState = (attributes: Row, index: number) => Row

/** A state argument: either a {@link FactoryState} transform or a plain partial attribute set. */
export type FactoryStateArg = FactoryState | Row

/** A single sequence entry: a plain partial set or a `(index) => Row` deriving one. */
export type SequenceValue = Row | ((index: number) => Row)

/**
 * A hook run after each instance is made/created.
 * `afterMaking` hooks fire from the synchronous {@link Factory.make}/{@link Factory.makeOne}, so a
 * promise they return is not awaited there; on the async {@link Factory.create} path every hook
 * (making and creating) is awaited in order.
 */
export type FactoryHook<M extends Model> = (model: M) => void | Promise<void>

/** A child-side association recorded by {@link Factory.has}, applied to each created parent. */
export interface HasRelation {
  readonly factory: Factory<Model>
  readonly relation: string | undefined
}

/** A parent-side association recorded by {@link Factory.for}, applied to each created child. */
export interface ForRelation {
  readonly parent: Model | Factory<Model>
  readonly relation: string | undefined
}

const registry = new WeakMap<object, Factory<Model>>()

/** Normalise a {@link FactoryStateArg} to a {@link FactoryState} transform. */
function toState(arg: FactoryStateArg): FactoryState {
  if (typeof arg === 'function') return arg
  return () => arg
}

/** Resolve a {@link SequenceValue} for the given `index`. */
function resolveSequence(entry: SequenceValue, index: number): Row {
  if (typeof entry === 'function') return entry(index)
  return entry
}

/**
 * The immutable state every builder threads through {@link Factory.clone} - kept as one bag so the
 * constructor stays a fixed two-argument shape (model + state) and dodges the positional optional
 * params that fight `isolatedDeclarations`.
 */
interface FactoryConfig<M extends Model> {
  readonly states: readonly FactoryState[]
  readonly amount: number
  readonly afterMakingHooks: readonly FactoryHook<M>[]
  readonly afterCreatingHooks: readonly FactoryHook<M>[]
  readonly hasRelations: readonly HasRelation[]
  readonly forRelation: ForRelation | undefined
  /** The index counter every factory derived from one `defineFactory()` call shares. */
  readonly sequenceCounter: SequenceCounter
}

/** A mutable, shared "next index" cell: the one deliberately mutable piece of an immutable factory. */
interface SequenceCounter {
  next: number
}

/** The empty starting config a freshly defined factory carries. */
function emptyConfig<M extends Model>(): FactoryConfig<M> {
  return {
    states: [],
    amount: 1,
    afterMakingHooks: [],
    afterCreatingHooks: [],
    hasRelations: [],
    forRelation: undefined,
    sequenceCounter: { next: 0 },
  }
}

export class Factory<M extends Model> {
  private readonly states: readonly FactoryState[]
  private readonly amount: number
  private readonly afterMakingHooks: readonly FactoryHook<M>[]
  private readonly afterCreatingHooks: readonly FactoryHook<M>[]
  private readonly hasRelations: readonly HasRelation[]
  private readonly forRelation: ForRelation | undefined
  private readonly sequenceCounter: SequenceCounter

  constructor(
    private readonly model: ModelStatic<M>,
    private readonly definition: FactoryDefinition,
    config: FactoryConfig<M> = emptyConfig<M>(),
  ) {
    this.states = config.states
    this.amount = config.amount
    this.afterMakingHooks = config.afterMakingHooks
    this.afterCreatingHooks = config.afterCreatingHooks
    this.hasRelations = config.hasRelations
    this.forRelation = config.forRelation
    this.sequenceCounter = config.sequenceCounter
  }

  /** Build a sibling factory carrying the same model/definition, with the given config overrides. */
  private clone(overrides: Partial<FactoryConfig<M>>): Factory<M> {
    return new Factory(this.model, this.definition, {
      states: overrides.states ?? this.states,
      amount: overrides.amount ?? this.amount,
      afterMakingHooks: overrides.afterMakingHooks ?? this.afterMakingHooks,
      afterCreatingHooks: overrides.afterCreatingHooks ?? this.afterCreatingHooks,
      hasRelations: overrides.hasRelations ?? this.hasRelations,
      forRelation: overrides.forRelation ?? this.forRelation,
      sequenceCounter: this.sequenceCounter,
    })
  }

  /**
   * Restart the index at 0. The index handed to the definition continues across calls (two
   * `createOne()` calls build item 0 and item 1, so a definition that derives a unique value from
   * it never collides); call this between tests, or pass an explicit `index` to `makeOne`/
   * `createOne`/`rawOne` for a one-off. The counter is shared by every factory derived from the
   * same `defineFactory()` call.
   */
  resetSequence(): this {
    this.sequenceCounter.next = 0
    return this
  }

  /** Take the next `n` indexes from the shared counter. */
  private takeIndexes(n: number): number[] {
    const start = this.sequenceCounter.next
    this.sequenceCounter.next += n
    return Array.from({ length: n }, (_unused, offset) => start + offset)
  }

  /** Set how many models the array builders ({@link make}/{@link create}/{@link raw}) produce. */
  count(amount: number): Factory<M> {
    return this.clone({ amount })
  }

  /**
   * Layer a state over the definition. Accepts either a transform
   * `(attributes, index) => Row` or a plain partial attribute set; states apply in order, each
   * merged over the running attributes.
   */
  state(transform: FactoryStateArg): Factory<M> {
    return this.clone({ states: [...this.states, toState(transform)] })
  }

  /**
   * Cycle attribute sets across generated models by index. The i-th
   * instance merges `sets[i % sets.length]`; each entry may be a plain partial or `(index) => Row`.
   */
  sequence(...sets: SequenceValue[]): Factory<M> {
    if (sets.length === 0) return this
    return this.state((_attributes, index) => {
      const entry = sets[index % sets.length]
      return entry === undefined ? {} : resolveSequence(entry, index)
    })
  }

  /** Register a hook run after each model is made. Immutable/chainable. */
  afterMaking(hook: FactoryHook<M>): Factory<M> {
    return this.clone({ afterMakingHooks: [...this.afterMakingHooks, hook] })
  }

  /** Register a hook run after each model is created. Immutable/chainable. */
  afterCreating(hook: FactoryHook<M>): Factory<M> {
    return this.clone({ afterCreatingHooks: [...this.afterCreatingHooks, hook] })
  }

  /**
   * Associate every created model with a parent via a `belongsTo` relation. On
   * {@link create} the parent's owner key is copied into the child's foreign key before saving. The
   * parent may be a saved {@link Model} or a {@link Factory} (created once, lazily). When `relation`
   * is omitted it is inferred as the sole `belongsTo` whose target matches the parent's model class.
   */
  for(parent: Model | Factory<Model>, relation?: string): Factory<M> {
    return this.clone({ forRelation: { parent, relation } })
  }

  /**
   * Associate every created model with children produced by `factory` via a `hasMany`/`hasOne`
   * relation. On {@link create}, after the parent is saved, the children are
   * built and persisted with the parent's foreign key set. When `relation` is omitted it is inferred
   * as the sole `hasMany`/`hasOne` whose target matches the child factory's model class.
   */
  has(factory: Factory<Model>, relation?: string): Factory<M> {
    return this.clone({ hasRelations: [...this.hasRelations, { factory, relation }] })
  }

  /**
   * The raw attributes for a single model. Without an explicit `index` the next value of the
   * factory's running sequence is used (see {@link resetSequence}).
   */
  rawOne(overrides: Row = {}, index?: number): Row {
    return this.rawAt(overrides, index ?? this.takeIndexes(1)[0]!)
  }

  private rawAt(overrides: Row, index: number): Row {
    let attributes = this.definition(index)
    for (const transform of this.states) {
      attributes = { ...attributes, ...transform(attributes, index) }
    }
    return { ...attributes, ...overrides }
  }

  /** The raw attributes for {@link count} models. */
  raw(overrides: Row = {}): Row[] {
    return this.takeIndexes(this.amount).map((index) => this.rawAt(overrides, index))
  }

  /** Instantiate and fill a model from the resolved attributes, without running any hooks. */
  private instantiate(overrides: Row, index: number): M {
    const model = new this.model()
    model.forceFill(this.rawAt(overrides, index))
    return model
  }

  /**
   * Build a single unsaved model. Synchronous, so {@link afterMaking} hooks fire here but a promise
   * one returns is NOT awaited (a rejection would be unhandled): keep hooks that run through
   * `make()` synchronous, or use {@link create}/{@link createOne}, which await every hook in order.
   * Without an explicit `index` the factory's running sequence supplies it (see {@link resetSequence}).
   */
  makeOne(overrides: Row = {}, index?: number): M {
    const model = this.instantiate(overrides, index ?? this.takeIndexes(1)[0]!)
    for (const hook of this.afterMakingHooks) void hook(model)
    return model
  }

  /** Build {@link count} unsaved models. Always returns an array. */
  make(overrides: Row = {}): M[] {
    return this.takeIndexes(this.amount).map((index) => this.makeOne(overrides, index))
  }

  /** Like {@link make}, but awaits every {@link afterMaking} hook (what the `create` paths use). */
  private async makeAwaited(): Promise<M[]> {
    const models: M[] = []
    for (const index of this.takeIndexes(this.amount)) {
      const model = this.instantiate({}, index)
      await this.runHooks(this.afterMakingHooks, model)
      models.push(model)
    }
    return models
  }

  /** Build `n` unsaved models; convenience for `count(n).make()`. */
  makeMany(n: number, overrides: Row = {}): M[] {
    return this.count(n).make(overrides)
  }

  /** Build and persist a single model. Runs after-making then -creating hooks. */
  async createOne(overrides: Row = {}, index?: number): Promise<M> {
    const parent = await this.resolveForParent()
    return this.persistOne(parent, overrides, index ?? this.takeIndexes(1)[0]!)
  }

  /** Build and persist {@link count} models, in order. Always returns an array. */
  async create(overrides: Row = {}): Promise<M[]> {
    // Resolve a `for` parent factory once so the whole batch shares one parent.
    const parent = await this.resolveForParent()
    const models: M[] = []
    for (const index of this.takeIndexes(this.amount)) {
      models.push(await this.persistOne(parent, overrides, index))
    }
    return models
  }

  /** Build and persist `n` models; convenience for `count(n).create()`. */
  async createMany(n: number, overrides: Row = {}): Promise<M[]> {
    return this.count(n).create(overrides)
  }

  /** Instantiate, run hooks, associate, save, and attach children for one model against `parent`. */
  private async persistOne(parent: Model | undefined, overrides: Row, index: number): Promise<M> {
    const model = this.instantiate(overrides, index)
    await this.runHooks(this.afterMakingHooks, model)
    if (parent !== undefined) this.associateParent(model, parent)
    await model.save()
    await this.applyHasRelations(model)
    await this.runHooks(this.afterCreatingHooks, model)
    return model
  }

  /** Resolve the recorded {@link for} parent (creating a parent factory once), or `undefined`. */
  private async resolveForParent(): Promise<Model | undefined> {
    if (this.forRelation === undefined) return undefined
    return resolveParent(this.forRelation.parent)
  }

  /** Run a hook list against `model`, in registration order, awaiting each. */
  private async runHooks(hooks: readonly FactoryHook<M>[], model: M): Promise<void> {
    for (const hook of hooks) await hook(model)
  }

  /** Associate the resolved {@link for} `parent` onto `model` via its `belongsTo` relation. */
  private associateParent(model: M, parent: Model): void {
    const name = this.forRelation?.relation ?? inferBelongsTo(model, parent)
    const relation = model.relation(name)
    asBelongsTo(relation, name, model).associate(parent)
  }

  /** Apply recorded {@link has} associations, creating each child set against the saved parent. */
  private async applyHasRelations(model: M): Promise<void> {
    for (const has of this.hasRelations) {
      const name = has.relation ?? inferHasOneOrMany(model, has.factory.model)
      const relation = model.relation(name)
      const hasOneOrMany = asHasOneOrMany(relation, name, model)
      // Build the children with awaited afterMaking hooks: `make()` would not wait for an async
      // hook, and the child would be saved before the hook finished changing it.
      for (const child of await has.factory.makeAwaited()) await hasOneOrMany.save(child)
    }
  }
}

/** Define (and register) a factory for a model. */
export function defineFactory<M extends Model>(
  model: ModelStatic<M>,
  definition: FactoryDefinition,
): Factory<M> {
  const factory = new Factory(model, definition)
  // The registry is type-erased (read back through `factoryFor`'s cast); `Factory` is invariant in
  // its model because hooks place it in a contravariant position, so erase to the base here.
  registry.set(model, factory as unknown as Factory<Model>)
  return factory
}

/** Retrieve the factory registered for a model, or throw. */
export function factoryFor<M extends Model>(model: ModelStatic<M>): Factory<M> {
  const factory = registry.get(model)
  if (factory === undefined) {
    throw new Error(`No factory has been defined for [${model.name}].`)
  }
  return factory as unknown as Factory<M>
}

/** Resolve a `for`-parent: a saved model passes through; a factory creates one persisted instance. */
async function resolveParent(parent: Model | Factory<Model>): Promise<Model> {
  if (parent instanceof Factory) return parent.createOne()
  return parent
}

/** Narrow a resolved relation to {@link BelongsTo} for `associate`, or throw a clear error. */
function asBelongsTo(relation: Relation, name: string, child: Model): BelongsTo {
  if (relation instanceof BelongsTo) return relation
  throw new Error(
    `Factory.for() expects [${name}] on [${child.constructor.name}] to be a belongsTo relation.`,
  )
}

/** Narrow a resolved relation to the `hasOne`/`hasMany` family for `save`, or throw. */
function asHasOneOrMany(relation: Relation, name: string, parent: Model): HasMany | HasOne {
  if (relation instanceof HasMany || relation instanceof HasOne) return relation
  throw new Error(
    `Factory.has() expects [${name}] on [${parent.constructor.name}] to be a hasMany/hasOne relation.`,
  )
}

/** Find the lone `belongsTo` relation on `child` whose target is `parent`'s class. */
function inferBelongsTo(child: Model, parent: Model): string {
  return inferRelationName(child, parent.constructor as ModelStatic, BelongsTo, 'belongsTo')
}

/** Find the lone `hasMany`/`hasOne` relation on `parent` whose target is `relatedModel`. */
function inferHasOneOrMany(parent: Model, relatedModel: ModelStatic): string {
  const klass = parent.constructor as ModelStatic
  const matches: string[] = []
  for (const name of Object.keys(klass.relations)) {
    const relation = parent.relation(name)
    if (
      (relation instanceof HasMany || relation instanceof HasOne) &&
      relation.related === relatedModel
    ) {
      matches.push(name)
    }
  }
  return pickSingleRelation(matches, klass.name, relatedModel.name, 'hasMany/hasOne')
}

/** Shared inference: collect relations of `RelationType` on `model` targeting `target`, expect one. */
function inferRelationName(
  model: Model,
  target: ModelStatic,
  RelationType: new (...args: never[]) => Relation,
  label: string,
): string {
  const klass = model.constructor as ModelStatic
  const matches: string[] = []
  for (const name of Object.keys(klass.relations)) {
    const relation = model.relation(name)
    if (relation instanceof RelationType && relation.related === target) matches.push(name)
  }
  return pickSingleRelation(matches, klass.name, target.name, label)
}

/** Return the single inferred relation name, or throw a precise error when zero or many match. */
function pickSingleRelation(
  matches: string[],
  modelName: string,
  targetName: string,
  label: string,
): string {
  const first = matches[0]
  if (first === undefined) {
    throw new Error(
      `No ${label} relation from [${modelName}] to [${targetName}] was found; pass the relation name explicitly.`,
    )
  }
  if (matches.length > 1) {
    throw new Error(
      `Multiple ${label} relations from [${modelName}] to [${targetName}] (${matches.join(', ')}); pass the relation name explicitly.`,
    )
  }
  return first
}
