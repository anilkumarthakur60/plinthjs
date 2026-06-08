/**
 * `Router` — registration and matching of HTTP routes, the Laravel `Illuminate\Routing\Router`
 * equivalent. Routes carry a method set, a path pattern (`/users/{id}`, optional `{id?}`), an
 * optional name, and per-route middleware. {@link Router.group} applies a shared prefix and
 * middleware to everything registered inside it; {@link Router.match} resolves an inbound
 * method+path to a {@link Route} (with extracted parameters), a 405 (method not allowed), or a 404.
 *
 * It also generates signed URLs ({@link Router.signedUrl}) and validates them
 * ({@link Router.hasValidSignature}, {@link Router.signedMiddleware}) — the Laravel
 * `URL::signedRoute()` / `$request->hasValidSignature()` equivalent, built on an HMAC over a
 * {@link Router.setSigningKey configured} secret.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

import { Str } from '@mason/support'

import { HttpException } from './exceptions'

import type { Middleware, MiddlewareEntry, MiddlewareReference } from './middleware'
import type { Request } from './request'
import type { Response } from './response'
import type { Newable } from '@mason/core'

/** Construction options for {@link Router}. */
export interface RouterOptions {
  /** The secret used to sign and verify URLs (the `app.key` equivalent for {@link Router.signedUrl}). */
  key?: string
}

/** The query parameter carrying a URL's HMAC signature (the Laravel `signature` parameter). */
const SIGNATURE_PARAM = 'signature'

/** The query parameter carrying a signed URL's expiry (unix seconds), if any (the `expires` param). */
const EXPIRES_PARAM = 'expires'

/** What a route handler may return; the kernel coerces non-{@link Response} results. */
export type RouteResult = Response | string | object | null | undefined

/** A closure route handler: receives the (parameter-bound) request and returns a result. */
export type RouteHandlerClosure = (req: Request) => RouteResult | Promise<RouteResult>

/** A controller action: a class plus the method name to invoke, resolved via the container. */
export type ControllerAction = readonly [controller: Newable, method: string]

/**
 * A single-action ("invokable") controller reference — a controller class on its own, or a
 * one-element `[Controller]` tuple. The kernel resolves the instance via the container and calls its
 * `__invoke` method. The Laravel single-action controller / `Route::get($uri, Controller::class)`
 * equivalent.
 */
export type InvokableAction = Newable | readonly [controller: Newable]

/**
 * Either supported handler form: a closure, a `[Controller, method]` pair, or an
 * {@link InvokableAction} (a controller class — or `[Controller]` — whose `__invoke` is called).
 */
export type RouteHandler = RouteHandlerClosure | ControllerAction | InvokableAction

/**
 * Resolves a route-bound parameter to a value (typically a model) — the Laravel `Route::bind`
 * resolver. May return synchronously or as a `Promise` (both covered by `unknown`); returning
 * `null`/`undefined` makes the route a 404 (implicit-binding "not found").
 */
export type BindingResolver = (value: string, req: Request) => unknown

/** The HTTP verbs a route can be registered for. `HEAD` is served by matching a `GET` route. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD'

/** Options for {@link Router.group}: a shared path prefix, shared middleware, and/or a host domain. */
export interface RouteGroupOptions {
  prefix?: string
  /**
   * Shared middleware for every route in the group. Accepts concrete entries (function/class) and
   * `string` names referencing a registered alias or middleware group; names are resolved when a
   * matched route's stack is assembled. The Laravel `Route::group(['middleware' => …])` equivalent.
   */
  middleware?: MiddlewareReference | MiddlewareReference[]
  /**
   * A host pattern (e.g. `{account}.myapp.com`) constraining every route in the group. When groups
   * nest, the innermost `domain` wins. The Laravel `Route::group(['domain' => …])` equivalent.
   */
  domain?: string
}

/** The outcome of {@link Router.match}. */
export type RouteMatch =
  | { readonly type: 'matched'; readonly route: Route; readonly params: Record<string, string> }
  | { readonly type: 'method-not-allowed'; readonly allowed: HttpMethod[] }
  | { readonly type: 'not-found' }

/**
 * A single route in a {@link RouteCache} snapshot — a plain, JSON-serializable description of a
 * registered route. The handler is recorded as a `[controllerName, method]` pair (closures cannot
 * be serialized; see {@link Router.toCache}), and middleware are recorded by name only.
 */
export interface CachedRoute {
  readonly methods: readonly HttpMethod[]
  readonly path: string
  readonly name: string | undefined
  readonly domain: string | undefined
  /** Middleware names (function/class names) — recorded for inspection and optional rehydration. */
  readonly middleware: readonly string[]
  /** The controller class name and method invoked for this route. */
  readonly action: readonly [controller: string, method: string]
}

/** A JSON-serializable snapshot of a {@link Router}'s routes — the `route:cache` artifact. */
export interface RouteCache {
  readonly routes: readonly CachedRoute[]
}

/** Resolves a cached controller class name back to its constructor during rehydration. */
export type ControllerResolver = (name: string) => Newable

/** Resolves a cached middleware name back to a {@link MiddlewareEntry} during rehydration. */
export type MiddlewareResolver = (name: string) => MiddlewareEntry

