/**
 * The authorization gate — the Laravel `Illuminate\Auth\Access\Gate` equivalent. A {@link Gate}
 * holds the registry of named abilities (defined via callbacks) and resource policies, then answers
 * authorization questions about them: `allows`/`denies`/`check` return booleans, `inspect` returns
 * the raw {@link Response} (including any HTTP status a denial set via `denyWithStatus`),
 * `authorize` throws an {@link AuthorizationError} on denial, and `allowIf`/`denyIf` authorize
 * ad-hoc conditions. `has` reports whether abilities are defined and `abilities` lists them.
 * `before` hooks can short-circuit a decision (e.g. super-admins) and `after` hooks fill in a
 * verdict when nothing else decided. Guests (a `null`/`undefined` user) are denied unless a
 * `before` allows them.
 */

import { Response } from './response'

// Re-exported here so existing importers of `AuthorizationError` from this module keep working.
export { AuthorizationError } from './authorization-error'

/**
 * The result an ability/hook callback may return. A bare boolean is normalized into a
 * {@link Response}; `undefined` from a hook means "no opinion — keep resolving".
 */
export type AbilityResult = boolean | Response

/**
 * An ability callback — the closure passed to `Gate::define`. Receives the authenticated user
 * followed by the check's extra arguments and returns a boolean or {@link Response}. The gate denies
 * guests before this runs, so `user` is always a real user here. The extra args are typed loosely so
 * callbacks may declare their own concrete parameter types (e.g. `(user, post: Post) => ...`).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- variadic ability args must accept any concrete param types declared by callbacks
export type AbilityCallback<User> = (user: User, ...args: any[]) => AbilityResult

/**
 * A `before` hook — the `Gate::before` equivalent. Runs ahead of every check; returning a boolean
 * or {@link Response} short-circuits the decision, while `undefined` defers to the ability/policy.
 */
export type BeforeCallback<User> = (
  user: User,
  ability: string,
  args: unknown[],
) => AbilityResult | undefined

/**
 * An `after` hook — the `Gate::after` equivalent. Runs only when no `before` hook or ability/policy
 * produced a decision; returning a boolean or {@link Response} supplies the verdict.
 */
export type AfterCallback<User> = (
  user: User,
  ability: string,
  args: unknown[],
) => AbilityResult | undefined

/**
 * The condition accepted by {@link Gate.allowIf}/{@link Gate.denyIf} — a boolean, a prebuilt
 * {@link Response}, or a callback receiving the gate's default user (set via {@link Gate.forUser};
 * `null`/`undefined` for guests) and returning either.
 */
export type GateCondition<User> = AbilityResult | ((user: User | null | undefined) => AbilityResult)

/** A resource policy — a plain object (or class instance) whose methods are ability callbacks. */
export type Policy<User> = Record<string, AbilityCallback<User>>

/** Normalize an ability/hook result into a {@link Response}. */
function toResponse(result: AbilityResult): Response {
  return result instanceof Response ? result : result ? Response.allow() : Response.deny()
}

/** A key used to look up a policy: either a string tag or a class constructor. */
type PolicyKey = string | (new (...args: never[]) => unknown)

/**
 * The standard CRUD abilities registered by {@link Gate.resource} — mirrors the methods Laravel's
 * `Gate::resource` maps by default (`viewAny`, `view`, `create`, `update`, `delete`).
 */
const RESOURCE_ABILITIES: readonly string[] = ['viewAny', 'view', 'create', 'update', 'delete']

/**
 * `Gate` — the `Illuminate\Auth\Access\Gate` equivalent. Registers abilities and policies, then
 * resolves authorization decisions for a user. The user type is generic; pass the application's
 * user shape (it always includes the guest sentinels `null`/`undefined`).
 *
 * @typeParam User The authenticated user shape; checks may also receive `null`/`undefined` guests.
 */
export class Gate<User = unknown> {
  private readonly abilityCallbacks = new Map<string, AbilityCallback<User>>()
  private readonly policies = new Map<PolicyKey, Policy<User>>()
  private readonly beforeCallbacks: BeforeCallback<User | null | undefined>[] = []
  private readonly afterCallbacks: AfterCallback<User | null | undefined>[] = []

  /**
   * @param defaultUser The user implicitly used when a check omits one — set by {@link Gate.forUser}.
   */
  constructor(private readonly defaultUser?: User | null | undefined) {}

