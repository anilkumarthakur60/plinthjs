/**
 * The feature manager — the Laravel `Laravel\Pennant\FeatureManager` (`Feature` facade) equivalent.
 *
 * A {@link FeatureManager} holds named feature definitions whose value is computed by a resolver
 * that may depend on a *scope* (a user, a team, a request — anything). Resolved values are cached
 * per (feature, scope) so a resolver runs **once per scope**, mirroring Pennant's in-request
 * resolved-value store. Overrides ({@link FeatureManager.activate}/{@link FeatureManager.deactivate})
 * force a stored value regardless of the resolver, and {@link FeatureManager.for} mints a scoped
 * accessor bound to a single scope.
 *
 * Nothing here observes the wall clock; resolution caching is keyed purely on the serialized scope,
 * so behaviour is fully deterministic in tests.
 */

/**
 * A feature resolver — the callback passed to `Feature::define`. Receives the optional scope and
 * returns the feature's value: a boolean for a simple on/off flag, or any richer value (e.g. a
 * variant string) that {@link FeatureManager.value} surfaces while {@link FeatureManager.active}
 * coerces to truthiness. May be synchronous or async.
 */
export type FeatureResolver = (scope?: unknown) => unknown

/**
 * Serializes a scope to a stable cache key — the Laravel `FeatureScopeable`/`Feature::resolveScope`
 * equivalent. Two scopes that serialize to the same string share a resolved value.
 */
export type ScopeSerializer = (scope: unknown) => string

/** Options for a {@link FeatureManager}. */
export interface FeatureManagerOptions {
  /**
   * Custom scope serializer. Defaults to {@link defaultScopeSerializer}, which keys primitives by
   * value, objects by their `featureScopeId`/`id`, and everything else by JSON.
   */
  serializer?: ScopeSerializer
}

/** Sentinel used by the default serializer for an absent (`undefined`) scope — the "global" scope. */
const NULL_SCOPE_KEY = '__mason_null_scope__'

/**
 * The default scope serializer — the `Feature::resolveScope` equivalent. Handles:
 *  - `undefined`/`null`: the global/null scope (a shared sentinel key).
 *  - primitives (`string`/`number`/`boolean`/`bigint`): keyed by `type:value` so `1` and `"1"`
 *    never collide.
 *  - objects exposing `featureScopeId` or `id`: keyed by that identifier (Pennant's
 *    `FeatureScopeable` / Eloquent-model convention).
 *  - anything else: keyed by `JSON.stringify`.
 */
export function defaultScopeSerializer(scope?: unknown): string {
  if (scope === undefined || scope === null) return NULL_SCOPE_KEY

  const kind = typeof scope
  if (kind === 'string' || kind === 'number' || kind === 'boolean' || kind === 'bigint') {
    return `${kind}:${(scope as string | number | boolean | bigint).toString()}`
  }

  if (typeof scope === 'object') {
    // Plain objects, Maps-as-bags, and class instances (e.g. an Eloquent-style model) alike: read
    // the `featureScopeId`/`id` identity convention reflectively before falling back to JSON.
    const record = scope as Record<string, unknown>
    const identifier = record['featureScopeId'] ?? record['id']
    if (identifier !== undefined && identifier !== null) {
      return `id:${(identifier as string | number | boolean | bigint).toString()}`
    }
  }

  return `json:${JSON.stringify(scope)}`
}

/**
 * `FeatureManager` — the `Laravel\Pennant\FeatureManager` equivalent. Registers feature resolvers
 * and answers `active`/`inactive`/`value` per scope, caching each resolution so a resolver runs
 * once per scope. Overrides and a fluent {@link FeatureManager.for} accessor round out the surface.
 */
export class FeatureManager {
  /** Registered resolvers, keyed by feature name. The `Feature::define` registry. */
  private readonly resolvers = new Map<string, FeatureResolver>()

  /**
   * The resolved-value store, keyed by feature name then serialized scope. A cached entry means the
   * resolver has already run (or an override was forced) for that (feature, scope) pair.
   */
  private readonly cache = new Map<string, Map<string, unknown>>()

  private readonly serializer: ScopeSerializer

  /** @param options Injects a custom scope serializer; defaults to {@link defaultScopeSerializer}. */
  constructor(options: FeatureManagerOptions = {}) {
    this.serializer = options.serializer ?? defaultScopeSerializer
  }

  /**
   * Register a feature `name` resolved by `resolver` — the `Feature::define` equivalent. The
   * resolver runs lazily on first access per scope; redefining a feature replaces its resolver but
   * does not clear already-cached values (call {@link FeatureManager.forget} to recompute).
   */
  define(name: string, resolver: FeatureResolver): this {
    this.resolvers.set(name, resolver)
    return this
  }

  /** Whether a feature has been {@link FeatureManager.define}d. The `Feature::defined` equivalent. */
  defined(name: string): boolean {
    return this.resolvers.has(name)
  }

  /** The names of every defined feature, in registration order. The `Feature::defined` list. */
  definedFeatures(): string[] {
    return [...this.resolvers.keys()]
  }

  /**
   * Resolve the value of `name` for `scope`, caching it so the resolver runs once per scope — the
   * `Feature::value` equivalent. A forced override (see {@link FeatureManager.activate}) takes
   * precedence over the resolver. Resolving an undefined feature yields `false`.
   */
  async value(name: string, scope?: unknown): Promise<unknown> {
    const key = this.serializer(scope)
    const bucket = this.bucketFor(name)

    if (bucket.has(key)) return bucket.get(key)

    const resolver = this.resolvers.get(name)
    const resolved = resolver === undefined ? false : await resolver(scope)
    bucket.set(key, resolved)
    return resolved
  }

