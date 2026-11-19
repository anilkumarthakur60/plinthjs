/**
 * `OAuthClient` - the OAuth provider manager, the conventional API (the
 * `OAuthClient` facade) equivalent. It resolves named drivers to {@link AbstractProvider} instances:
 * the built-ins `github`/`google` (their concrete subclasses) and a generic `oauth2` driver (a bare
 * {@link AbstractProvider} configured entirely from config). Applications register extra drivers with
 * {@link OAuthClient.extend}. Drivers are built from a per-name config map.
 */

import { AbstractProvider } from './provider'
import { GithubProvider, GoogleProvider } from './providers'

import type { ProviderConfig } from './provider'
import type { DriverCredentials } from './providers'
import type { HttpClient } from '@plinthjs/http-client'

/**
 * Per-driver configuration the manager builds providers from.
 * Built-in drivers (`github`/`google`) need only {@link DriverCredentials}; the generic `oauth2`
 * driver needs the full {@link ProviderConfig} (its endpoints aren't preset). A custom driver
 * registered via {@link OAuthClient.extend} reads whatever its factory expects.
 */
export type DriverConfig = DriverCredentials | ProviderConfig

/**
 * A driver factory - builds an {@link AbstractProvider} from this driver's config entry (or
 * `undefined` when none was provided), with the shared {@link HttpClient} to inject. The conventional
 * `OAuthClient::extend($name, $callback)` closure.
 */
export type DriverFactory = (
  config: DriverConfig | undefined,
  http: HttpClient | undefined,
) => AbstractProvider

/** Options for the {@link OAuthClient} manager. */
export interface OAuthClientOptions {
  /** Per-driver config entries, keyed by driver name. */
  config?: Record<string, DriverConfig>
  /** A shared {@link HttpClient} injected into every built driver. Inject a faked one in tests. */
  http?: HttpClient
}

/** Read a {@link DriverCredentials} from a driver config entry, erroring on the missing required keys. */
function asCredentials(name: string, config: DriverConfig | undefined): DriverCredentials {
  if (config === undefined) {
    throw new Error(`OAuthClient driver [${name}] has no configuration.`)
  }
  return config
}

/** Read a full {@link ProviderConfig} from a driver config entry, erroring when endpoints are missing. */
function asProviderConfig(name: string, config: DriverConfig | undefined): ProviderConfig {
  if (config === undefined || !('authUrl' in config)) {
    throw new Error(
      `OAuthClient driver [${name}] requires a full provider configuration (authUrl/tokenUrl/userUrl).`,
    )
  }
  return config
}

/**
 * `OAuthClient` - resolves OAuth providers by driver name, the `OAuthClientManager`
 * equivalent. Application code calls {@link OAuthClient.driver}; the manager builds a fresh provider from the
 * registered factory and its config entry each time.
 */
export class OAuthClient {
  private readonly driverConfig: Record<string, DriverConfig>
  private readonly http?: HttpClient
  private readonly factories = new Map<string, DriverFactory>()

  /**
   * @param options Per-driver config entries and an optional shared {@link HttpClient} injected into
   *                every built provider (pass a faked client in tests).
   */
  constructor(options: OAuthClientOptions = {}) {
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
   * Register (or replace) a driver factory under `name` - the `OAuthClient::extend($name, fn)`
   * equivalent. Chainable.
   */
  extend(name: string, factory: DriverFactory): this {
    this.factories.set(name, factory)
    return this
  }

  /**
   * Build a fresh provider for driver `name` from the registered factory and config entry. A new
   * instance every call, so `scopes()`, `with()`, `stateless()` and `enablePkce()` never leak
   * between concurrent requests. Throws when no factory is registered for the name.
   */
  driver(name: string): AbstractProvider {
    const factory = this.factories.get(name)
    if (factory === undefined) {
      throw new Error(`OAuthClient driver [${name}] is not supported.`)
    }
    return factory(this.driverConfig[name], this.http)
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
