/**
 * Facades — the `Proxy`-based static-call layer (ADR-0005). A facade resolves its underlying
 * service from the application container on every access, so `Cache.get(...)` reads like
 * the conventional API while staying backed by the container.
 *
 * DI is the idiomatic, recommended path; facades exist for fidelity and terseness. The testing
 * story is to rebind the underlying token to a fake on the container (see {@link Facade.swap}).
 */
import type { Container, Identifier } from './container'

let appContainer: Container | undefined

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
    return Facade.getContainer().instance(accessor, fake)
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
