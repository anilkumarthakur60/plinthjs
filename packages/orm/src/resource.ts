/**
 * API resources — the Laravel `Illuminate\Http\Resources\Json` equivalent. A {@link JsonResource}
 * transforms a model (or any value) into the exact JSON shape an API should expose; a
 * {@link ResourceCollection} does the same for a list. Conditional members
 * ({@link JsonResource.when} / {@link JsonResource.whenLoaded}) are omitted from the output, nested
 * resources/collections are resolved recursively, and the top-level result is wrapped in a `data`
 * envelope by default (override {@link JsonResource.wrapKey} to change or disable it).
 *
 * When a collection is built over a {@link LengthAwarePaginator}/{@link Paginator}/
 * {@link CursorPaginator} (via {@link JsonResource.collection}), a {@link PaginatedResourceCollection}
 * is returned instead: its {@link PaginatedResourceCollection.toJSON} emits the Laravel
 * paginated-resource shape `{ data, links, meta }`, replacing the paginator's own `data` with the
 * resolved resource items while preserving its `meta`/`links` keys.
 */
import { CursorPaginator, LengthAwarePaginator, Paginator } from '@plinthjs/database'

import type { Model } from './model'
import type {
  CursorPaginatorJson,
  LengthAwarePaginatorJson,
  PaginatorJson,
} from '@plinthjs/database'

/** The union of the three paginators' serialized JSON shapes (each carries a `data` array). */
type AnyPaginatorJson<T> = LengthAwarePaginatorJson<T> | PaginatorJson<T> | CursorPaginatorJson<T>

/** A value that exposes the underlying records and a Laravel-shaped `toJSON()` — i.e. a paginator. */
type AnyPaginator<T> = LengthAwarePaginator<T> | Paginator<T> | CursorPaginator<T>

/** Whether `value` is one of the `@plinthjs/database` paginators (carries items + a `data` JSON shape). */
function isPaginator<T>(value: unknown): value is AnyPaginator<T> {
  return (
    value instanceof LengthAwarePaginator ||
    value instanceof Paginator ||
    value instanceof CursorPaginator
  )
}

/** Sentinel marking a conditional member that should be omitted from the resolved output. */
const MISSING = Symbol('plinth.resource.missing')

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

  /**
   * Build a collection of this resource over `source` (the Laravel `Resource::collection`).
   *
   * Given a plain array, returns a {@link ResourceCollection} whose `toJSON()` wraps the resolved
   * items in the `data` envelope. Given one of the `@plinthjs/database` paginators
   * ({@link LengthAwarePaginator}/{@link Paginator}/{@link CursorPaginator}), returns a
   * {@link PaginatedResourceCollection} whose `toJSON()` emits the Laravel paginated-resource shape
   * `{ data, links, meta }` — each page item is mapped through this resource, and the paginator's
   * own `meta`/`links` keys are carried through.
   */
  static collection<T, R extends JsonResource<T>>(
    this: new (resource: T) => R,
    source: readonly T[] | AnyPaginator<T>,
  ): ResourceCollection<R> {
    if (isPaginator<T>(source)) {
      return new PaginatedResourceCollection(
        source.items().map((item) => new this(item)),
        source,
      )
    }
    return new ResourceCollection(source.map((item) => new this(item)))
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

/** The Laravel paginated-resource envelope: resolved items plus the paginator's `links`/`meta`. */
export interface PaginatedResourceJson {
  data: unknown[]
  links: Record<string, unknown>
  meta: Record<string, unknown>
}

/** Pagination keys Laravel surfaces under `links` (navigation pointers) rather than under `meta`. */
const LINK_KEYS: ReadonlySet<string> = new Set([
  'links',
  'first_page_url',
  'last_page_url',
  'next_page_url',
  'prev_page_url',
])

/**
 * Split a paginator's own JSON (minus its `data`) into Laravel's `links`/`meta` buckets: any
 * navigation pointers ({@link LINK_KEYS}) land in `links`, every remaining key in `meta`.
 */
function splitPaginatorMeta(json: AnyPaginatorJson<unknown>): {
  links: Record<string, unknown>
  meta: Record<string, unknown>
} {
  const links: Record<string, unknown> = {}
  const meta: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(json) as [string, unknown][]) {
    if (key === 'data') continue
    if (LINK_KEYS.has(key)) {
      links[key] = value
    } else {
      meta[key] = value
    }
  }
  return { links, meta }
}

/**
 * A resource collection built over a paginator (the Laravel paginated `AnonymousResourceCollection`).
 * Unlike {@link ResourceCollection}, its {@link toJSON} emits `{ data, links, meta }`: the resolved
 * resource items replace the paginator's own `data`, while the paginator's `meta`/`links` keys are
 * preserved verbatim. {@link resolveItems} (used when nested inside another resource) still yields
 * the bare resolved array.
 */
export class PaginatedResourceCollection<
  R extends JsonResource = JsonResource,
> extends ResourceCollection<R> {
  constructor(
    items: readonly R[],
    private readonly paginator: AnyPaginator<unknown>,
  ) {
    super(items)
  }

  /** The paginated envelope: resolved items as `data`, plus the paginator's `links`/`meta`. */
  override toJSON(): PaginatedResourceJson {
    const { links, meta } = splitPaginatorMeta(this.paginator.toJSON())
    return { data: this.resolveItems(), links, meta }
  }
}