  /**
   * Define a named ability — the `Gate::define` equivalent. The callback receives the user and the
   * check's extra arguments and returns a boolean or {@link Response}. Redefining replaces it.
   */
  define(ability: string, callback: AbilityCallback<User>): this {
    this.abilityCallbacks.set(ability, callback)
    return this
  }

  /**
   * Whether every given ability has been defined (directly via {@link Gate.define} or
   * {@link Gate.resource}) — the `Gate::has` equivalent. Policy methods are not consulted, matching
   * Laravel.
   */
  has(ability: string | readonly string[]): boolean {
    const list = typeof ability === 'string' ? [ability] : ability
    return list.every((name) => this.abilityCallbacks.has(name))
  }

  /** The names of every defined ability — the `Gate::abilities` listing. */
  abilities(): string[] {
    return [...this.abilityCallbacks.keys()]
  }

  /**
   * Register a policy for a resource key — the `Gate::policy` equivalent. `resourceKey` is either a
   * class constructor or a string tag; when an ability is not defined directly, the gate resolves it
   * to `policy[ability](user, resource, ...args)` using the matching policy.
   */
  policy(resourceKey: PolicyKey, policy: Policy<User>): this {
    this.policies.set(resourceKey, policy)
    return this
  }

  /**
   * Register the standard resource abilities for a policy — the `Gate::resource` equivalent. Defines
   * `{name}.viewAny`, `{name}.view`, `{name}.create`, `{name}.update`, and `{name}.delete` (override
   * the list via `abilities`), each dispatching to the matching method on `policy`. The policy's
   * method receives the user and the check's extra arguments, e.g. `allows('posts.update', user, post)`
   * routes to `policy.update(user, post)`. Methods absent from the policy resolve to a denial.
   */
  resource(
    name: string,
    policy: Policy<User>,
    abilities: readonly string[] = RESOURCE_ABILITIES,
  ): this {
    for (const ability of abilities) {
      const method = policy[ability]
      if (typeof method !== 'function') continue
      // Bind so the policy method keeps its `this`; forward the user and any extra check args.
      this.define(`${name}.${ability}`, method.bind(policy))
    }
    return this
  }

  /**
   * Register a `before` hook — the `Gate::before` equivalent. Hooks run in registration order ahead
   * of every check; the first to return a boolean/{@link Response} decides, `undefined` defers.
   */
  before(callback: BeforeCallback<User | null | undefined>): this {
    this.beforeCallbacks.push(callback)
    return this
  }

  /**
   * Register an `after` hook — the `Gate::after` equivalent. Hooks run only when nothing else
   * decided; the first to return a boolean/{@link Response} supplies the verdict.
   */
  after(callback: AfterCallback<User | null | undefined>): this {
    this.afterCallbacks.push(callback)
    return this
  }

  /**
   * Return a gate bound to `user` as its default — the `Gate::forUser` equivalent. The returned gate
   * shares this gate's abilities, policies, and hooks (by reference) so later registrations are seen.
   */
  forUser(user: User | null | undefined): Gate<User> {
    const gate = new Gate<User>(user)
    // Share the underlying registries so the bound gate mirrors this one.
    Reflect.set(gate, 'abilityCallbacks', this.abilityCallbacks)
    Reflect.set(gate, 'policies', this.policies)
    Reflect.set(gate, 'beforeCallbacks', this.beforeCallbacks)
    Reflect.set(gate, 'afterCallbacks', this.afterCallbacks)
    return gate
  }

  /**
   * Resolve the raw {@link Response} for an ability — the `Gate::inspect` equivalent. Runs `before`
   * hooks (short-circuiting), then the ability or resolved policy method, then `after` hooks. A guest
   * with no allowing decision is denied. When no callback exists at all the result is a denial.
   */
  inspect(
    ability: string,
    user: User | null | undefined = this.defaultUser,
    ...args: unknown[]
  ): Response {
    // `before` hooks run for everyone (including guests) and may grant access outright.
    for (const hook of this.beforeCallbacks) {
      const result = hook(user, ability, args)
      if (result !== undefined) return toResponse(result)
    }

    const callback = this.resolve(ability, args)
    if (callback !== undefined) {
      // Guests are denied at defined abilities unless a `before` hook already allowed them above.
      if (user === null || user === undefined) return Response.deny()
      // `user` is narrowed to a real `User` here, matching the ability callback's contract.
      return toResponse(callback(user, ...args))
    }

    // Nothing defined decided — let `after` hooks supply a verdict.
    for (const hook of this.afterCallbacks) {
      const result = hook(user, ability, args)
      if (result !== undefined) return toResponse(result)
    }

    return Response.deny()
  }

