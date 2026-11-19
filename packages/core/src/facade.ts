/**
 * Facades - the `Proxy`-based static-call layer (ADR-0005). A facade resolves its underlying
 * service from the application container on every access, so `Cache.get(...)` reads like
 * the conventional API while staying backed by the container.
 *
 * DI is the idiomatic, recommended path; facades exist for fidelity and terseness. The testing
 * story is to rebind the underlying token to a fake on the container (see {@link Facade.swap}).
 */
import type { Container, Identifier } from './container'

let appContainer: Container | undefined

/** What a facade token held before {@link Facade.swap}: a restore point. */
interface Original {
  container: Container
  accessor: Identifier
  /** Whether the container resolved this token at all before the swap. */
  existed: boolean
  /** The shared instance if one was cached, else the binding is re-resolved lazily. */
  hadInstance: boolean
  instance: unknown
}

/** Opaque handle returned by {@link Facade.swap}, passed to {@link Facade.restore}. */
export type SwapToken = symbol

const swaps = new Map<SwapToken, Original>()

export const Facade = {
  /** Point all facades at a container (called once during bootstrap). */
  setContainer(container: Container): void {
    appContainer = container
  },

  getContainer(): Container {
    if (!appContainer) {
      throw new Error('A facade root has not been set. Call Facade.setContainer(app) first.')
    }
    return appContainer
  },

  clearContainer(): void {
    appContainer = undefined
  },

  /** Rebind a facade's token to a fake instance (test helper); returns the fake. */
  swap<T>(accessor: Identifier<T>, fake: T): T {
    return Facade.swapWithToken(accessor, fake).fake
  },

  /**
   * Like {@link Facade.swap} but also returns a token for {@link Facade.restore}. Pattern for tests:
   * `const { token } = Facade.swapWithToken(Cache, fake)` in `beforeEach`, `Facade.restore(token)` in
   * `afterEach` (or `Facade.restoreAll()`).
   */
  swapWithToken<T>(accessor: Identifier<T>, fake: T): { fake: T; token: SwapToken } {
    const container = Facade.getContainer()
    const existed = container.bound(accessor)
    let hadInstance = false
    let instance: unknown
    if (existed) {
      // Resolve once so the original (lazily built) value is captured, not rebuilt after restore.
      instance = container.make(accessor)
      hadInstance = true
    }
    const token: SwapToken = Symbol('facade.swap')
    swaps.set(token, { container, accessor, existed, hadInstance, instance })
    container.instance(accessor, fake)
    return { fake, token }
  },

  /** Undo one swap: puts back the original service (or unbinds the token if it had none). */
  restore(token: SwapToken): void {
    const original = swaps.get(token)
    if (original === undefined) return
    swaps.delete(token)
    if (original.hadInstance) {
      original.container.instance(original.accessor, original.instance)
    } else {
      original.container.forget(original.accessor)
    }
  },

  /** Undo every outstanding swap, most recent first. */
  restoreAll(): void {
    const tokens = [...swaps.keys()]
    for (let i = tokens.length - 1; i >= 0; i--) {
      Facade.restore(tokens[i]!)
    }
  },
}

/**
 * Create a facade for the service registered under `accessor`. Property reads and method calls
 * are proxied to the freshly-resolved instance.
 */
export function createFacade<T extends object>(accessor: Identifier<T>): T {
  const resolve = (): Record<PropertyKey, unknown> =>
    Facade.getContainer().make(accessor) as Record<PropertyKey, unknown>

  // A function target keeps the Proxy flexible (a facade could front a callable service).
  const target = (() => {
    /* no-op: inert Proxy target; every trap resolves the real service instead */
  }) as unknown as object

  return new Proxy(target, {
    get(_t, prop) {
      const instance = resolve()
      const value = instance[prop]
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(instance)
        : value
    },
    set(_t, prop, value) {
      resolve()[prop] = value
      return true
    },
    has(_t, prop) {
      return prop in resolve()
    },
  }) as T
}
