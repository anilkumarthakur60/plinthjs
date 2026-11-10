/**
 * `Container` — Plinth's service container, the Laravel `Illuminate\Container\Container`
 * equivalent: bindings, singletons, instances, aliases, contextual binding, and tagging.
 *
 * This is a from-scratch, dependency-free container — the real engine, not a placeholder. (ADR-0001
 * originally planned to back this with NestJS's DI, but that bet was superseded by its own amendment:
 * Plinth builds its own runtime over Node built-ins.) Identifiers are string/symbol tokens or class
 * constructors — JS has no reflection-based autowiring, so dependencies are wired via factory
 * functions (or `build`).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- constructor signatures are intentionally open; `any[]` args is required so any class is assignable to Newable
export type Newable<T = unknown> = new (...args: any[]) => T

/** A thing that can identify a binding: a string/symbol token or a class constructor. */
export type Identifier<T = unknown> = string | symbol | Newable<T>

/** Builds a concrete value from the container and any runtime parameters. */
export type Factory<T> = (container: Container, params: Record<string, unknown>) => T

/** What a contextual binding may resolve to: a value, a factory, or another identifier. */
export type ContextualImpl<T> = T | Factory<T> | Identifier<T>

interface Binding {
  factory: Factory<unknown>
  shared: boolean
}

/** An after-resolving callback: receives the resolved object and the container. */
export type ResolvingCallback<T = unknown> = (object: T, container: Container) => void

/** A before-resolving callback: receives the runtime params and the container. */
export type BeforeResolvingCallback = (
  params: Record<string, unknown>,
  container: Container,
) => void

/** A rebinding callback: receives the freshly re-bound value and the container. */
export type RebindingCallback<T = unknown> = (object: T, container: Container) => void

/** Decorates a resolved object before it is returned/cached (the `extend` closure). */
export type ExtendCallback<T = unknown> = (object: T, container: Container) => T

/** A closure callable via {@link Container.call}: receives the runtime params and the container. */
export type CallableClosure<T = unknown> = (
  params: Record<string, unknown>,
  container: Container,
) => T

/** A `[target, method]` pair callable via {@link Container.call}. */
export type CallableMethod = readonly [object | Newable, string | symbol]

/** A callable target for {@link Container.call}: a closure, or a `[target, method]` tuple. */
export type Callable<T = unknown> = CallableClosure<T> | CallableMethod

/** Thrown when an unbound, non-constructable identifier is resolved. */
export class BindingResolutionError extends Error {
  constructor(public readonly id: Identifier) {
    super(`No binding registered for [${identifierName(id)}] and it is not constructable.`)
    this.name = 'BindingResolutionError'
  }
}

export function identifierName(id: Identifier): string {
  if (typeof id === 'function') return id.name || 'anonymous class'
  return String(id)
}

export class Container {
  private readonly bindings = new Map<Identifier, Binding>()
  private readonly instances = new Map<Identifier, unknown>()
  private readonly aliases = new Map<Identifier, Identifier>()
  private readonly tags = new Map<string, Identifier[]>()
  private readonly contextual = new Map<Identifier, Map<Identifier, ContextualImpl<unknown>>>()
  private readonly extenders = new Map<Identifier, ExtendCallback[]>()
  private readonly resolvingCallbacks = new Map<Identifier, ResolvingCallback[]>()
  private readonly globalResolvingCallbacks: ResolvingCallback[] = []
  private readonly beforeResolvingCallbacks = new Map<Identifier, BeforeResolvingCallback[]>()
  private readonly globalBeforeResolvingCallbacks: BeforeResolvingCallback[] = []
  private readonly rebindingCallbacks = new Map<Identifier, RebindingCallback[]>()
  private readonly scopedInstances = new Set<Identifier>()
  private readonly buildStack: Identifier[] = []

  /** Register a binding. `concrete` defaults to the abstract (must then be constructable). */
  bind<T>(abstract: Identifier<T>, concrete?: Factory<T> | Newable<T>, shared = false): this {
    const wasBound = this.bound(abstract)
    this.bindings.set(abstract, { factory: this.toFactory(abstract, concrete), shared })
    this.instances.delete(abstract)
    if (wasBound) this.rebound(abstract)
    return this
  }