  /** Whether the ability is allowed — the `Gate::allows` equivalent. */
  allows(ability: string, user?: User | null, ...args: unknown[]): boolean {
    return this.inspect(ability, user, ...args).allowed()
  }

  /** Whether the ability is denied — the `Gate::denies` equivalent. */
  denies(ability: string, user?: User | null, ...args: unknown[]): boolean {
    return this.inspect(ability, user, ...args).denied()
  }

  /** Alias of {@link Gate.allows} — the `Gate::check` equivalent. */
  check(ability: string, user?: User | null, ...args: unknown[]): boolean {
    return this.allows(ability, user, ...args)
  }

  /** Whether *any* of the abilities is allowed — the `Gate::any` equivalent. */
  any(abilities: string[], user?: User | null, ...args: unknown[]): boolean {
    return abilities.some((ability) => this.allows(ability, user, ...args))
  }

  /** Whether *none* of the abilities is allowed — the `Gate::none` equivalent. */
  none(abilities: string[], user?: User | null, ...args: unknown[]): boolean {
    return !this.any(abilities, user, ...args)
  }

  /**
   * Assert the ability and return its allowing {@link Response} — the `Gate::authorize` equivalent.
   *
   * @throws {AuthorizationError} when the ability is denied, carrying the denying response.
   */
  authorize(ability: string, user?: User | null, ...args: unknown[]): Response {
    return this.inspect(ability, user, ...args).authorize()
  }

  /**
   * Authorize when an ad-hoc condition holds — the `Gate::allowIf` equivalent. `condition` is a
   * boolean, a {@link Response}, or a callback receiving the gate's default user. Returns the
   * allowing {@link Response}; a falsy/denying condition throws an {@link AuthorizationError}
   * carrying `message`/`code`.
   */
  allowIf(condition: GateCondition<User>, message?: string, code?: string | number): Response {
    return this.authorizeOnDemand(condition, message, code, true)
  }

  /**
   * Deny when an ad-hoc condition holds — the `Gate::denyIf` equivalent. The inverse of
   * {@link Gate.allowIf}: a truthy condition throws, a falsy one authorizes.
   */
  denyIf(condition: GateCondition<User>, message?: string, code?: string | number): Response {
    return this.authorizeOnDemand(condition, message, code, false)
  }

  /** Evaluate an ad-hoc condition and authorize it — Laravel's `authorizeOnDemand`. */
  private authorizeOnDemand(
    condition: GateCondition<User>,
    message: string | undefined,
    code: string | number | undefined,
    allowWhenResponseIs: boolean,
  ): Response {
    const result = typeof condition === 'function' ? condition(this.defaultUser) : condition
    const response =
      result instanceof Response
        ? result
        : result === allowWhenResponseIs
          ? Response.allow(message, code)
          : Response.deny(message, code)
    return response.authorize()
  }

  /**
   * Resolve the callback for an ability: a directly defined one wins, otherwise look for a policy
   * keyed by the first argument (a string tag or the resource's constructor) exposing the ability.
   */
  private resolve(ability: string, args: unknown[]): AbilityCallback<User> | undefined {
    const direct = this.abilityCallbacks.get(ability)
    if (direct !== undefined) return direct

    const resource = args[0]
    const policy = this.getPolicyFor(resource)
    if (policy === undefined) return undefined

    const method = policy[ability]
    if (typeof method !== 'function') return undefined

    // Bind so the policy method keeps its `this`; the resource stays the first arg to the method.
    return method.bind(policy)
  }

  /**
   * Find the policy registered for a model — the `Gate::getPolicyFor` equivalent. Resolves a string
   * tag, a class constructor, or an instance (by its constructor) to its policy, or `undefined` when
   * none is registered.
   */
  getPolicyFor(model: unknown): Policy<User> | undefined {
    if (typeof model === 'string') {
      return this.policies.get(model)
    }
    if (typeof model === 'function') {
      return this.policies.get(model as PolicyKey)
    }
    if (model !== null && typeof model === 'object') {
      const ctor = (model as { constructor?: PolicyKey }).constructor
      if (ctor !== undefined) return this.policies.get(ctor)
    }
    return undefined
  }
}
