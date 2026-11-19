/**
 * `resolveRelation` lives in its own module to break the runtime import cycle between
 * `model.ts`, `query-builder.ts`, and the other ORM modules. It depends only on the relation *types*
 * (elided at runtime), so importing it never re-introduces the cycle. `model.ts` re-exports it to
 * keep the public API (`@plinthjs/orm` → `resolveRelation`) byte-for-byte identical.
 */
import type { Model, ModelStatic } from './model'
import type { Relation } from './relations'

/** Resolve a relation instance for `model` by name (throws if undefined). */
export function resolveRelation(model: Model, name: string): Relation {
  const klass = model.constructor as ModelStatic
  const factory = klass.relations[name]
  if (!factory) {
    throw new Error(`Relation [${name}] is not defined on [${klass.name}].`)
  }
  const relation = factory(model)
  // Tag the instance with its name so mutation (associate/save) can set the loaded relation.
  relation.name = name
  return relation
}
