/**
 * API resources — the Laravel `Illuminate\Http\Resources\Json` equivalent. A {@link JsonResource}
 * transforms a model (or any value) into the exact JSON shape an API should expose; a
 * {@link ResourceCollection} does the same for a list. Conditional members
 * ({@link JsonResource.when} / {@link JsonResource.whenLoaded}) are omitted from the output, nested
 * resources/collections are resolved recursively, and the top-level result is wrapped in a `data`
 * envelope by default (override {@link JsonResource.wrapKey} to change or disable it).
 */
import type { Model } from './model'

/** Sentinel marking a conditional member that should be omitted from the resolved output. */
const MISSING = Symbol('mason.resource.missing')

/** Base API resource. Subclass and implement {@link toArray} to define the exposed shape. */
export abstract class JsonResource<T = unknown> {
  constructor(protected readonly resource: T) {}

  /** Define the resource shape; use {@link when}/{@link whenLoaded} for conditional members. */
  abstract toArray(): Record<string, unknown>

  /** The data-envelope key for {@link toJSON} (`null` ⇒ no wrapping). Override to change. */
  protected wrapKey(): string | null {
    return 'data'
  }

  /** Resolve to a plain object: omit conditional `MISSING` members, resolve nested resources. */
  resolve(): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(this.toArray())) {
      if (value === MISSING) continue
      out[key] = resolveValue(value)
    }
    return out
  }

  /** The resolved object, wrapped in the data envelope when {@link wrapKey} is set. */
  toJSON(): unknown {
    const key = this.wrapKey()
    const resolved = this.resolve()
    return key === null ? resolved : { [key]: resolved }
  }

  /** Include `value` only when `condition` is truthy, otherwise omit the member (the Laravel `when`). */
  protected when<V>(condition: unknown, value: V): V | symbol {
    return condition ? value : MISSING
  }

  /** Include a relation only when it has been loaded onto `model`, otherwise omit it (the Laravel `whenLoaded`). */
  protected whenLoaded<V>(
    model: Model,
    name: string,
    transform: (value: unknown) => V,
  ): V | symbol {
    if (!model.relationLoaded(name)) return MISSING
    return transform(model.getRelation(name))
  }

  /** Build a single resource (the Laravel `Resource::make`). */
  static make<T, R extends JsonResource<T>>(this: new (resource: T) => R, resource: T): R {
    return new this(resource)
  }

  /** Build a collection of this resource over `items` (the Laravel `Resource::collection`). */
  static collection<T, R extends JsonResource<T>>(
    this: new (resource: T) => R,
    items: readonly T[],
  ): ResourceCollection<R> {
    return new ResourceCollection(items.map((item) => new this(item)))
  }
}

/** Resolve a value that may itself be a resource/collection (nested members are not re-wrapped). */
function resolveValue(value: unknown): unknown {
  if (value instanceof JsonResource) return value.resolve()
  if (value instanceof ResourceCollection) return value.resolveItems()
  return value
}

/** A list of resources, resolved together (the Laravel `ResourceCollection`). */
export class ResourceCollection<R extends JsonResource = JsonResource> {
  constructor(private readonly items: readonly R[]) {}

  /** The data-envelope key for {@link toJSON} (`null` ⇒ no wrapping). Override to change. */
  protected wrapKey(): string | null {
    return 'data'
  }

  /** The resolved items as a plain array (unwrapped — for nesting inside another resource). */
  resolveItems(): unknown[] {
    return this.items.map((item) => item.resolve())
  }

  /** The resolved array, wrapped in the data envelope when {@link wrapKey} is set. */
  toJSON(): unknown {
    const key = this.wrapKey()
    const resolved = this.resolveItems()
    return key === null ? resolved : { [key]: resolved }
  }
}
