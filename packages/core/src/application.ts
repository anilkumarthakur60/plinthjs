/**
 * `Application` — the kernel. A {@link Container} that also owns configuration and the service
 * provider lifecycle (register-all, then boot-all). The Laravel `Illuminate\Foundation\Application`
 * equivalent, minus the HTTP layer (which arrives with the Nest runtime in Tier 3).
 */
import { Config, env } from './config'
import { Container } from './container'

import type { ServiceProvider, ServiceProviderClass } from './provider'

/** A lifecycle callback fired around the boot phase, receiving the application. */
export type BootCallback = (app: Application) => void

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
  private readonly bootingCallbacks: BootCallback[] = []
  private readonly bootedCallbacks: BootCallback[] = []
  private hasBooted = false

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
    if (this.hasBooted) {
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

  /** Boot every registered provider exactly once, firing booting/booted callbacks around it. */
  async boot(): Promise<this> {
    if (this.hasBooted) return this
    this.fireAppCallbacks(this.bootingCallbacks)
    for (const provider of this.providers) {
      await provider.boot()
    }
    this.hasBooted = true
    this.fireAppCallbacks(this.bootedCallbacks)
    return this
  }

  isBooted(): boolean {
    return this.hasBooted
  }

  /**
   * Register a callback to run just before the application boots. If the app has already booted,
   * the callback will only run on a subsequent (re)boot (the Laravel `booting()` semantics).
   */
  booting(callback: BootCallback): this {
    this.bootingCallbacks.push(callback)
    return this
  }

  /**
   * Register a callback to run just after the application boots — fired immediately if the app
   * has already booted (the Laravel `booted()` semantics).
   */
  booted(callback: BootCallback): this {
    this.bootedCallbacks.push(callback)
    if (this.hasBooted) callback(this)
    return this
  }

  /** The registered providers (a copy). */
  getProviders(): readonly ServiceProvider[] {
    return [...this.providers]
  }

  // --- Environment ---------------------------------------------------------

  /**
   * With no arguments, return the current environment name (`config('app.env')`, falling back to
   * the `APP_ENV` variable, then `'production'`). With one or more names, return whether the
   * current environment matches any of them — the Laravel `App::environment()` dual signature.
   */
  environment(): string
  environment(...names: string[]): boolean
  environment(...names: string[]): string | boolean {
    const configured = this.config.get<string | undefined>('app.env')
    const current = configured ?? String(env('APP_ENV', 'production'))
    if (names.length === 0) return current
    return names.includes(current)
  }

  /** Is the application running in the `production` environment? */
  isProduction(): boolean {
    return this.environment('production')
  }

  /** Is the application running in the `local` environment? */
  isLocal(): boolean {
    return this.environment('local')
  }

  /** Is the application running the unit tests (the `testing` environment)? */
  runningUnitTests(): boolean {
    return this.environment('testing')
  }

  private fireAppCallbacks(callbacks: readonly BootCallback[]): void {
    // Iterate by a fixed length so a callback registering further callbacks does not affect this
    // pass (mirrors PHP's copy-on-write `foreach` semantics in the Laravel original).
    const count = callbacks.length
    for (let i = 0; i < count; i++) {
      callbacks[i]!(this)
    }
  }
}
