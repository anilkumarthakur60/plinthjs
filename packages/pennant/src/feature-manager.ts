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

import { createHash } from 'node:crypto'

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

/**
 * Resolves the *default* scope used when a feature is queried without an explicit one — the Laravel
 * `Feature::resolveScopeUsing` equivalent. Returning `undefined` selects the global/null scope.
 */
export type ScopeResolver = () => unknown

/** Options for a {@link FeatureManager}. */
export interface FeatureManagerOptions {
  /**
   * Custom scope serializer. Defaults to {@link defaultScopeSerializer}, which keys primitives by
   * value, objects by their `featureScopeId`/`id`, and everything else by JSON.
   */
  serializer?: ScopeSerializer
}

/** Sentinel used by the default serializer for an absent (`undefined`) scope — the "global" scope. */
const NULL_SCOPE_KEY = '__plinth_null_scope__'

/**
 * The default scope serializer — the `Feature::resolveScope` equivalent. Handles:
 *  - `undefined`/`null`: the global/null scope (a shared sentinel key).
 *  - primitives (`string`/`number`/`boolean`/`bigint`): keyed by `type:value` so `1` and `"1"`
 *    never collide.
 *  - objects exposing a `featureScopeIdentifier()` method: keyed by its return value (Pennant's
 *    `FeatureScopeable::toFeatureIdentifier` convention), checked first.
 *  - objects exposing a `featureScopeId` or `id` property: keyed by that identifier (the
 *    Eloquent-model convention).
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
    // the identity convention reflectively before falling back to JSON. A `featureScopeIdentifier()`
    // method (Pennant's `FeatureScopeable`) wins over the `featureScopeId`/`id` property.
    const record = scope as Record<string, unknown>
    const method = record['featureScopeIdentifier']
    if (typeof method === 'function') {
      return `id:${stringifyIdentifier((method as (this: unknown) => unknown).call(scope))}`
    }
    const identifier = record['featureScopeId'] ?? record['id']
    if (identifier !== undefined && identifier !== null) {
      return `id:${stringifyIdentifier(identifier)}`
    }
  }

  return `json:${JSON.stringify(scope)}`
}

/** Coerce a scope identifier (primitive or richer) to a stable string fragment for keying. */
function stringifyIdentifier(identifier: unknown): string {
  const kind = typeof identifier
  if (kind === 'string' || kind === 'number' || kind === 'boolean' || kind === 'bigint') {
    return (identifier as string | number | boolean | bigint).toString()
  }
  // `JSON.stringify` is typed to return `string` but yields `undefined` at runtime for
  // `undefined`/functions/symbols; widen so those identifiers key uniformly.
  const json = JSON.stringify(identifier) as string | undefined
  return json ?? 'undefined'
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

  /**
   * The default-scope resolver — set via {@link FeatureManager.resolveScopeUsing}. While `undefined`
   * the default scope is the global/null scope, preserving the no-argument behaviour of every query.
   */
  private scopeResolver: ScopeResolver | undefined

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

  /**
   * Set the resolver that supplies the *default* scope for any query made without an explicit one —
   * the `Feature::resolveScopeUsing` equivalent. Until set, the default scope is the global/null
   * scope (so `value('x')` behaves exactly as before). Pass `undefined` to clear it.
   */
  resolveScopeUsing(resolver: ScopeResolver | undefined): this {
    this.scopeResolver = resolver
    return this
  }

  /**
   * The default scope currently in effect — the result of the {@link FeatureManager.resolveScopeUsing}
   * resolver, or `undefined` (the global/null scope) when none is set. This is the scope a query
   * uses when called without an explicit one.
   */
  resolveScope(): unknown {
    return this.scopeResolver?.()
  }

  /**
   * Serialize `scope` to the stable string key under which its values are stored — the seam Laravel
   * exposes as `Feature::serializeScope`. The default scope is substituted first (so `scopeKey()`
   * keys the default scope), then the configured {@link ScopeSerializer} runs. Two scopes producing
   * the same key share storage; the default serializer keys by `featureScopeIdentifier()`/
   * `featureScopeId`/`id` when present, else a stable string form (primitives by `type:value`, other
   * objects by JSON).
   */
  scopeKey(scope?: unknown): string {
    return this.serializer(this.applyDefaultScope(scope))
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
    const effective = this.applyDefaultScope(scope)
    const key = this.serializer(effective)
    const bucket = this.bucketFor(name)

    if (bucket.has(key)) return bucket.get(key)

    const resolver = this.resolvers.get(name)
    const resolved = resolver === undefined ? false : await resolver(effective)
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
    this.bucketFor(name).set(this.scopeKey(scope), value)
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
    this.cache.get(name)?.delete(this.scopeKey(scope))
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
   * Resolve **every** defined feature for `scope` and return a name→value record — the
   * `Feature::all` equivalent. Each value is resolved through {@link FeatureManager.value}, so this
   * also warms (and reuses) the per-scope cache. Features whose value was forced via
   * {@link FeatureManager.activate} report that forced value.
   */
  async values(scope?: unknown): Promise<Record<string, unknown>> {
    const result: Record<string, unknown> = {}
    for (const name of this.resolvers.keys()) {
      result[name] = await this.value(name, scope)
    }
    return result
  }

  /**
   * Eagerly resolve and cache `names` (default: every defined feature) for `scope` — the
   * `Feature::load` equivalent. Re-resolves and overwrites any value already cached for those
   * features, mirroring Pennant's bulk hydration; use {@link FeatureManager.loadMissing} to skip
   * ones already resolved. Returns the resolved name→value record for convenience.
   */
  async load(names?: readonly string[], scope?: unknown): Promise<Record<string, unknown>> {
    const targets = names ?? [...this.resolvers.keys()]
    const result: Record<string, unknown> = {}
    for (const name of targets) {
      this.forget(name, scope)
      result[name] = await this.value(name, scope)
    }
    return result
  }

  /**
   * Like {@link FeatureManager.load}, but only resolves `names` (default: every defined feature) that
   * are **not** already cached for `scope` — the `Feature::loadMissing` equivalent. Already-resolved
   * (or forced) values are left untouched. Returns the resolved name→value record.
   */
  async loadMissing(names?: readonly string[], scope?: unknown): Promise<Record<string, unknown>> {
    const targets = names ?? [...this.resolvers.keys()]
    const result: Record<string, unknown> = {}
    for (const name of targets) {
      result[name] = await this.value(name, scope)
    }
    return result
  }

  /**
   * Clear stored values for `names` (default: every feature with stored values) across **all**
   * scopes — the `Feature::purge` equivalent. Differs from {@link FeatureManager.flushCache} only in
   * being selectable per feature; definitions survive and the next read re-resolves.
   */
  purge(names?: readonly string[]): this {
    if (names === undefined) {
      this.cache.clear()
      return this
    }
    for (const name of names) {
      this.cache.delete(name)
    }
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

  /**
   * Substitute the default scope when `scope` is `undefined`. An explicit `null` (the global scope)
   * is honoured as-is; only the absence of an argument triggers {@link FeatureManager.resolveScope}.
   */
  private applyDefaultScope(scope: unknown): unknown {
    return scope === undefined ? this.resolveScope() : scope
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

  /** {@link FeatureManager.values} bound to this scope. */
  values(): Promise<Record<string, unknown>> {
    return this.manager.values(this.scope)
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

  /** {@link FeatureManager.load} bound to this scope. */
  load(names?: readonly string[]): Promise<Record<string, unknown>> {
    return this.manager.load(names, this.scope)
  }

  /** {@link FeatureManager.loadMissing} bound to this scope. */
  loadMissing(names?: readonly string[]): Promise<Record<string, unknown>> {
    return this.manager.loadMissing(names, this.scope)
  }
}

/**
 * Hash an arbitrary `seed` string to a deterministic fraction in the half-open range `[0, 1)`. The
 * first 48 bits of a SHA-256 digest are read as an unsigned integer and divided by `2 ** 48`; SHA-256
 * spreads its input evenly, so fractions are well-distributed and — crucially — the same seed always
 * yields the same fraction. 48 bits sits safely inside `Number.MAX_SAFE_INTEGER` (53 bits), so no
 * precision is lost. This is the deterministic core both {@link variant} and {@link Lottery} share.
 */
export function seedFraction(seed: string): number {
  const digest = createHash('sha256').update(seed).digest()
  // Read 6 bytes (48 bits) big-endian. `readUIntBE` returns an exact integer for widths ≤ 6.
  return digest.readUIntBE(0, 6) / 2 ** 48
}

/**
 * Deterministically pick one of `values` for a given `seed` (typically a serialized scope key) — a
 * dependency-free, `Lottery`-style weighted selector. The same `seed` always returns the same
 * element, so a feature resolver can assign a stable variant per scope:
 *
 * ```ts
 * feature.define('button', (scope) =>
 *   variant(['control', 'red', 'green'], defaultScopeSerializer(scope)),
 * )
 * ```
 *
 * `weights` (optional) biases the selection: each entry is the relative weight of the value at the
 * same index, so `[8, 1, 1]` gives the first value an 80% share. Weights need not sum to one (they
 * are normalised) but must be non-negative with a positive total, and — when given — must match
 * `values` in length. With no `weights`, selection is uniform. Different seeds may land on different
 * values; identical seeds never do.
 *
 * @throws RangeError if `values` is empty, if `weights` length differs from `values`, or if the
 *   weights are negative or sum to a non-positive total.
 */
export function variant<T>(values: readonly T[], seed: string, weights?: readonly number[]): T {
  if (values.length === 0) {
    throw new RangeError('variant() requires at least one value to choose from.')
  }

  const fraction = seedFraction(seed)

  if (weights === undefined) {
    // Uniform: scale the fraction across the value count. `fraction < 1`, so `index < length`.
    return values[Math.floor(fraction * values.length)]!
  }

  if (weights.length !== values.length) {
    throw new RangeError(
      `variant() weights length (${weights.length}) must match values length (${values.length}).`,
    )
  }

  let total = 0
  for (const weight of weights) {
    if (weight < 0) throw new RangeError('variant() weights must be non-negative.')
    total += weight
  }
  if (total <= 0) throw new RangeError('variant() weights must sum to a positive total.')

  // Walk the cumulative distribution; the target lands in exactly one bucket because
  // `target < total`. A trailing weight of 0 can never be selected, matching intuition.
  const target = fraction * total
  let cumulative = 0
  for (const [index, weight] of weights.entries()) {
    cumulative += weight
    if (target < cumulative) return values[index]!
  }

  // Unreachable for `target < total`; return the last value as a defensive floor.
  return values.at(-1)!
}

/**
 * A deterministic two-outcome lottery — the Laravel `Illuminate\Support\Lottery` analogue, minus the
 * randomness. Constructed from odds (e.g. `Lottery.odds(1, 100)` for a 1-in-100 chance), it reports
 * whether a given `seed` *wins*. Because the verdict comes from {@link seedFraction}, the same seed
 * always wins or always loses — ideal for a stable per-scope rollout inside a feature resolver:
 *
 * ```ts
 * const rollout = Lottery.odds(1, 10) // 10% of scopes
 * feature.define('beta', (scope) => rollout.wins(defaultScopeSerializer(scope)))
 * ```
 */
export class Lottery {
  /**
   * @param chance The win probability in `[0, 1]`. A `seed` wins when its {@link seedFraction} falls
   *   below this value, so `0` never wins and `1` always wins.
   */
  private constructor(private readonly chance: number) {}

  /**
   * Build a lottery from integer-ish odds — `Lottery.odds(1, 100)` is a 1-in-100 (1%) chance, the
   * `Lottery::odds` equivalent. `outOf` defaults to `100`, so `Lottery.odds(25)` is 25%.
   *
   * @throws RangeError if `outOf` is not positive or `wins` is negative/greater than `outOf`.
   */
  static odds(wins: number, outOf = 100): Lottery {
    if (outOf <= 0) throw new RangeError('Lottery.odds() denominator must be positive.')
    if (wins < 0 || wins > outOf) {
      throw new RangeError('Lottery.odds() winning count must be within [0, outOf].')
    }
    return new Lottery(wins / outOf)
  }

  /** Build a lottery directly from a probability in `[0, 1]`. @throws RangeError if out of range. */
  static chance(probability: number): Lottery {
    if (probability < 0 || probability > 1) {
      throw new RangeError('Lottery.chance() probability must be within [0, 1].')
    }
    return new Lottery(probability)
  }

  /** Whether `seed` (typically a serialized scope key) wins. Deterministic per seed. */
  wins(seed: string): boolean {
    return seedFraction(seed) < this.chance
  }

  /** The negation of {@link Lottery.wins}. */
  loses(seed: string): boolean {
    return !this.wins(seed)
  }
}