  /** Register a binding only if nothing is registered for the identifier yet. */
  bindIf<T>(abstract: Identifier<T>, concrete?: Factory<T> | Newable<T>, shared = false): this {
    if (!this.bound(abstract)) this.bind(abstract, concrete, shared)
    return this
  }

  /** Register a shared (singleton) binding — resolved once, then cached. */
  singleton<T>(abstract: Identifier<T>, concrete?: Factory<T> | Newable<T>): this {
    return this.bind(abstract, concrete, true)
  }

  /** Register a shared binding only if nothing is registered for the identifier yet. */
  singletonIf<T>(abstract: Identifier<T>, concrete?: Factory<T> | Newable<T>): this {
    if (!this.bound(abstract)) this.singleton(abstract, concrete)
    return this
  }

  /**
   * Register a scoped binding — shared like a singleton, but its cached instance is dropped by
   * {@link forgetScopedInstances} (the Laravel `scoped` binding, used per request/job lifecycle).
   */
  scoped<T>(abstract: Identifier<T>, concrete?: Factory<T> | Newable<T>): this {
    this.scopedInstances.add(this.resolveAlias(abstract))
    return this.singleton(abstract, concrete)
  }

  /** Register a scoped binding only if nothing is registered for the identifier yet. */
  scopedIf<T>(abstract: Identifier<T>, concrete?: Factory<T> | Newable<T>): this {
    if (!this.bound(abstract)) this.scoped(abstract, concrete)
    return this
  }

  /** Register an existing instance as a shared binding. */
  instance<T>(abstract: Identifier<T>, value: T): T {
    const wasBound = this.bound(abstract)
    this.instances.set(abstract, value)
    if (wasBound) this.rebound(abstract)
    return value
  }

  /** Alias one identifier to another. */
  alias(abstract: Identifier, alias: Identifier): this {
    if (abstract === alias) throw new Error(`[${identifierName(abstract)}] cannot alias itself.`)
    this.aliases.set(alias, abstract)
    return this
  }

  /** Is anything (binding, instance, or alias) registered for this identifier? */
  bound(abstract: Identifier): boolean {
    const id = this.resolveAlias(abstract)
    return this.bindings.has(id) || this.instances.has(id)
  }

  has(abstract: Identifier): boolean {
    return this.bound(abstract)
  }

  /** Resolve an identifier, applying contextual bindings active on the build stack. */
  make<T>(abstract: Identifier<T>, params: Record<string, unknown> = {}): T {
    const id = this.resolveAlias(abstract)

    this.fireBeforeResolvingCallbacks(id, params)

    const contextual = this.getContextualConcrete(id)
    if (contextual !== undefined) {
      const built = this.applyExtenders(id, this.resolveContextual(contextual, params))
      this.fireResolvingCallbacks(id, built)
      return built as T
    }

    if (this.instances.has(id)) {
      return this.instances.get(id) as T
    }

    const binding = this.bindings.get(id)
    let object: unknown

    if (binding) {
      this.buildStack.push(id)
      try {
        object = binding.factory(this, params)
      } finally {
        this.buildStack.pop()
      }
    } else if (typeof id === 'function') {
      object = this.build(id as Newable<T>, params)
    } else {
      throw new BindingResolutionError(abstract)
    }

    object = this.applyExtenders(id, object)

    if (binding?.shared) {
      this.instances.set(id, object)
    }

    this.fireResolvingCallbacks(id, object)
    return object as T
  }

  /** Construct a class directly (no autowiring; pass dependencies in `params.args` if needed). */
  build<T>(concrete: Newable<T>, params: Record<string, unknown> = {}): T {
    this.buildStack.push(concrete)
    try {
      const args: unknown[] = Array.isArray(params['args']) ? (params['args'] as unknown[]) : []
      return new concrete(...args)
    } finally {
      this.buildStack.pop()
    }
  }

