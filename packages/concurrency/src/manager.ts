/**
 * The {@link ConcurrencyManager} — the `Illuminate\Concurrency\ConcurrencyManager` equivalent,
 * shaped like the repo's other managers (e.g. `@plinthjs/cache`'s `CacheManager`). It resolves named
 * {@link ConcurrencyDriver}s from a registry of factories (building each on first use and caching the
 * instance) and tracks a default driver, mirroring Laravel's `Concurrency::driver('process')`.
 *
 * Two drivers are registered up front: `'async'` (the default {@link AsyncDriver}, cooperative on the
 * event loop) and `'worker'` (the {@link WorkerDriver}, true thread parallelism). Applications add
 * their own with {@link ConcurrencyManager.extend}. The manager itself implements
 * {@link ConcurrencyDriver}, delegating `run`/`defer` to the default driver, so it is a drop-in for
 * the top-level {@link Concurrency} facade.
 */

import { AsyncDriver } from './async-driver'
import { WorkerDriver } from './worker-driver'

import type { Batch, BatchResult, ConcurrencyDriver, DeferHandle } from './driver'

/** Builds a {@link ConcurrencyDriver} for a named driver on demand — the driver closure equivalent. */
export type DriverFactory = () => ConcurrencyDriver

/** Options for a {@link ConcurrencyManager} — the `config/concurrency.php` equivalent. */
export interface ConcurrencyManagerOptions {
  /** The driver name {@link ConcurrencyManager.driver} resolves when called with no argument. */
  default?: string
  /** Per-job timeout (ms) forwarded to the built-in `worker` driver; omit to wait indefinitely. */
  workerTimeoutMs?: number
  /** Extra driver factories registered up front, alongside the built-in `async`/`worker` drivers. */
  drivers?: Record<string, DriverFactory>
}

/** The default driver name when none is configured — Laravel's default-driver equivalent. */
const DEFAULT_DRIVER = 'async'

/**
 * `ConcurrencyManager` — resolves and caches named {@link ConcurrencyDriver}s and delegates its own
 * `run`/`defer` to the default driver. The `Illuminate\Concurrency\ConcurrencyManager` equivalent.
 */
export class ConcurrencyManager implements ConcurrencyDriver {
  private readonly defaultDriver: string
  private readonly factories = new Map<string, DriverFactory>()
  private readonly resolved = new Map<string, ConcurrencyDriver>()

  /**
   * @param options Injects the default driver name (`'async'` when omitted), the `worker` driver's
   *                timeout, and any extra driver factories.
   */
  constructor(options: ConcurrencyManagerOptions = {}) {
    this.defaultDriver = options.default ?? DEFAULT_DRIVER
    const workerOptions =
      options.workerTimeoutMs === undefined ? {} : { timeoutMs: options.workerTimeoutMs }
    this.factories.set('async', () => new AsyncDriver())
    this.factories.set('worker', () => new WorkerDriver(workerOptions))
    for (const [name, factory] of Object.entries(options.drivers ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the driver {@link ConcurrencyManager.driver} returns when called with no argument. */
  getDefaultDriver(): string {
    return this.defaultDriver
  }

  /**
   * Register (or replace) a driver factory under `name` — the `Concurrency::extend` equivalent. Drops
   * any previously resolved instance for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(name: string, factory: DriverFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the driver `name` (or the default driver), building it from the registered factory on
   * first use and caching the instance — the `Concurrency::driver` equivalent. Throws when no factory
   * is registered for the name.
   */
  driver(name?: string): ConcurrencyDriver {
    const resolvedName = name ?? this.defaultDriver
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Concurrency driver [${resolvedName}] is not defined.`)
    }
    const driver = factory()
    this.resolved.set(resolvedName, driver)
    return driver
  }

  /** Run a batch on the default driver — the `Concurrency::run` equivalent. See {@link ConcurrencyDriver.run}. */
  run<B extends Batch<unknown>>(tasks: B): Promise<BatchResult<B>> {
    return this.driver().run(tasks)
  }

  /** Defer a batch on the default driver — the `Concurrency::defer` equivalent. See {@link ConcurrencyDriver.defer}. */
  defer(tasks: Batch<unknown>): DeferHandle {
    return this.driver().defer(tasks)
  }
}
