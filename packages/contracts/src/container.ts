/**
 * Container contract — the Laravel `Illuminate\Contracts\Container\Container` equivalent. A
 * {@link Container} resolves dependencies by identifier (a string/symbol token or a class
 * constructor): {@link Container.bind} registers a factory, {@link Container.singleton} registers a
 * shared one, {@link Container.make} resolves it, and {@link Container.bound} reports registration.
 * JS has no reflection-based autowiring, so dependencies are wired via factory functions.
 */

/**
 * A class constructor — the seam a container can `new` directly. The constructor signature is
 * intentionally open so any class is assignable.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- constructor signatures are intentionally open; `any[]` args is required so any class is assignable to Newable
export type Newable<T = unknown> = new (...args: any[]) => T

/** A thing that can identify a binding: a string/symbol token or a class constructor. */
export type Identifier<T = unknown> = string | symbol | Newable<T>

/**
 * The service container — the `Illuminate\Contracts\Container\Container` equivalent. The minimal
 * bind/resolve surface application code holds; concrete containers add aliasing, tagging, and
 * contextual binding on top.
 */
export interface Container {
  /** Register a binding from an identifier to a factory or constructable class. The `bind` equivalent. */
  bind<T>(token: Identifier<T>, concrete?: Newable<T>): void
  /** Register a shared (singleton) binding — resolved once, then cached. The `singleton` equivalent. */
  singleton<T>(token: Identifier<T>, concrete?: Newable<T>): void
  /** Resolve an identifier to a concrete value. The `make` equivalent. */
  make<T>(token: Identifier<T>): T
  /** Whether anything is registered for this identifier. The `bound` equivalent. */
  bound(token: Identifier): boolean
}
