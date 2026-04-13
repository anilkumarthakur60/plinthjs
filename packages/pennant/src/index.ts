/**
 * @mason/pennant — the Laravel Pennant equivalent.
 *
 * Feature flags whose value is computed by a scope-aware resolver and cached per (feature, scope),
 * so a resolver runs once per scope. The {@link FeatureManager} answers `active`/`inactive`/`value`
 * (values may be richer than booleans — e.g. variant strings), supports forced
 * `activate`/`deactivate` overrides, `forget`/`flushCache`, and a fluent {@link ScopedFeatures}
 * accessor via {@link FeatureManager.for}. Nothing here reads the wall clock — resolution caching is
 * keyed purely on the serialized scope, so behaviour is deterministic in tests.
 */

/** The Mason version this build of `pennant` ships with. */
export const VERSION = '0.1.0'

export {
  defaultScopeSerializer,
  FeatureManager,
  type FeatureManagerOptions,
  type FeatureResolver,
  ScopedFeatures,
  type ScopeSerializer,
} from './feature-manager'