  /**
   * Invoke a closure or a `[target, method]` tuple, resolving it from the container — the Laravel
   * `Container::call` (method/closure injection). JS has no parameter reflection, so the
   * resolution strategy is pragmatic and explicit:
   *
   * - A `[target, method]` tuple: if `target` is a class constructor it is {@link make}-d first;
   *   the method is then invoked as `method(params, container)`.
   * - A closure is invoked as `target(params, container)`.
   *
   * In both cases the `params` record (defaulting to `{}`) is passed as the first argument so the
   * callee can pull named dependencies from it, with the container itself available as the second
   * argument for resolving anything else. The method's/closure's return value is returned.
   */
  call<T = unknown>(target: Callable<T>, params?: Record<string, unknown>): T {
    const args = params ?? {}
    if (typeof target === 'function') {
      return target(args, this)
    }
    const [receiver, method] = target
    const instance = typeof receiver === 'function' ? this.make(receiver as Newable) : receiver
    const fn = (instance as Record<string | symbol, unknown>)[method]
    if (typeof fn !== 'function') {
      throw new TypeError(`Method [${String(method)}] is not callable on the given target.`)
    }
    return (fn as (...a: unknown[]) => unknown).call(instance, args, this) as T
  }

  /** Resolve, returning `def` instead of throwing when unbound and not constructable. */
  makeOr<T, D>(abstract: Identifier<T>, def: D): T | D {
    try {
      return this.make(abstract)
    } catch (error) {
      if (error instanceof BindingResolutionError) return def
      throw error
    }
  }

  /** Return a thunk that resolves the identifier afresh on each call (the `factory()` helper). */
  factory<T>(abstract: Identifier<T>): () => T {
    return () => this.make<T>(abstract)
  }

  /**
   * Decorate a binding: `fn` receives the resolved object and returns the value to use in its
   * place. Already-resolved shared instances are decorated immediately and re-cached.
   */
  extend<T>(abstract: Identifier<T>, fn: ExtendCallback<T>): this {
    const id = this.resolveAlias(abstract)
    // If a shared instance is already resolved, extend it now and keep the decorated value.
    if (this.instances.has(id)) {
      const extended = fn(this.instances.get(id) as T, this)
      this.instances.set(id, extended)
      this.fireResolvingCallbacks(id, extended)
      return this
    }
    const list = this.extenders.get(id) ?? []
    list.push(fn as ExtendCallback)
    this.extenders.set(id, list)
    return this
  }

  /**
   * Register an after-resolving callback. With an identifier, it fires only for that token;
   * without one, it fires for every resolution (the global `resolving` hook).
   */
  resolving<T>(abstract: Identifier<T>, cb: ResolvingCallback<T>): this
  resolving(cb: ResolvingCallback): this
  resolving<T>(abstractOrCb: Identifier<T> | ResolvingCallback, cb?: ResolvingCallback<T>): this {
    if (cb === undefined) {
      this.globalResolvingCallbacks.push(abstractOrCb as ResolvingCallback)
      return this
    }
    const id = this.resolveAlias(abstractOrCb as Identifier<T>)
    const list = this.resolvingCallbacks.get(id) ?? []
    list.push(cb as ResolvingCallback)
    this.resolvingCallbacks.set(id, list)
    return this
  }

  /**
   * An explicit alias for {@link resolving}: register an after-resolving callback, per-token with
   * an identifier or global without one (mirrors Laravel's `afterResolving`).
   */
  afterResolving<T>(abstract: Identifier<T>, cb: ResolvingCallback<T>): this
  afterResolving(cb: ResolvingCallback): this
  afterResolving<T>(
    abstractOrCb: Identifier<T> | ResolvingCallback,
    cb?: ResolvingCallback<T>,
  ): this {
    return cb === undefined
      ? this.resolving(abstractOrCb as ResolvingCallback)
      : this.resolving(abstractOrCb as Identifier<T>, cb)
  }