  /**
   * Whether `name` resolves to a truthy value for `scope` — the `Feature::active` equivalent. Uses
   * the cached resolution, so it never re-runs a resolver already evaluated for this scope.
   */
  async active(name: string, scope?: unknown): Promise<boolean> {
    return Boolean(await this.value(name, scope))
  }

  /** The negation of {@link FeatureManager.active} — the `Feature::inactive` equivalent. */
  async inactive(name: string, scope?: unknown): Promise<boolean> {
    return !(await this.active(name, scope))
  }

  /**
   * Whether **every** named feature is active for `scope` — the `Feature::allAreActive` equivalent.
   * Short-circuits on the first inactive feature.
   */
  async allAreActive(names: readonly string[], scope?: unknown): Promise<boolean> {
    for (const name of names) {
      if (!(await this.active(name, scope))) return false
    }
    return true
  }

  /**
   * Whether **at least one** named feature is active for `scope` — the `Feature::someAreActive`
   * equivalent. Short-circuits on the first active feature.
   */
  async someAreActive(names: readonly string[], scope?: unknown): Promise<boolean> {
    for (const name of names) {
      if (await this.active(name, scope)) return true
    }
    return false
  }

  /**
   * Force `name` to `value` (default `true`) for `scope`, bypassing the resolver — the
   * `Feature::activate` equivalent. The forced value is stored in the resolved-value cache, so
   * subsequent {@link FeatureManager.value}/{@link FeatureManager.active} reads return it directly.
   */
  activate(name: string, scope?: unknown, value: unknown = true): this {
    this.bucketFor(name).set(this.serializer(scope), value)
    return this
  }

  /**
   * Force `name` to `false` for `scope`, bypassing the resolver — the `Feature::deactivate`
   * equivalent. Shorthand for {@link FeatureManager.activate} with `false`.
   */
  deactivate(name: string, scope?: unknown): this {
    return this.activate(name, scope, false)
  }

  /**
   * Clear the cached resolution (or forced override) of `name` for a single `scope` — the
   * `Feature::forget` equivalent. The next read re-runs the resolver. With no `scope` this targets
   * only the global/null scope; use {@link FeatureManager.forgetAll} to drop every scope of a
   * feature, or {@link FeatureManager.flushCache} to drop everything.
   */
  forget(name: string, scope?: unknown): this {
    this.cache.get(name)?.delete(this.serializer(scope))
    return this
  }

  /** Clear every cached resolution of `name` across all scopes. The `Feature::forget($name)` form. */
  forgetAll(name: string): this {
    this.cache.delete(name)
    return this
  }

  /**
   * Drop the entire resolved-value cache for every feature and scope — the `Feature::flushCache`
   * equivalent. Definitions and overrides registered via {@link FeatureManager.define} survive;
   * forced values (which live in the cache) do not.
   */
  flushCache(): this {
    this.cache.clear()
    return this
  }

  /**
   * Return a {@link ScopedFeatures} accessor bound to `scope` — the `Feature::for` equivalent. Every
   * call on it implicitly carries this scope, so callers need not repeat it.
   */
  for(scope: unknown): ScopedFeatures {
    return new ScopedFeatures(this, scope)
  }

  /** Lazily obtain (creating if needed) the per-feature scope→value bucket. */
  private bucketFor(name: string): Map<string, unknown> {
    let bucket = this.cache.get(name)
    if (bucket === undefined) {
      bucket = new Map<string, unknown>()
      this.cache.set(name, bucket)
    }
    return bucket
  }
}

/**
 * A scope-bound view over a {@link FeatureManager} — the `Feature::for($scope)` accessor. Forwards
 * to the manager with the captured scope already applied, so application code reads as
 * `feature.for(user).active('new-api')`.
 */
export class ScopedFeatures {
  /**
   * @param manager The backing {@link FeatureManager} every call delegates to.
   * @param scope   The scope implicitly applied to each delegated call.
   */
  constructor(
    private readonly manager: FeatureManager,
    private readonly scope: unknown,
  ) {}

  /** {@link FeatureManager.value} bound to this scope. */
  value(name: string): Promise<unknown> {
    return this.manager.value(name, this.scope)
  }

  /** {@link FeatureManager.active} bound to this scope. */
  active(name: string): Promise<boolean> {
    return this.manager.active(name, this.scope)
  }

  /** {@link FeatureManager.inactive} bound to this scope. */
  inactive(name: string): Promise<boolean> {
    return this.manager.inactive(name, this.scope)
  }

  /** {@link FeatureManager.allAreActive} bound to this scope. */
  allAreActive(names: readonly string[]): Promise<boolean> {
    return this.manager.allAreActive(names, this.scope)
  }

  /** {@link FeatureManager.someAreActive} bound to this scope. */
  someAreActive(names: readonly string[]): Promise<boolean> {
    return this.manager.someAreActive(names, this.scope)
  }

  /** {@link FeatureManager.activate} bound to this scope. */
  activate(name: string, value: unknown = true): this {
    this.manager.activate(name, this.scope, value)
    return this
  }

  /** {@link FeatureManager.deactivate} bound to this scope. */
  deactivate(name: string): this {
    this.manager.deactivate(name, this.scope)
    return this
  }

  /** {@link FeatureManager.forget} bound to this scope. */
  forget(name: string): this {
    this.manager.forget(name, this.scope)
    return this
  }
}
