/**
 * Service providers — the convention layer over the container.
 * A provider registers bindings in {@link ServiceProvider.register} and performs post-registration
 * wiring in {@link ServiceProvider.boot}. Both may be async.
 */
import { isPlainObject } from '@plinthjs/support'

import type { Application } from './application'

/**
 * A single source → destination path mapping recorded by {@link ServiceProvider.publishes}.
 * Both paths are opaque strings; the framework records the publish *intent* only — copying the
 * files is a CLI concern (Plinth performs no filesystem access here).
 */
export interface PublishableEntry {
  /** Absolute (or otherwise resolvable) path to the source asset. */
  from: string
  /** Path the asset should be published to. */
  to: string
}

export abstract class ServiceProvider {
  /**
   * Set to `true` (or override {@link isDeferred}) to mark this provider deferred: the
   * {@link Application} will not register it eagerly, but lazily on first resolution of one of the
   * abstracts named by {@link provides}. Mirrors Laravel's `DeferrableProvider`.
   */
  protected deferred = false

  constructor(protected readonly app: Application) {}

  /** Bind services into the container. Runs for every provider before any `boot()`. */
  register(): void | Promise<void> {
    /* no-op: optional hook, overridden by concrete providers that register bindings */
  }

  /** Wire things together once all providers have registered. */
  boot(): void | Promise<void> {
    /* no-op: optional hook, overridden by concrete providers that need post-register wiring */
  }

  /**
   * The abstracts this provider lazily binds (the Laravel `DeferrableProvider::provides`). Only
   * consulted when the provider {@link isDeferred deferred}; resolving any of these via the
   * container triggers the provider's lazy registration. Defaults to none.
   */
  provides(): (string | symbol)[] {
    return []
  }

  /**
   * Whether this provider should be registered lazily. Defaults to the {@link deferred} flag;
   * override for dynamic behaviour. A deferred provider must list its bindings in {@link provides}.
   */
  isDeferred(): boolean {
    return this.deferred
  }

  /**
   * Record `from → to` path mappings as publishable assets, optionally under one or more groups
   * (the Laravel `publishes()`), so a CLI can later copy them. Plinth records the intent only and
   * performs no filesystem access. Returns `this` for chaining.
   */
  publishes(paths: Record<string, string>, group?: string | string[]): this {
    this.app.registerPublishable(this.constructor as ServiceProviderClass, paths, group)
    return this
  }

  /**
   * Deep-merge a `defaults` config object into the application {@link Config} at `key` *without*
   * overriding values already present (the Laravel `mergeConfigFrom`).
   *
   * Deviation from Laravel: Laravel reads the defaults from a config *file* path; core has no
   * file loader (and nothing to load views/routes/translations from either — those helpers are
   * intentionally out of scope), so this takes the defaults object directly.
   */
  mergeConfigFrom(defaults: Record<string, unknown>, key: string): void {
    const existing = this.app.config.get(key)
    const base = isPlainObject(existing) ? existing : {}
    this.app.config.set(key, mergeMissing(base, defaults))
  }
}

/**
 * Deep-merge `defaults` into `base`, keeping any value already present in `base` (recursing into
 * plain-object values, where `base` again wins on conflict). Returns a fresh object.
 */
function mergeMissing(
  base: Record<PropertyKey, unknown>,
  defaults: Record<string, unknown>,
): Record<PropertyKey, unknown> {
  const out: Record<PropertyKey, unknown> = { ...base }
  for (const key of Object.keys(defaults)) {
    const incoming = defaults[key]
    const current = out[key]
    if (isPlainObject(current) && isPlainObject(incoming)) {
      out[key] = mergeMissing(current, incoming)
    } else if (!(key in out)) {
      out[key] = incoming
    }
  }
  return out
}

export type ServiceProviderClass = new (app: Application) => ServiceProvider