  /**
   * Register a before-resolving callback that fires just before an identifier is built. With an
   * identifier it fires only for that token; without one it fires for every resolution (the
   * Laravel `beforeResolving` hook). The callback receives the runtime params and the container.
   */
  beforeResolving<T>(abstract: Identifier<T>, cb: BeforeResolvingCallback): this
  beforeResolving(cb: BeforeResolvingCallback): this
  beforeResolving<T>(
    abstractOrCb: Identifier<T> | BeforeResolvingCallback,
    cb?: BeforeResolvingCallback,
  ): this {
    if (cb === undefined) {
      this.globalBeforeResolvingCallbacks.push(abstractOrCb as BeforeResolvingCallback)
      return this
    }
    const id = this.resolveAlias(abstractOrCb as Identifier<T>)
    const list = this.beforeResolvingCallbacks.get(id) ?? []
    list.push(cb)
    this.beforeResolvingCallbacks.set(id, list)
    return this
  }

  /**
   * Register a callback to run whenever the given identifier is re-bound (the Laravel `rebinding`
   * hook). The callback receives the freshly re-bound value and the container.
   */
  rebinding<T>(abstract: Identifier<T>, cb: RebindingCallback<T>): this {
    const id = this.resolveAlias(abstract)
    const list = this.rebindingCallbacks.get(id) ?? []
    list.push(cb as RebindingCallback)
    this.rebindingCallbacks.set(id, list)
    return this
  }

  /**
   * Re-resolve `abstract`, then push the fresh value into `target` via `method` — the Laravel
   * `refresh` helper for keeping a dependent up to date across rebindings. The dependent is wired
   * to re-receive the value on every future rebind, and gets the current value immediately.
   * Returns the current resolved value (caller may assert its type).
   */
  refresh(abstract: Identifier, target: object, method: string | symbol): unknown {
    this.rebinding(abstract, (instance, _c) => {
      this.callSetter(target, method, instance)
    })
    const current = this.make(abstract)
    this.callSetter(target, method, current)
    return current
  }

  /** Remove a binding/instance. */
  forget(abstract: Identifier): this {
    const id = this.resolveAlias(abstract)
    this.bindings.delete(id)
    this.instances.delete(id)
    return this
  }

  /** Drop a cached shared instance, leaving its binding in place to be re-resolved. */
  forgetInstance(abstract: Identifier): this {
    this.instances.delete(this.resolveAlias(abstract))
    return this
  }

  /**
   * Drop every cached scoped instance (registered via {@link scoped}/{@link scopedIf}), leaving
   * their bindings in place — the Laravel `forgetScopedInstances`, run at the end of a request/job
   * lifecycle so the next scope rebuilds them.
   */
  forgetScopedInstances(): this {
    for (const id of this.scopedInstances) {
      this.instances.delete(id)
    }
    return this
  }

  /** Reset the container entirely. */
  flush(): this {
    this.bindings.clear()
    this.instances.clear()
    this.aliases.clear()
    this.tags.clear()
    this.contextual.clear()
    this.extenders.clear()
    this.resolvingCallbacks.clear()
    this.globalResolvingCallbacks.length = 0
    this.beforeResolvingCallbacks.clear()
    this.globalBeforeResolvingCallbacks.length = 0
    this.rebindingCallbacks.clear()
    this.scopedInstances.clear()
    this.buildStack.length = 0
    return this
  }

  // --- Tagging -------------------------------------------------------------

  /** Tag one or more identifiers so they can be resolved together via {@link tagged}. */
  tag(ids: Identifier | Identifier[], ...tagNames: string[]): this {
    const list = Array.isArray(ids) ? ids : [ids]
    for (const name of tagNames) {
      const existing = this.tags.get(name) ?? []
      existing.push(...list)
      this.tags.set(name, existing)
    }
    return this
  }

  /** Resolve every identifier registered under a tag. */
  tagged<T = unknown>(tag: string): T[] {
    return (this.tags.get(tag) ?? []).map((id) => this.make<T>(id as Identifier<T>))
  }

  // --- Contextual binding --------------------------------------------------

