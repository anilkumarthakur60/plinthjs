/**
 * @plinthjs/pennant — the Laravel Pennant equivalent.
 *
 * Feature flags whose value is computed by a scope-aware resolver and cached per (feature, scope),
 * so a resolver runs once per scope. The {@link FeatureManager} answers `active`/`inactive`/`value`
 * (values may be richer than booleans — e.g. variant strings), aggregates them with `values`, eager-
 * loads via `load`/`loadMissing`, supports forced `activate`/`deactivate` overrides plus
 * `forget`/`purge`/`flushCache`, and exposes a fluent {@link ScopedFeatures} accessor via
 * {@link FeatureManager.for}. A {@link FeatureManager.resolveScopeUsing default-scope resolver} backs
 * queries made without an explicit scope, and {@link FeatureManager.scopeKey} is the serialization
 * seam. For stable, dependency-free per-scope rollouts, {@link variant} and {@link Lottery} pick an
 * outcome deterministically from a seeded {@link seedFraction}. Nothing here reads the wall clock —
 * resolution caching is keyed purely on the serialized scope, so behaviour is deterministic in tests.
 */

/** The Plinth version this build of `pennant` ships with. */
export const VERSION = '0.1.0'

export {
  defaultScopeSerializer,
  FeatureManager,
  type FeatureManagerOptions,
  type FeatureResolver,
  Lottery,
  ScopedFeatures,
  type ScopeResolver,
  type ScopeSerializer,
  seedFraction,
  variant,
} from './feature-manager'
