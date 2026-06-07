/**
 * Model factories — the Laravel `Illuminate\Database\Eloquent\Factories` equivalent. A {@link Factory}
 * pairs a model class with a definition (a function returning default attributes per index) and
 * builds unsaved ({@link Factory.make}) or persisted ({@link Factory.create}) models, with chainable
 * {@link Factory.count}, {@link Factory.state}, and {@link Factory.sequence}. Factories are immutable:
 * every builder returns a new {@link Factory}, so a base factory can be reused freely.
 *
 * Unlike Laravel, no Faker is bundled (Mason stays dependency-free) — the definition supplies values,
 * receiving the zero-based `index` so sequences and unique fields are easy to derive. Plug in any
 * data generator you like inside the definition.
 */
import type { Model, ModelStatic } from './model'
import type { Row } from '@mason/database'

/** Produces the default attributes for the model at zero-based `index`. */
export type FactoryDefinition = (index: number) => Row

/** Transforms attributes for a state/sequence; merged over the definition's output. */
export type FactoryState = (attributes: Row, index: number) => Row

const registry = new WeakMap<object, Factory<Model>>()

export class Factory<M extends Model> {
  constructor(
    private readonly model: ModelStatic<M>,
    private readonly definition: FactoryDefinition,
    private readonly states: readonly FactoryState[] = [],
    private readonly amount = 1,
  ) {}

  /** Set how many models the array builders ({@link make}/{@link create}/{@link raw}) produce. */
  count(amount: number): Factory<M> {
    return new Factory(this.model, this.definition, this.states, amount)
  }

  /** Layer a state transformation over the definition (the Laravel `state`). */
  state(transform: FactoryState): Factory<M> {
    return new Factory(this.model, this.definition, [...this.states, transform], this.amount)
  }

  /** Cycle attribute sets across generated models by index (the Laravel `sequence`). */
  sequence(...sets: Row[]): Factory<M> {
    if (sets.length === 0) return this
    return this.state((_attributes, index) => sets[index % sets.length] ?? {})
  }

  /** The raw attributes for a single model at `index`. */
  rawOne(overrides: Row = {}, index = 0): Row {
    let attributes = this.definition(index)
    for (const transform of this.states) {
      attributes = { ...attributes, ...transform(attributes, index) }
    }
    return { ...attributes, ...overrides }
  }

  /** The raw attributes for {@link count} models. */
  raw(overrides: Row = {}): Row[] {
    return Array.from({ length: this.amount }, (_unused, index) => this.rawOne(overrides, index))
  }

  /** Build a single unsaved model (the Laravel `makeOne`). */
  makeOne(overrides: Row = {}, index = 0): M {
    const model = new this.model()
    model.forceFill(this.rawOne(overrides, index))
    return model
  }

  /** Build {@link count} unsaved models (the Laravel `make`). */
  make(overrides: Row = {}): M[] {
    return Array.from({ length: this.amount }, (_unused, index) => this.makeOne(overrides, index))
  }

  /** Build and persist a single model (the Laravel `createOne`). */
  async createOne(overrides: Row = {}, index = 0): Promise<M> {
    const model = this.makeOne(overrides, index)
    await model.save()
    return model
  }

  /** Build and persist {@link count} models, in order (the Laravel `create`). */
  async create(overrides: Row = {}): Promise<M[]> {
    const models: M[] = []
    for (let index = 0; index < this.amount; index += 1) {
      models.push(await this.createOne(overrides, index))
    }
    return models
  }
}

/** Define (and register) a factory for a model. The Laravel `Factory::define` / `HasFactory` analog. */
export function defineFactory<M extends Model>(
  model: ModelStatic<M>,
  definition: FactoryDefinition,
): Factory<M> {
  const factory = new Factory(model, definition)
  registry.set(model, factory)
  return factory
}

/** Retrieve the factory registered for a model (the Laravel `Model::factory()`), or throw. */
export function factoryFor<M extends Model>(model: ModelStatic<M>): Factory<M> {
  const factory = registry.get(model)
  if (factory === undefined) {
    throw new Error(`No factory has been defined for [${model.name}].`)
  }
  return factory as unknown as Factory<M>
}