  /** Begin a contextual binding: `when(A).needs(B).give(impl)`. */
  when(concrete: Identifier | Identifier[]): ContextualNeeds {
    const concretes = Array.isArray(concrete) ? concrete : [concrete]
    return {
      needs: <T>(abstract: Identifier<T>): ContextualGive<T> => ({
        give: (impl: ContextualImpl<T>): Container => {
          for (const c of concretes) {
            const map = this.contextual.get(c) ?? new Map<Identifier, ContextualImpl<unknown>>()
            map.set(abstract, impl)
            this.contextual.set(c, map)
          }
          return this
        },
      }),
    }
  }

  // --- Internals -----------------------------------------------------------

  private resolveAlias(abstract: Identifier): Identifier {
    let id = abstract
    const seen = new Set<Identifier>()
    while (this.aliases.has(id)) {
      if (seen.has(id)) throw new Error(`Circular alias detected for [${identifierName(id)}].`)
      seen.add(id)
      id = this.aliases.get(id)!
    }
    return id
  }

  private toFactory<T>(
    abstract: Identifier<T>,
    concrete: Factory<T> | Newable<T> | undefined,
  ): Factory<unknown> {
    const target = concrete ?? (abstract as Newable<T>)
    if (isFactory<T>(target)) {
      return target
    }
    return (container, params) => container.build(target, params)
  }

  private getContextualConcrete(abstract: Identifier): ContextualImpl<unknown> {
    for (let i = this.buildStack.length - 1; i >= 0; i--) {
      const concrete = this.buildStack[i]!
      const map = this.contextual.get(concrete)
      if (map?.has(abstract)) return map.get(abstract)
    }
    return undefined
  }

  private resolveContextual(impl: ContextualImpl<unknown>, params: Record<string, unknown>) {
    if (isFactory(impl)) return impl(this, params)
    if (typeof impl === 'string' || typeof impl === 'symbol' || typeof impl === 'function') {
      return this.make(impl as Identifier)
    }
    return impl
  }

  private applyExtenders(id: Identifier, object: unknown): unknown {
    const extenders = this.extenders.get(id)
    if (!extenders) return object
    let result = object
    for (const extend of extenders) {
      result = extend(result, this)
    }
    return result
  }

  private fireResolvingCallbacks(id: Identifier, object: unknown): void {
    for (const cb of this.resolvingCallbacks.get(id) ?? []) {
      cb(object, this)
    }
    for (const cb of this.globalResolvingCallbacks) {
      cb(object, this)
    }
  }

  private fireBeforeResolvingCallbacks(id: Identifier, params: Record<string, unknown>): void {
    for (const cb of this.globalBeforeResolvingCallbacks) {
      cb(params, this)
    }
    for (const cb of this.beforeResolvingCallbacks.get(id) ?? []) {
      cb(params, this)
    }
  }

  /** Re-resolve `abstract` and notify every {@link rebinding} listener of the new value. */
  private rebound(abstract: Identifier): void {
    const id = this.resolveAlias(abstract)
    const callbacks = this.rebindingCallbacks.get(id)
    if (!callbacks || callbacks.length === 0) return
    const object = this.make(id)
    for (const cb of callbacks) {
      cb(object, this)
    }
  }

  /** Push a value into `target[method]`, calling it if it is a function else assigning it. */
  private callSetter(target: object, method: string | symbol, value: unknown): void {
    const holder = target as Record<string | symbol, unknown>
    const member = holder[method]
    if (typeof member === 'function') {
      ;(member as (...a: unknown[]) => unknown).call(target, value)
    } else {
      holder[method] = value
    }
  }
}

/** Heuristic: a plain (non-class) function is a factory; a class constructor is `build`-ed. */
function isFactory<T>(value: unknown): value is Factory<T> {
  if (typeof value !== 'function') return false
  // Class constructors have a non-writable prototype with a constructor; arrow/plain fns don't
  // qualify as classes. We treat anything declared with `class` as constructable, else a factory.
  const descriptor = Object.getOwnPropertyDescriptor(value, 'prototype')
  const isClass = descriptor ? descriptor.writable === false : false
  return !isClass
}

export interface ContextualNeeds {
  needs<T>(abstract: Identifier<T>): ContextualGive<T>
}
export interface ContextualGive<T> {
  give(impl: ContextualImpl<T>): Container
}
