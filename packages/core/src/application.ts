/**
 * `Application` — the kernel. A {@link Container} that also owns configuration and the service
 * provider lifecycle (register-all, then boot-all). The Laravel `Illuminate\Foundation\Application`
 * equivalent, minus the HTTP layer (which lives in `@plinthjs/http`, built over `node:http`).
 */
import path from 'node:path'

import { Config, env } from './config'
import { Container } from './container'

import type { Identifier } from './container'
import type { PublishableEntry, ServiceProvider, ServiceProviderClass } from './provider'

/** A lifecycle callback fired around the boot phase, receiving the application. */
export type BootCallback = (app: Application) => void

/** A terminating callback, run (in registration order) when the app {@link Application.terminate}s. */
export type TerminatingCallback = (app: Application) => void | Promise<void>

/** The payload recorded while the application is in maintenance mode (process-local). */
export interface MaintenancePayload {
  /** Optional message describing why the app is down. */
  message?: string
  /** Optional number of seconds clients should wait before retrying. */
  retryAfter?: number
}

export interface ApplicationOptions {
  /** Initial configuration tree (the merged `config/*` equivalent). */
  config?: Record<string, unknown>
  /** Absolute path to the application root, if known. */
  basePath?: string
  /** Force the {@link Application.runningInConsole} seam on or off (default: auto-detected). */
  runningInConsole?: boolean
}

/**
 * The Plinth framework version this build ships with — matching the package version, the constant
 * behind {@link Application.version} (the Laravel `Application::VERSION` equivalent).
 */
export const VERSION = '0.1.0'

/** Token for resolving the application/config from the container. */
// The explicit `: symbol` annotations are mandated by `isolatedDeclarations` (TS9010) for these
// exported consts; ESLint's no-inferrable-types disagrees, so it is disabled on these two lines.
// eslint-disable-next-line @typescript-eslint/no-inferrable-types -- required by isolatedDeclarations (TS9010) for exported const
export const APP: symbol = Symbol('plinth.app')
// eslint-disable-next-line @typescript-eslint/no-inferrable-types -- required by isolatedDeclarations (TS9010) for exported const
export const CONFIG: symbol = Symbol('plinth.config')

export class Application extends Container {
  readonly config: Config
  readonly basePath: string | undefined

  private readonly providers: ServiceProvider[] = []
  private readonly registeredProviders = new Set<ServiceProvider>()
  private readonly deferredServices = new Map<string | symbol, ServiceProvider>()
  private readonly bootingCallbacks: BootCallback[] = []
  private readonly bootedCallbacks: BootCallback[] = []
  private readonly terminatingCallbacks: TerminatingCallback[] = []
  private hasBooted = false
  private consoleFlag: boolean | undefined
  private maintenance: MaintenancePayload | undefined

  /** group → providers that contribute to it (insertion-ordered, de-duplicated). */
  private readonly publishGroups = new Map<string, Set<ServiceProvider>>()
  /** provider → its recorded source→destination publish entries (in declaration order). */
  private readonly publishEntries = new Map<ServiceProvider, PublishableEntry[]>()
  /** provider → group → indices into that provider's {@link publishEntries} list. */
  private readonly publishGroupEntries = new Map<ServiceProvider, Map<string, number[]>>()

  constructor(options: ApplicationOptions = {}) {
    super()
    this.config = new Config(options.config ?? {})
    this.basePath = options.basePath
    this.consoleFlag = options.runningInConsole
    // Make the app and config resolvable from within the container.
    this.instance(APP, this)
    this.instance(Application, this)
    this.instance(CONFIG, this.config)
    this.instance(Config, this.config)
  }

  /** The Plinth framework version string — the Laravel `App::version()` equivalent. */
  version(): string {
    return VERSION
  }

  /**
   * Instantiate (if needed), record, and `register()` a provider. Registering a provider
   * explicitly always registers it eagerly — deferral applies only to the {@link bootstrapWith}
   * provider list. A provider already registered (by identity) is returned without re-registering.
   */
  async register(provider: ServiceProviderClass | ServiceProvider): Promise<ServiceProvider> {
    const instance = typeof provider === 'function' ? new provider(this) : provider
    if (this.registeredProviders.has(instance)) return instance
    this.providers.push(instance)
    this.registeredProviders.add(instance)
    await instance.register()
    // If we register after the app has already booted, boot this provider immediately.
    if (this.hasBooted) {
      await instance.boot()
    }
    return instance
  }

  /**
   * Register many providers (all `register()` first), then boot the application. Deferred providers
   * are *not* registered here: their {@link ServiceProvider.provides provided} abstracts are
   * recorded so they register lazily on first resolution (see {@link make}).
   */
  async bootstrapWith(providers: ServiceProviderClass[]): Promise<this> {
    for (const provider of providers) {
      const instance = new provider(this)
      if (instance.isDeferred()) {
        this.markDeferred(instance)
      } else {
        await this.register(instance)
      }
    }
    await this.boot()
    return this
  }