/** Options controlling how a {@link RouteCache} is rehydrated back into a {@link Router}. */
export interface LoadCacheOptions {
  /** Maps a controller class name to its constructor. Required to reconstruct route handlers. */
  controller: ControllerResolver
  /**
   * Maps a middleware name to a {@link MiddlewareEntry}. Optional: when omitted, cached middleware
   * names are not reattached (the controller action still dispatches), mirroring the fact that the
   * cache records middleware by name only.
   */
  middleware?: MiddlewareResolver
}

/** Every verb {@link Router.any} registers (HEAD is derived from GET, so it is not listed). */
const ALL_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

interface CompiledPath {
  readonly regex: RegExp
  readonly params: string[]
}

/** Escape every regex-significant character so a literal path segment matches verbatim. */
function escapeRegex(input: string): string {
  return input.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

/** Normalize a path: leading slash, collapsed duplicate slashes, no trailing slash (except root). */
function normalizePath(path: string): string {
  let result = path.startsWith('/') ? path : `/${path}`
  result = result.replaceAll(/\/{2,}/g, '/')
  if (result.length > 1 && result.endsWith('/')) result = result.slice(0, -1)
  return result
}

/**
 * Compile a domain pattern (e.g. `{account}.myapp.com`) into an anchored, case-insensitive regex
 * plus the ordered list of `{param}` names. Domain params are matched per dot-delimited label, so a
 * single `{account}` captures one label (not a dotted span). The literal portions are escaped.
 */
function compileDomain(domain: string): CompiledPath {
  const params: string[] = []
  let pattern = ''
  let remaining = domain
  while (remaining.length > 0) {
    const required = /^\{(\w+)\}/.exec(remaining)
    if (required) {
      params.push(required[1]!)
      pattern += '([^.]+)'
      remaining = remaining.slice(required[0].length)
      continue
    }
    const next = remaining.indexOf('{')
    const literal = next === -1 ? remaining : remaining.slice(0, next)
    pattern += escapeRegex(literal)
    remaining = next === -1 ? '' : remaining.slice(literal.length)
  }
  return { regex: new RegExp(`^${pattern}$`, 'i'), params }
}

/** Compile a path pattern into an anchored regex plus the ordered list of parameter names. */
function compilePath(path: string): CompiledPath {
  const params: string[] = []
  const segments = path.split('/').filter((segment) => segment.length > 0)
  let pattern = ''
  for (const segment of segments) {
    const optional = /^\{(\w+)\?\}$/.exec(segment)
    if (optional) {
      params.push(optional[1]!)
      pattern += '(?:/([^/]+))?'
      continue
    }
    const required = /^\{(\w+)\}$/.exec(segment)
    if (required) {
      params.push(required[1]!)
      pattern += '/([^/]+)'
      continue
    }
    pattern += `/${escapeRegex(segment)}`
  }
  return { regex: new RegExp(`^${pattern === '' ? '/' : pattern}$`), params }
}

/**
 * Build the canonical string that gets signed: the path plus its query parameters (excluding the
 * `signature` itself) sorted by key for a stable, order-independent representation. Signing and
 * verification both run through this so a reordered query string still verifies.
 */
function canonicalize(pathname: string, params: URLSearchParams): string {
  const entries = [...params.entries()].filter(([key]) => key !== SIGNATURE_PARAM)
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const search = new URLSearchParams(entries).toString()
  return search.length > 0 ? `${pathname}?${search}` : pathname
}

/** Compute the lower-case hex HMAC-SHA256 of `payload` under `key`. */
function sign(key: string, payload: string): string {
  return createHmac('sha256', key).update(payload).digest('hex')
}

/** Constant-time hex-string comparison; `false` (without throwing) when the lengths differ. */
function hashEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  if (left.length === 0 || left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/** Coerce a {@link Date} or already-unix-seconds number to integer unix seconds. */
function toUnixSeconds(expiresAt: Date | number): number {
  return expiresAt instanceof Date ? Math.floor(expiresAt.getTime() / 1000) : Math.floor(expiresAt)
}

/** Why a signature failed to validate, or `'valid'` — surfaced by {@link Router.validateSignature}. */
export type SignatureResult = 'valid' | 'missing' | 'invalid' | 'expired'

/**
 * A best-effort stable name for a middleware reference: a string name verbatim (so alias/group
 * references survive {@link Router.toCache} and rehydrate cleanly), else a function or constructor
 * name.
 */
function middlewareName(entry: MiddlewareReference): string {
  if (typeof entry === 'string') return entry
  if (typeof entry === 'function') return entry.name
  return entry.constructor.name
}

/** Type guard: is a route handler a `[Controller, method]` controller action (not a closure)? */
function isControllerAction(handler: RouteHandler): handler is ControllerAction {
  return Array.isArray(handler) && handler.length === 2 && typeof handler[1] === 'string'
}

/**
 * Type guard: is a route handler an {@link InvokableAction} — a controller class on its own, or a
 * one-element `[Controller]` tuple (whose `__invoke` the kernel calls)? A plain function is a
 * closure, never an invokable; classes are distinguished from closures by the kernel at dispatch.
 */
function isInvokableTuple(handler: RouteHandler): handler is readonly [controller: Newable] {
  return Array.isArray(handler) && handler.length === 1
}

/**
 * Normalize a non-closure {@link RouteHandler} to a `[Controller, method]` pair for caching: a
 * `[Controller, method]` action passes through, while an invokable (a bare class or `[Controller]`)
 * becomes `[Controller, '__invoke']`. Returns `undefined` for closures, which cannot be serialized.
 */
function toSerializableAction(handler: RouteHandler): readonly [Newable, string] | undefined {
  if (isControllerAction(handler)) return handler
  if (isInvokableTuple(handler)) return [handler[0], '__invoke']
  if (typeof handler === 'function' && isClass(handler)) return [handler, '__invoke']
  return undefined
}

/**
 * Heuristic: is `fn` a class constructor (an invokable controller) rather than a plain closure? ES
 * classes stringify starting with `class`. Closures (arrow/function) never do, so this cleanly
 * separates `router.get(path, MyController)` from `router.get(path, (req) => …)`.
 */
function isClass(fn: RouteHandlerClosure | Newable): fn is Newable {
  return Function.prototype.toString.call(fn).startsWith('class')
}

/** A single registered route. Builder methods ({@link Route.name}, {@link Route.middleware}) chain. */
export class Route {
  readonly methods: readonly HttpMethod[]
  readonly path: string
  readonly handler: RouteHandler
  private readonly compiled: CompiledPath
  private routeName: string | undefined
  private readonly routeMiddleware: MiddlewareReference[]
  private domainPattern: string | undefined
  private compiledDomain: CompiledPath | undefined

  constructor(
    methods: readonly HttpMethod[],
    path: string,
    handler: RouteHandler,
    middleware: readonly MiddlewareReference[] = [],
    domain?: string,
  ) {
    this.methods = methods
    this.path = path
    this.handler = handler
    this.compiled = compilePath(path)
    this.routeMiddleware = [...middleware]
    if (domain !== undefined) this.setDomain(domain)
  }

  /** Name this route so it can be resolved by {@link Router.url}. The `->name()` equivalent. */
  name(name: string): this {
    this.routeName = name
    return this
  }

  /** This route's name, or `undefined` if unnamed. */
  getName(): string | undefined {
    return this.routeName
  }

  /**
   * Constrain this route to a host pattern (e.g. `{account}.myapp.com`). The `->domain()`
   * equivalent: the route only matches when the request host matches, and any `{param}` labels in
   * the domain are extracted into the route's parameters (ahead of path params). Chains like the
   * other builders.
   */
  domain(domain: string): this {
    this.setDomain(domain)
    return this
  }

  /** Compile and store the domain pattern; shared by the constructor and {@link Route.domain}. */
  private setDomain(domain: string): void {
    this.domainPattern = domain
    this.compiledDomain = compileDomain(domain)
  }

  /** This route's domain pattern, or `undefined` when it matches any host. */
  getDomain(): string | undefined {
    return this.domainPattern
  }

  /**
   * Match a request `host` against this route's domain. Returns the extracted domain params (an
   * empty object when the route has no domain — a domain-less route matches any host, mirroring
   * Laravel), or `undefined` when the route has a domain that the host does not satisfy (including
   * when the route requires a domain but no host was supplied).
   */
  matchDomain(host: string | undefined): Record<string, string> | undefined {
    if (this.compiledDomain === undefined) return {}
    if (host === undefined) return undefined
    const result = this.compiledDomain.regex.exec(host)
    if (!result) return undefined
    const params: Record<string, string> = {}
    for (const [index, name] of this.compiledDomain.params.entries()) {
      const value = result[index + 1]
      if (value !== undefined) params[name] = decodeURIComponent(value)
    }
    return params
  }

  /**
   * Append middleware that wraps only this route. Accepts concrete entries (function/class) and
   * `string` names referencing a registered alias or middleware group (resolved at match time). The
   * `->middleware()` equivalent.
   */
  middleware(...entries: MiddlewareReference[]): this {
    this.routeMiddleware.push(...entries)
    return this
  }

  /**
   * The middleware stack for this route (a copy), as registered — so `string` alias/group names are
   * returned verbatim. The {@link Router} resolves these to concrete entries via
   * {@link Router.resolveMiddleware} when dispatching a matched route.
   */
  getMiddleware(): MiddlewareReference[] {
    return [...this.routeMiddleware]
  }

  /** The ordered names of this route's path parameters. */
  parameterNames(): string[] {
    return [...this.compiled.params]
  }

  /** Extract route parameters if `path` matches this route's pattern, else `undefined`. */
  match(path: string): Record<string, string> | undefined {
    const result = this.compiled.regex.exec(path)
    if (!result) return undefined
    const params: Record<string, string> = {}
    for (const [index, name] of this.compiled.params.entries()) {
      const value = result[index + 1]
      if (value !== undefined) params[name] = decodeURIComponent(value)
    }
    return params
  }

  /** Whether this route serves `method` (HEAD falls through to GET). */
  handlesMethod(method: string): boolean {
    const verb = method.toUpperCase()
    if (this.methods.includes(verb as HttpMethod)) return true
    return verb === 'HEAD' && this.methods.includes('GET')
  }

  /** Build a concrete path from this route's pattern, substituting `params`. */
  url(params: Record<string, string | number> = {}): string {
    const filled = this.path.replaceAll(/\{(\w+)\??\}/g, (_full, name: string) => {
      const value = params[name]
      if (value === undefined) {
        if (this.path.includes(`{${name}?}`)) return ''
        throw new Error(`Missing parameter [${name}] for route [${this.path}].`)
      }
      return encodeURIComponent(String(value))
    })
    return normalizePath(filled)
  }
}

interface GroupFrame {
  readonly prefix: string
  readonly middleware: readonly MiddlewareReference[]
  readonly domain: string | undefined
}

/** The seven canonical resource controller methods, in registration order. */
export type ResourceMethod = 'index' | 'create' | 'store' | 'show' | 'edit' | 'update' | 'destroy'

/**
 * Options for {@link Router.resource} / {@link Router.apiResource}. Every option also has a chained
 * counterpart on the returned {@link ResourceRegistration}; values passed here are applied first and
 * may be further narrowed/renamed by chaining.
 */
export interface ResourceOptions {
  /** Register only these resource methods (others are skipped). The Laravel `->only([...])`. */
  only?: readonly ResourceMethod[]
  /** Register every resource method except these. The Laravel `->except([...])`. */
  except?: readonly ResourceMethod[]
  /** Override the generated route name for specific methods. The Laravel `->names([...])`. */
  names?: Partial<Record<ResourceMethod, string>>
  /**
   * Override the URI parameter name(s). A single string renames the resource's one parameter; a map
   * renames per resource-name key (for nested resources). The Laravel `->parameters([...])`.
   */
  parameters?: string | Record<string, string>
  /**
   * Scope nested-resource child URIs to only the trailing parameter (and prefix it with the resource
   * name) for `show`/`edit`/`update`/`destroy`. The Laravel `->shallow()` equivalent.
   */
  shallow?: boolean
}

/** The fixed HTTP verb(s), URI suffix, and whether a `{param}` is needed for one resource method. */
interface ResourceMethodSpec {
  readonly method: ResourceMethod
  readonly verbs: readonly HttpMethod[]
  /** A URI suffix appended after the (optional) `{param}` segment, e.g. `create` / `edit`. */
  readonly suffix: string | undefined
  /** Whether this method addresses a single member (needs the `{param}` segment). */
  readonly member: boolean
}

/** The canonical resource method table — the Laravel `ResourceRegistrar` route map. */
const RESOURCE_SPECS: readonly ResourceMethodSpec[] = [
  { method: 'index', verbs: ['GET'], suffix: undefined, member: false },
  { method: 'create', verbs: ['GET'], suffix: 'create', member: false },
  { method: 'store', verbs: ['POST'], suffix: undefined, member: false },
  { method: 'show', verbs: ['GET'], suffix: undefined, member: true },
  { method: 'edit', verbs: ['GET'], suffix: 'edit', member: true },
  { method: 'update', verbs: ['PUT', 'PATCH'], suffix: undefined, member: true },
  { method: 'destroy', verbs: ['DELETE'], suffix: undefined, member: true },
]

/** The methods an `apiResource` omits (no HTML form-presenting endpoints). */
const API_EXCLUDED: readonly ResourceMethod[] = ['create', 'edit']

/** The enclosing-group context captured when a resource is registered, applied at build time. */
interface ResourceContext {
  readonly prefix: string
  readonly middleware: readonly MiddlewareReference[]
  readonly domain: string | undefined
}

/**
 * A pending resource-route registration — the builder returned by {@link Router.resource} /
 * {@link Router.apiResource}, the Laravel `PendingResourceRegistration` equivalent. Routes are not
 * created when this is returned; instead the registration is **deferred** and finalized (built into
 * real {@link Route}s) the first time the owning {@link Router} is matched, enumerated, has a named
 * URL generated, or is cached. This lets `.only()` / `.except()` / `.names()` / `.parameters()` /
 * `.shallow()` be chained after the call and still take effect — each just narrows/renames config,
 * then returns `this`. The group prefix/middleware/domain in force when {@link Router.resource} was
 * called are captured up-front, so deferred building still honors the enclosing group.
 *
 * Resolving (and re-resolving) is idempotent; the registration builds exactly once.
 */
export class ResourceRegistration {
  private onlyMethods: readonly ResourceMethod[] | undefined
  private exceptMethods: readonly ResourceMethod[] | undefined
  private readonly nameOverrides: Partial<Record<ResourceMethod, string>> = {}
  private parameterName: string | undefined
  private readonly parameterMap: Record<string, string> = {}
  private isShallow = false
  private builtRoutes: Route[] | undefined

  constructor(
    private readonly resourceName: string,
    private readonly controller: Newable,
    private readonly api: boolean,
    private readonly context: ResourceContext,
    private readonly register: (route: Route) => void,
    options: ResourceOptions = {},
  ) {
    if (options.only !== undefined) this.onlyMethods = [...options.only]
    if (options.except !== undefined) this.exceptMethods = [...options.except]
    if (options.names !== undefined) Object.assign(this.nameOverrides, options.names)
    if (options.shallow === true) this.isShallow = true
    if (typeof options.parameters === 'string') this.parameterName = options.parameters
    else if (options.parameters !== undefined) Object.assign(this.parameterMap, options.parameters)
  }

  /** Register only these resource methods. Chains. Re-resolving after the first build is a no-op. */
  only(methods: readonly ResourceMethod[]): this {
    this.onlyMethods = [...methods]
    return this
  }

  /** Register every resource method except these. Chains. */
  except(methods: readonly ResourceMethod[]): this {
    this.exceptMethods = [...methods]
    return this
  }

  /** Override generated route names per method (e.g. `{ show: 'users.profile' }`). Chains. */
  names(overrides: Partial<Record<ResourceMethod, string>>): this {
    Object.assign(this.nameOverrides, overrides)
    return this
  }

  /** Override the URI parameter name (string) or per-resource-name map. Chains. */
  parameters(value: string | Record<string, string>): this {
    if (typeof value === 'string') this.parameterName = value
    else Object.assign(this.parameterMap, value)
    return this
  }

  /** Mark this resource's member routes as shallow (trailing-param-only URIs). Chains. */
  shallow(value?: boolean): this {
    this.isShallow = value ?? true
    return this
  }

  /** The methods this registration will produce, after applying `only`/`except` (and `api`). */
  private selectedMethods(): ResourceMethod[] {
    let excluded = this.api ? [...API_EXCLUDED] : []
    if (this.exceptMethods !== undefined) excluded = [...excluded, ...this.exceptMethods]
    return RESOURCE_SPECS.map((spec) => spec.method).filter((method) => {
      if (this.onlyMethods !== undefined && !this.onlyMethods.includes(method)) return false
      return !excluded.includes(method)
    })
  }

  /** The resolved URI parameter name for this resource (override → string map → singular of name). */
  private resolvedParameter(): string {
    const mapped = this.parameterMap[this.resourceName]
    if (mapped !== undefined) return mapped
    if (this.parameterName !== undefined) return this.parameterName
    return Str.singular(this.resourceName)
  }

  /** Build (once) and register every selected route, returning them. Idempotent. */
  resolve(): Route[] {
    if (this.builtRoutes !== undefined) return this.builtRoutes
    const param = this.resolvedParameter()
    const selected = new Set(this.selectedMethods())
    const built: Route[] = []
    for (const spec of RESOURCE_SPECS) {
      if (!selected.has(spec.method)) continue
      const route = this.buildRoute(spec, param)
      this.register(route)
      built.push(route)
    }
    this.builtRoutes = built
    return built
  }

  /**
   * Construct a single resource {@link Route} for `spec`, naming it `name.method` and applying the
   * captured group prefix/middleware/domain (so a resource declared inside a group is grouped).
   */
  private buildRoute(spec: ResourceMethodSpec, param: string): Route {
    const shallowMember = this.isShallow && spec.member
    const base = shallowMember ? Str.singular(this.resourceName) : this.resourceName
    const segments: string[] = [base]
    if (spec.member) segments.push(`{${param}}`)
    if (spec.suffix !== undefined) segments.push(spec.suffix)
    const fullPath = normalizePath(`${this.context.prefix}/${segments.join('/')}`)
    const route = new Route(
      [...spec.verbs],
      fullPath,
      [this.controller, spec.method],
      this.context.middleware,
      this.context.domain,
    )
    route.name(this.nameOverrides[spec.method] ?? `${this.resourceName}.${spec.method}`)
    return route
  }
}

export class Router {
  private readonly routes: Route[] = []
  private readonly groupStack: GroupFrame[] = []
  private fallbackHandler: RouteHandler | undefined
  private readonly bindings = new Map<string, BindingResolver>()
  private readonly middlewareGroups = new Map<string, MiddlewareReference[]>()
  private readonly middlewareAliases = new Map<string, MiddlewareEntry>()
  private signingKey: string | undefined
  private readonly pendingResources: ResourceRegistration[] = []

  constructor(options: RouterOptions = {}) {
    this.signingKey = options.key
  }

  /** Register a `GET` route (also answers `HEAD`). */
  get(path: string, handler: RouteHandler): Route {
    return this.addRoute(['GET'], path, handler)
  }

  /** Register a `POST` route. */
  post(path: string, handler: RouteHandler): Route {
    return this.addRoute(['POST'], path, handler)
  }

  /** Register a `PUT` route. */
  put(path: string, handler: RouteHandler): Route {
    return this.addRoute(['PUT'], path, handler)
  }

  /** Register a `PATCH` route. */
  patch(path: string, handler: RouteHandler): Route {
    return this.addRoute(['PATCH'], path, handler)
  }

  /** Register a `DELETE` route. */
  delete(path: string, handler: RouteHandler): Route {
    return this.addRoute(['DELETE'], path, handler)
  }

  /** Register an `OPTIONS` route. */
  options(path: string, handler: RouteHandler): Route {
    return this.addRoute(['OPTIONS'], path, handler)
  }

  /** Register a route answering every standard verb. The `Route::any()` equivalent. */
  any(path: string, handler: RouteHandler): Route {
    return this.addRoute([...ALL_METHODS], path, handler)
  }

  /** Register a route for an explicit set of verbs. The `Route::match()` equivalent. */
  on(methods: HttpMethod[], path: string, handler: RouteHandler): Route {
    return this.addRoute(methods, path, handler)
  }

  // --- Resource routes (the `Route::resource` family) -----------------------

  /**
   * Register the seven canonical RESTful routes for `controller` under `name`, mapping each verb+URI
   * to a controller method — the Laravel `Route::resource()` equivalent:
   *
   * - `GET name` → `index` (`name.index`)
   * - `GET name/create` → `create` (`name.create`)
   * - `POST name` → `store` (`name.store`)
   * - `GET name/{param}` → `show` (`name.show`)
   * - `GET name/{param}/edit` → `edit` (`name.edit`)
   * - `PUT|PATCH name/{param}` → `update` (`name.update`)
   * - `DELETE name/{param}` → `destroy` (`name.destroy`)
   *
   * `{param}` defaults to `Str.singular(name)` (override via `options.parameters` or `.parameters()`).
   * Returns a {@link ResourceRegistration} whose `.only()` / `.except()` / `.names()` /
   * `.parameters()` / `.shallow()` narrow or rename the set; the same controls are accepted via
   * `options`. Routes are **deferred**: they materialize (as normal, named, middleware-able,
   * cacheable {@link Route}s) the first time the router is matched/enumerated/url'd/cached, so
   * chaining after this call still takes effect. The enclosing {@link Router.group} context is
   * captured now and applied at build time.
   */
  resource(name: string, controller: Newable, options?: ResourceOptions): ResourceRegistration {
    return this.registerResource(name, controller, false, options)
  }

  /**
   * Like {@link Router.resource} but for APIs: registers the same routes minus `create` and `edit`
   * (the HTML form-presenting endpoints). The Laravel `Route::apiResource()` equivalent.
   */
  apiResource(name: string, controller: Newable, options?: ResourceOptions): ResourceRegistration {
    return this.registerResource(name, controller, true, options)
  }

  /** Shared builder for {@link Router.resource} / {@link Router.apiResource}. */
  private registerResource(
    name: string,
    controller: Newable,
    api: boolean,
    options?: ResourceOptions,
  ): ResourceRegistration {
    const registration = new ResourceRegistration(
      name,
      controller,
      api,
      this.currentResourceContext(),
      (route) => this.routes.push(route),
      options ?? {},
    )
    this.pendingResources.push(registration)
    return registration
  }

  /** Snapshot the active group stack into a {@link ResourceContext} for deferred resource building. */
  private currentResourceContext(): ResourceContext {
    const prefix = this.groupStack.map((frame) => frame.prefix).join('')
    const middleware = this.groupStack.flatMap((frame) => [...frame.middleware])
    let domain: string | undefined
    for (const frame of this.groupStack) {
      if (frame.domain !== undefined) domain = frame.domain
    }
    return { prefix, middleware, domain }
  }

  /**
   * Materialize any not-yet-built resource registrations into real routes. Idempotent and cheap
   * after the first call; invoked by {@link Router.match}, {@link Router.getRoutes},
   * {@link Router.url}, and {@link Router.toCache} so deferred resources are always resolved before
   * the routes are observed.
   */
  private flushResources(): void {
    if (this.pendingResources.length === 0) return
    const pending = this.pendingResources.splice(0)
    for (const registration of pending) registration.resolve()
  }

  /** Apply a shared prefix and/or middleware to every route registered inside `callback`. */
  group(options: RouteGroupOptions, callback: (router: this) => void): this {
    const prefix = options.prefix === undefined ? '' : normalizePath(options.prefix)
    const middleware: MiddlewareReference[] =
      options.middleware === undefined
        ? []
        : Array.isArray(options.middleware)
          ? options.middleware
          : [options.middleware]
    this.groupStack.push({ prefix, middleware, domain: options.domain })
    try {
      callback(this)
    } finally {
      this.groupStack.pop()
    }
    return this
  }

  /** Register a fallback handler invoked when no route matches. The `Route::fallback()` equivalent. */
  fallback(handler: RouteHandler): this {
    this.fallbackHandler = handler
    return this
  }

  /** Register a route-model binding: a `{key}` param resolves through `resolver` (`Route::bind`). */
  bind(key: string, resolver: BindingResolver): this {
    this.bindings.set(key, resolver)
    return this
  }

  /** The binding resolver registered for `key`, if any. */
  binding(key: string): BindingResolver | undefined {
    return this.bindings.get(key)
  }

  // --- Middleware groups + aliases (the `$middlewareGroups` / `$middlewareAliases` family) ------

  /**
   * Register a named middleware *group* — a list of references (concrete entries and/or other
   * alias/group names) that expand in place wherever the group name is used on a route or group. The
   * Laravel `Route::middlewareGroup('web', [...])` equivalent. Re-registering a name replaces it.
   * Names are resolved (recursively) at match time by {@link Router.resolveMiddleware}.
   */
  middlewareGroup(name: string, entries: MiddlewareReference[]): this {
    this.middlewareGroups.set(name, [...entries])
    return this
  }

  /**
   * Register a middleware *alias* — a short `string` name for a single concrete {@link MiddlewareEntry}.
   * The Laravel `$middlewareAliases` / `Route::aliasMiddleware('auth', Authenticate)` equivalent.
   * Re-registering a name replaces it.
   */
  aliasMiddleware(name: string, entry: MiddlewareEntry): this {
    this.middlewareAliases.set(name, entry)
    return this
  }

  /**
   * The references registered for a middleware group, or `undefined` when no group is registered
   * under `name`. Returns a copy; mutating it does not affect the registration.
   */
  getMiddlewareGroup(name: string): MiddlewareReference[] | undefined {
    const group = this.middlewareGroups.get(name)
    return group === undefined ? undefined : [...group]
  }

  /** The concrete entry registered for a middleware alias, or `undefined` when none is registered. */
  getMiddlewareAlias(name: string): MiddlewareEntry | undefined {
    return this.middlewareAliases.get(name)
  }

  /**
   * Resolve a middleware reference list to concrete {@link MiddlewareEntry entries}, expanding
   * `string` names: a name resolves first as an **alias** (→ its single entry), else as a **group**
   * (→ its references, expanded recursively). An unknown name **throws** — mirroring Laravel, which
   * raises when a route references a middleware that is neither an alias nor a group. Cyclic group
   * references (a group that, directly or transitively, contains itself) also throw rather than
   * recursing without bound. Function/class entries pass through unchanged and in order.
   *
   * The {@link HttpKernel} calls this on a matched route's {@link Route.getMiddleware} stack before
   * running it.
   */
  resolveMiddleware(references: readonly MiddlewareReference[]): MiddlewareEntry[] {
    return this.expandMiddleware(references, [])
  }

  /**
   * Recursive worker for {@link Router.resolveMiddleware}. `groupPath` is the stack of group names
   * currently being expanded; revisiting a name already on the path is a cycle (a group that
   * directly or transitively contains itself) and throws. The same group may still appear in
   * sibling branches — only re-entrancy along a single path is rejected.
   */
  private expandMiddleware(
    references: readonly MiddlewareReference[],
    groupPath: readonly string[],
  ): MiddlewareEntry[] {
    const resolved: MiddlewareEntry[] = []
    for (const reference of references) {
      if (typeof reference !== 'string') {
        resolved.push(reference)
        continue
      }
      const alias = this.middlewareAliases.get(reference)
      if (alias !== undefined) {
        resolved.push(alias)
        continue
      }
      const group = this.middlewareGroups.get(reference)
      if (group !== undefined) {
        if (groupPath.includes(reference)) {
          throw new Error(
            `Middleware group [${reference}] references itself ` +
              `(via ${[...groupPath, reference].join(' -> ')}); resolve the cycle.`,
          )
        }
        resolved.push(...this.expandMiddleware(group, [...groupPath, reference]))
        continue
      }
      throw new Error(
        `Middleware [${reference}] is not a registered alias or group. ` +
          'Register it with aliasMiddleware()/middlewareGroup(), or pass a concrete middleware entry.',
      )
    }
    return resolved
  }

  /** Every registered route (a copy). Pending resource registrations are materialized first. */
  getRoutes(): Route[] {
    this.flushResources()
    return [...this.routes]
  }

  // --- Route caching (the `route:cache` family) -----------------------------

  /**
   * Serialize the registered routes to a plain, JSON-serializable {@link RouteCache} snapshot
   * (methods, path, name, domain, middleware names, and the `[controller, method]` action).
   *
   * Closures cannot be serialized. Mirroring Laravel's `route:cache` — which aborts with
   * "Unable to prepare route … for serialization. Uses Closure." — this **throws** when any route
   * uses a closure handler, rather than silently dropping it, so a cache is always complete or
   * absent. Rehydrate with {@link Router.loadCache} or {@link Router.fromCache}.
   */
  toCache(): RouteCache {
    this.flushResources()
    const routes: CachedRoute[] = []
    for (const route of this.routes) {
      const { handler } = route
      const serializable = toSerializableAction(handler)
      if (serializable === undefined) {
        const named = route.getName()
        const label = named === undefined ? route.path : `${route.path} (${named})`
        throw new Error(
          `Unable to prepare route [${label}] for caching: it uses a Closure handler. ` +
            'Convert it to a [Controller, method] action before caching routes.',
        )
      }
      const [controller, method] = serializable
      routes.push({
        methods: [...route.methods],
        path: route.path,
        name: route.getName(),
        domain: route.getDomain(),
        middleware: route.getMiddleware().map((entry) => middlewareName(entry)),
        action: [controller.name, method],
      })
    }
    return { routes }
  }

  /**
   * Rehydrate a {@link RouteCache} onto this Router, appending the cached routes. `options.controller`
   * maps each cached controller name back to its constructor; an optional `options.middleware`
   * resolver reattaches middleware by name (omitted middleware are skipped). Returns `this`.
   */
  loadCache(snapshot: RouteCache, options: LoadCacheOptions): this {
    for (const cached of snapshot.routes) {
      const [controllerName, method] = cached.action
      const controller = options.controller(controllerName)
      const middleware =
        options.middleware === undefined
          ? []
          : cached.middleware.map((name) => options.middleware!(name))
      const route = new Route(
        [...cached.methods],
        cached.path,
        [controller, method],
        middleware,
        cached.domain,
      )
      if (cached.name !== undefined) route.name(cached.name)
      this.routes.push(route)
    }
    return this
  }

  /**
   * Build a fresh {@link Router} from a {@link RouteCache} snapshot, resolving cached controller
   * names through `resolver`. The static `route:cache` rehydration entry point; pass
   * {@link LoadCacheOptions} (or a bare {@link ControllerResolver}) plus optional {@link RouterOptions}.
   */
  static fromCache(
    snapshot: RouteCache,
    resolver: ControllerResolver | LoadCacheOptions,
    options: RouterOptions = {},
  ): Router {
    const router = new Router(options)
    const load = typeof resolver === 'function' ? { controller: resolver } : resolver
    return router.loadCache(snapshot, load)
  }

  /**
   * Resolve an inbound `method`+`path` to a route, a 405, or a 404. When `host` is supplied, routes
   * carrying a {@link Route.domain domain} only match a host that satisfies the pattern, and the
   * domain's `{param}` labels are merged into the result ahead of the path params; routes without a
   * domain match regardless of host. When `host` is omitted, domain-carrying routes are skipped
   * (host-agnostic call sites keep their prior behavior for domain-less routes).
   */
  match(method: string, path: string, host?: string): RouteMatch {
    this.flushResources()
    const normalized = normalizePath(path)
    const allowed = new Set<HttpMethod>()
    for (const route of this.routes) {
      const domainParams = route.matchDomain(host)
      if (domainParams === undefined) continue
      const params = route.match(normalized)
      if (params === undefined) continue
      const merged = { ...domainParams, ...params }
      if (route.handlesMethod(method)) {
        return { type: 'matched', route, params: merged }
      }
      for (const verb of route.methods) allowed.add(verb)
    }
    if (allowed.size > 0) {
      return { type: 'method-not-allowed', allowed: [...allowed] }
    }
    if (this.fallbackHandler !== undefined) {
      const route = new Route(
        [method.toUpperCase() as HttpMethod],
        normalized,
        this.fallbackHandler,
      )
      return { type: 'matched', route, params: {} }
    }
    return { type: 'not-found' }
  }

  /** Build a URL for a named route, optionally appending a query string. The `route()` helper. */
  url(
    name: string,
    params: Record<string, string | number> = {},
    query?: Record<string, string | number>,
  ): string {
    this.flushResources()
    const route = this.routes.find((candidate) => candidate.getName() === name)
    if (route === undefined) throw new Error(`Route [${name}] is not defined.`)
    let url = route.url(params)
    if (query !== undefined) {
      const search = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) search.set(key, String(value))
      const rendered = search.toString()
      if (rendered.length > 0) url += `?${rendered}`
    }
    return url
  }

  // --- Signed URLs (the `URL::signedRoute` family) --------------------------

  /** Set (or replace) the secret used to sign and verify URLs. The app-key configuration step. */
  setSigningKey(key: string): this {
    this.signingKey = key
    return this
  }

  /** The configured signing key, asserting one is set (signing without a key is a programmer error). */
  private requireKey(): string {
    if (this.signingKey === undefined || this.signingKey.length === 0) {
      throw new Error(
        'A signing key is required; construct the Router with { key } or setSigningKey().',
      )
    }
    return this.signingKey
  }

  /**
   * Build a signed URL for the named route. The Laravel `URL::signedRoute()` equivalent: the route
   * URL is generated as usual, an optional `expires` (a {@link Date} or unix-seconds number) is
   * appended, and an HMAC `signature` over the canonical URL is added last. Verify it later with
   * {@link Router.hasValidSignature}.
   */
  signedUrl(
    name: string,
    params: Record<string, string | number> = {},
    expiresAt?: Date | number,
    query: Record<string, string | number> = {},
  ): string {
    const key = this.requireKey()
    const search = new URLSearchParams()
    for (const [param, value] of Object.entries(query)) search.set(param, String(value))
    if (expiresAt !== undefined) search.set(EXPIRES_PARAM, String(toUnixSeconds(expiresAt)))
    const pathname = this.url(name, params)
    const signature = sign(key, canonicalize(pathname, search))
    search.set(SIGNATURE_PARAM, signature)
    return `${pathname}?${search.toString()}`
  }

  /**
   * Build a signed URL that expires after `expiresIn` seconds from now. The Laravel
   * `URL::temporarySignedRoute()` equivalent (with the expiry expressed in seconds rather than a
   * `DateTime`/minutes).
   */
  temporarySignedUrl(
    name: string,
    expiresIn: number,
    params: Record<string, string | number> = {},
    query: Record<string, string | number> = {},
  ): string {
    const expiresAt = Math.floor(Date.now() / 1000) + Math.floor(expiresIn)
    return this.signedUrl(name, params, expiresAt, query)
  }

  /**
   * Validate the signature on a `path?query` string, returning a {@link SignatureResult} describing
   * the outcome (`valid`, `missing`, `invalid`, or `expired`). The low-level check behind
   * {@link Router.hasValidSignature}; a `false`-returning caller can use this to distinguish *why*.
   */
  validateSignature(url: string): SignatureResult {
    const key = this.requireKey()
    const parsed = new URL(url, 'http://localhost')
    const provided = parsed.searchParams.get(SIGNATURE_PARAM)
    if (provided === null) return 'missing'
    const expected = sign(key, canonicalize(parsed.pathname, parsed.searchParams))
    if (!hashEquals(provided, expected)) return 'invalid'
    const expires = parsed.searchParams.get(EXPIRES_PARAM)
    if (expires !== null && Number(expires) < Math.floor(Date.now() / 1000)) return 'expired'
    return 'valid'
  }

  /**
   * Whether `req` carries a valid (and unexpired) signature. The `$request->hasValidSignature()`
   * equivalent: recomputes the HMAC over the request's path+query (minus `signature`) and compares
   * in constant time.
   */
  hasValidSignature(req: Request): boolean {
    return this.validateSignature(req.url()) === 'valid'
  }

  /**
   * A middleware that aborts unsigned/invalid/expired requests with a `403` (the Laravel
   * `signed` / `ValidateSignature` middleware). On a valid signature it passes control inward.
   */
  signedMiddleware(): Middleware {
    return (req, next) => {
      if (this.validateSignature(req.url()) !== 'valid') {
        throw new HttpException(403, 'Invalid signature.')
      }
      return next(req)
    }
  }

  private addRoute(methods: HttpMethod[], path: string, handler: RouteHandler): Route {
    const prefix = this.groupStack.map((frame) => frame.prefix).join('')
    const groupMiddleware = this.groupStack.flatMap((frame) => [...frame.middleware])
    const fullPath = normalizePath(`${prefix}${normalizePath(path)}`)
    // Innermost group's domain wins (later frames override earlier ones).
    let domain: string | undefined
    for (const frame of this.groupStack) {
      if (frame.domain !== undefined) domain = frame.domain
    }
    const route = new Route(methods, fullPath, handler, groupMiddleware, domain)
    this.routes.push(route)
    return route
  }
}
