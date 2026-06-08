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

/** Either supported handler form: a closure or a `[Controller, method]` pair. */
export type RouteHandler = RouteHandlerClosure | ControllerAction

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
  return Array.isArray(handler)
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

export class Router {
  private readonly routes: Route[] = []
  private readonly groupStack: GroupFrame[] = []
  private fallbackHandler: RouteHandler | undefined
  private readonly bindings = new Map<string, BindingResolver>()
  private readonly middlewareGroups = new Map<string, MiddlewareReference[]>()
  private readonly middlewareAliases = new Map<string, MiddlewareEntry>()
  private signingKey: string | undefined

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

  /** Every registered route (a copy). */
  getRoutes(): Route[] {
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
    const routes: CachedRoute[] = []
    for (const route of this.routes) {
      const { handler } = route
      if (!isControllerAction(handler)) {
        const named = route.getName()
        const label = named === undefined ? route.path : `${route.path} (${named})`
        throw new Error(
          `Unable to prepare route [${label}] for caching: it uses a Closure handler. ` +
            'Convert it to a [Controller, method] action before caching routes.',
        )
      }
      const [controller, method] = handler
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
