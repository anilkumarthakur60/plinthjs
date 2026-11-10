/**
 * `Socialite` — the OAuth provider manager, the Laravel `Laravel\Socialite\SocialiteManager` (the
 * `Socialite` facade) equivalent. It resolves named drivers to {@link AbstractProvider} instances:
 * the built-ins `github`/`google` (their concrete subclasses) and a generic `oauth2` driver (a bare
 * {@link AbstractProvider} configured entirely from config). Applications register extra drivers with
 * {@link Socialite.extend}. Drivers are built from a per-name config map and cached after first use.
 */

import { AbstractProvider } from './provider'
import { GithubProvider, GoogleProvider } from './providers'

import type { ProviderConfig } from './provider'
import type { DriverCredentials } from './providers'
import type { HttpClient } from '@plinthjs/http-client'

/**
 * Per-driver configuration the manager builds providers from — the `config/services.php` entries.
 * Built-in drivers (`github`/`google`) need only {@link DriverCredentials}; the generic `oauth2`
 * driver needs the full {@link ProviderConfig} (its endpoints aren't preset). A custom driver
 * registered via {@link Socialite.extend} reads whatever its factory expects.
 */
export type DriverConfig = DriverCredentials | ProviderConfig

/**
 * A driver factory — builds an {@link AbstractProvider} from this driver's config entry (or
 * `undefined` when none was provided), with the shared {@link HttpClient} to inject. The Laravel
 * `Socialite::extend($name, $callback)` closure.
 */
export type DriverFactory = (
  config: DriverConfig | undefined,
  http: HttpClient | undefined,
) => AbstractProvider

/** Options for the {@link Socialite} manager. */
export interface SocialiteOptions {
  /** Per-driver config entries, keyed by driver name. The `config/services.php` map. */
  config?: Record<string, DriverConfig>
  /** A shared {@link HttpClient} injected into every built driver. Inject a faked one in tests. */
  http?: HttpClient
}

/** Read a {@link DriverCredentials} from a driver config entry, erroring on the missing required keys. */
function asCredentials(name: string, config: DriverConfig | undefined): DriverCredentials {
  if (config === undefined) {
    throw new Error(`Socialite driver [${name}] has no configuration.`)
  }
  return config
}

/** Read a full {@link ProviderConfig} from a driver config entry, erroring when endpoints are missing. */
function asProviderConfig(name: string, config: DriverConfig | undefined): ProviderConfig {
  if (config === undefined || !('authUrl' in config)) {
    throw new Error(
      `Socialite driver [${name}] requires a full provider configuration (authUrl/tokenUrl/userUrl).`,
    )
  }
  return config
}

/**
 * `Socialite` — resolves and caches OAuth providers by driver name, the Laravel `SocialiteManager`
 * equivalent. Application code calls {@link Socialite.driver}; the manager builds the provider from the
 * registered factory and its config entry once, then reuses it.
 */
export class Socialite {
  private readonly driverConfig: Record<string, DriverConfig>
  private readonly http?: HttpClient
  private readonly factories = new Map<string, DriverFactory>()
  private readonly resolved = new Map<string, AbstractProvider>()

  /**
   * @param options Per-driver config entries and an optional shared {@link HttpClient} injected into
   *                every built provider (pass a faked client in tests).
   */
  constructor(options: SocialiteOptions = {}) {
    this.driverConfig = { ...options.config }
    if (options.http !== undefined) this.http = options.http
    this.factories.set(
      'github',
      (config, http) => new GithubProvider(withHttp(asCredentials('github', config), http)),
    )
    this.factories.set(
      'google',
      (config, http) => new GoogleProvider(withHttp(asCredentials('google', config), http)),
    )
    this.factories.set(
      'oauth2',
      (config, http) => new AbstractProvider(withHttp(asProviderConfig('oauth2', config), http)),
    )
  }

  /**
   * Register (or replace) a driver factory under `name` — the Laravel `Socialite::extend($name, fn)`
   * equivalent. Drops any cached provider for that name so the next resolution rebuilds it. Chainable.
   */
  extend(name: string, factory: DriverFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the OAuth provider for driver `name`, building it from the registered factory and config
   * entry on first use and caching it — the Laravel `Socialite::driver($name)` equivalent. Throws when
   * no factory is registered for the name.
   */
  driver(name: string): AbstractProvider {
    const cached = this.resolved.get(name)
    if (cached !== undefined) return cached

    const factory = this.factories.get(name)
    if (factory === undefined) {
      throw new Error(`Socialite driver [${name}] is not supported.`)
    }
    const provider = factory(this.driverConfig[name], this.http)
    this.resolved.set(name, provider)
    return provider
  }

  /** Whether a driver factory is registered under `name`. */
  hasDriver(name: string): boolean {
    return this.factories.has(name)
  }
}

/** Attach the shared {@link HttpClient} to a credentials/config entry unless it already carries one. */
function withHttp<T extends { http?: HttpClient }>(config: T, http: HttpClient | undefined): T {
  if (http === undefined || config.http !== undefined) return config
  return { ...config, http }
}