  /** Record a deferred provider's provided abstracts so they trigger lazy registration. */
  private markDeferred(provider: ServiceProvider): void {
    for (const abstract of provider.provides()) {
      this.deferredServices.set(abstract, provider)
    }
  }

  /**
   * Register a deferred provider now (the Laravel `registerDeferredProvider`): runs its
   * `register()`, records it, drops all of its provided abstracts from the deferred map, and
   * `boot()`s it when the application has already booted. Idempotent per provider instance.
   */
  async registerDeferredProvider(provider: ServiceProvider): Promise<ServiceProvider> {
    for (const abstract of provider.provides()) {
      this.deferredServices.delete(abstract)
    }
    return this.register(provider)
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

  // --- Deferred providers --------------------------------------------------

  /**
   * Resolve an identifier, registering any {@link ServiceProvider.isDeferred deferred} provider
   * that provides it first. Overrides {@link Container.make} additively: an abstract that is not
   * yet bound but is provided by a known deferred provider triggers that provider's lazy
   * registration before resolution proceeds exactly as before.
   *
   * Deviation from Laravel: the container's `make` is synchronous, so a deferred provider's
   * `register()` (and its `boot()`, when the app has already booted) is invoked synchronously here
   * — any promise it returns is not awaited on this path. Deferred providers resolved lazily via
   * `make` must therefore establish their bindings synchronously (the common case). Use
   * {@link registerDeferredProvider} directly when async registration must be awaited.
   */
  override make<T>(abstract: Identifier<T>, params: Record<string, unknown> = {}): T {
    if (
      (typeof abstract === 'string' || typeof abstract === 'symbol') &&
      this.deferredServices.has(abstract) &&
      !this.bound(abstract)
    ) {
      this.loadDeferredProviderSync(this.deferredServices.get(abstract)!)
    }
    return super.make<T>(abstract, params)
  }

  /** Is `abstract` provided by a registered-but-deferred provider that has not yet loaded? */
  isDeferredService(abstract: string | symbol): boolean {
    return this.deferredServices.has(abstract)
  }

  /** Synchronous deferred registration used by the {@link make} resolve hook. */
  private loadDeferredProviderSync(provider: ServiceProvider): void {
    for (const abstract of provider.provides()) {
      this.deferredServices.delete(abstract)
    }
    if (this.registeredProviders.has(provider)) return
    this.providers.push(provider)
    this.registeredProviders.add(provider)
    settle(provider.register())
    if (this.hasBooted) settle(provider.boot())
  }

  // --- Asset publishing ----------------------------------------------------

  /**
   * Record `from → to` publishable path mappings for `provider`, optionally tagged under one or
   * more groups (the backing store for {@link ServiceProvider.publishes}). Plinth records the
   * publish *intent* only — copying files is a CLI concern, so no filesystem access happens here.
   */
  registerPublishable(
    provider: ServiceProviderClass,
    paths: Record<string, string>,
    group?: string | string[],
  ): void {
    const instance = this.findProvider(provider) ?? new provider(this)
    const entries = this.publishEntries.get(instance) ?? []
    const groups = group === undefined ? [] : Array.isArray(group) ? group : [group]
    const groupIndex = this.publishGroupEntries.get(instance) ?? new Map<string, number[]>()

    for (const from of Object.keys(paths)) {
      const index = entries.length
      entries.push({ from, to: paths[from]! })
      for (const name of groups) {
        const providers = this.publishGroups.get(name) ?? new Set<ServiceProvider>()
        providers.add(instance)
        this.publishGroups.set(name, providers)
        const indices = groupIndex.get(name) ?? []
        indices.push(index)
        groupIndex.set(name, indices)
      }
    }

    this.publishEntries.set(instance, entries)
    this.publishGroupEntries.set(instance, groupIndex)
  }

  /**
   * The recorded publishable `from → to` entries, optionally narrowed to a `provider` and/or a
   * `group`. With no arguments, returns every entry across all providers (the Laravel
   * `ServiceProvider::pathsToPublish` shape).
   */
  publishablePaths(provider?: ServiceProviderClass, group?: string): PublishableEntry[] {
    const out: PublishableEntry[] = []
    for (const [instance, entries] of this.publishEntries) {
      if (provider !== undefined && !(instance instanceof provider)) continue
      if (group === undefined) {
        out.push(...entries)
        continue
      }
      const indices = this.publishGroupEntries.get(instance)?.get(group) ?? []
      for (const index of indices) {
        out.push(entries[index]!)
      }
    }
    return out
  }

  /** The names of every registered publish group (the Laravel `publishableGroups`). */
  publishableGroups(): string[] {
    return [...this.publishGroups.keys()]
  }

  /** Find an already-registered provider instance of the given class, if any. */
  private findProvider(provider: ServiceProviderClass): ServiceProvider | undefined {
    for (const instance of this.providers) {
      if (instance instanceof provider) return instance
    }
    for (const instance of this.deferredServices.values()) {
      if (instance instanceof provider) return instance
    }
    return undefined
  }

  // --- Termination ---------------------------------------------------------

  /**
   * Register a callback to run when the application {@link terminate}s — the Laravel terminable
   * lifecycle, used to flush buffers, close connections, etc. after a response is sent.
   */
  terminating(callback: TerminatingCallback): this {
    this.terminatingCallbacks.push(callback)
    return this
  }

  /** Run every registered terminating callback in registration order (awaiting async ones). */
  async terminate(): Promise<this> {
    // Snapshot by length so a callback registering further callbacks does not extend this pass.
    const count = this.terminatingCallbacks.length
    for (let i = 0; i < count; i++) {
      await this.terminatingCallbacks[i]!(this)
    }
    return this
  }

  // --- Console -------------------------------------------------------------

  /**
   * Whether the application is running from the command line. A settable seam: defaults to the
   * `runningInConsole` option if provided, else auto-detects via `process.argv`. Override it for
   * tests with {@link setRunningInConsole}.
   */
  runningInConsole(): boolean {
    if (this.consoleFlag !== undefined) return this.consoleFlag
    const argv: string[] | undefined = typeof process === 'undefined' ? undefined : process.argv
    return argv !== undefined && argv.length > 0
  }

  /** Force {@link runningInConsole} on or off; pass `undefined` to restore auto-detection. */
  setRunningInConsole(value: boolean | undefined): this {
    this.consoleFlag = value
    return this
  }

  // --- Maintenance mode ----------------------------------------------------

  /**
   * Put the application into maintenance mode (process-local, in-memory — there is no shared
   * `down` file as in Laravel; this seam is per-process and resets on restart).
   */
  down(payload?: MaintenancePayload): this {
    this.maintenance = payload ?? {}
    return this
  }

  /** Bring the application out of maintenance mode. */
  up(): this {
    this.maintenance = undefined
    return this
  }

  /** Whether the application is currently in maintenance mode (process-local flag). */
  isDownForMaintenance(): boolean {
    return this.maintenance !== undefined
  }

  /** The payload passed to {@link down}, or `undefined` when not in maintenance mode. */
  maintenanceData(): MaintenancePayload | undefined {
    return this.maintenance
  }

  // --- Paths ---------------------------------------------------------------

  /**
   * Join `segments` onto the application root. The root is the `basePath` option when set, else
   * `process.cwd()`. Pure/derivable — no filesystem access. (Laravel exposes this as `basePath()`;
   * here `basePath` is a readonly property, so the joiner lives under `path()`.)
   */
  path(...segments: string[]): string {
    return path.join(this.resolveBasePath(), ...segments)
  }

  /** The `config/` directory (optionally joined with further segments). */
  configPath(...segments: string[]): string {
    return path.join(this.resolveBasePath(), 'config', ...segments)
  }

  /** The `storage/` directory (optionally joined with further segments). */
  storagePath(...segments: string[]): string {
    return path.join(this.resolveBasePath(), 'storage', ...segments)
  }

  /** The `database/` directory (optionally joined with further segments). */
  databasePath(...segments: string[]): string {
    return path.join(this.resolveBasePath(), 'database', ...segments)
  }

  /** The `public/` directory (optionally joined with further segments). */
  publicPath(...segments: string[]): string {
    return path.join(this.resolveBasePath(), 'public', ...segments)
  }

  /** The `bootstrap/` directory (optionally joined with further segments). */
  bootstrapPath(...segments: string[]): string {
    return path.join(this.resolveBasePath(), 'bootstrap', ...segments)
  }

  /** The `resources/` directory (optionally joined with further segments). */
  resourcePath(...segments: string[]): string {
    return path.join(this.resolveBasePath(), 'resources', ...segments)
  }

  private resolveBasePath(): string {
    if (this.basePath !== undefined) return this.basePath
    return typeof process === 'undefined' ? '' : process.cwd()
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

/**
 * Discard a provider lifecycle result on the synchronous deferred-resolution path: a `void` return
 * is a no-op, while a stray promise gets a no-op rejection handler so it never surfaces as an
 * unhandled rejection (it is intentionally not awaited — `make` is synchronous). Passing the value
 * to this function also satisfies the no-floating-promises rule.
 */
function settle(result: void | Promise<void>): void {
  if (result instanceof Promise) {
    result.catch(() => {
      /* swallow: the sync resolve path cannot propagate this; callers must register synchronously */
    })
  }
}
