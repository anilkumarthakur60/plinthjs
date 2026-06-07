/**
 * `Application` — the kernel. A {@link Container} that also owns configuration and the service
 * provider lifecycle (register-all, then boot-all). The Laravel `Illuminate\Foundation\Application`
 * equivalent, minus the HTTP layer (which arrives with the Nest runtime in Tier 3).
 */
import { Config } from './config'
import { Container } from './container'

import type { ServiceProvider, ServiceProviderClass } from './provider'

export interface ApplicationOptions {
  /** Initial configuration tree (the merged `config/*` equivalent). */
  config?: Record<string, unknown>
  /** Absolute path to the application root, if known. */
  basePath?: string
}

/** Token for resolving the application/config from the container. */
// The explicit `: symbol` annotations are mandated by `isolatedDeclarations` (TS9010) for these
// exported consts; ESLint's no-inferrable-types disagrees, so it is disabled on these two lines.
// eslint-disable-next-line @typescript-eslint/no-inferrable-types -- required by isolatedDeclarations (TS9010) for exported const
export const APP: symbol = Symbol('mason.app')
// eslint-disable-next-line @typescript-eslint/no-inferrable-types -- required by isolatedDeclarations (TS9010) for exported const
export const CONFIG: symbol = Symbol('mason.config')

export class Application extends Container {
  readonly config: Config
  readonly basePath: string | undefined

  private readonly providers: ServiceProvider[] = []
  private booted = false

  constructor(options: ApplicationOptions = {}) {
    super()
    this.config = new Config(options.config ?? {})
    this.basePath = options.basePath
    // Make the app and config resolvable from within the container.
    this.instance(APP, this)
    this.instance(Application, this)
    this.instance(CONFIG, this.config)
    this.instance(Config, this.config)
  }

  /** Instantiate (if needed), record, and `register()` a provider. */
  async register(provider: ServiceProviderClass | ServiceProvider): Promise<ServiceProvider> {
    const instance = typeof provider === 'function' ? new provider(this) : provider
    this.providers.push(instance)
    await instance.register()
    // If we register after the app has already booted, boot this provider immediately.
    if (this.booted) {
      await instance.boot()
    }
    return instance
  }

  /** Register many providers (all `register()` first), then boot the application. */
  async bootstrapWith(providers: ServiceProviderClass[]): Promise<this> {
    for (const provider of providers) {
      const instance = new provider(this)
      this.providers.push(instance)
      await instance.register()
    }
    await this.boot()
    return this
  }

  /** Boot every registered provider exactly once. */
  async boot(): Promise<this> {
    if (this.booted) return this
    for (const provider of this.providers) {
      await provider.boot()
    }
    this.booted = true
    return this
  }

  isBooted(): boolean {
    return this.booted
  }

  /** The registered providers (a copy). */
  getProviders(): readonly ServiceProvider[] {
    return [...this.providers]
  }
}
