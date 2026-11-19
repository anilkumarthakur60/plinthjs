/**
 * `Router` - registration and matching of HTTP routes, the conventional API
 * equivalent. Routes carry a method set, a path pattern (`/users/{id}`, optional `{id?}`), an
 * optional name, and per-route middleware. {@link Router.group} applies a shared prefix and
 * middleware to everything registered inside it; {@link Router.match} resolves an inbound
 * method+path to a {@link Route} (with extracted parameters), a 405 (method not allowed), or a 404.
 *
 * It also generates signed URLs ({@link Router.signedUrl}) and validates them
 * ({@link Router.hasValidSignature}, {@link Router.signedMiddleware}), built on an HMAC over a
 * {@link Router.setSigningKey configured} secret.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

import { Str } from '@plinthjs/support'

import { HttpException } from './exceptions'
import { Response } from './response'

import type { Middleware, MiddlewareEntry, MiddlewareReference } from './middleware'
import type { Request } from './request'
import type { Newable } from '@plinthjs/core'

/** Construction options for {@link Router}. */
export interface RouterOptions {
  /** The secret used to sign and verify URLs (the `app.key` equivalent for {@link Router.signedUrl}). */
  key?: string
  /**
   * The renderer {@link Router.view} routes defer to. Can also be installed later via
   * {@link Router.renderViewsUsing}; dispatching a view route without one throws.
   */
  viewRenderer?: ViewRenderer
}

/** The query parameter carrying a URL's HMAC signature. */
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
 * A single-action ("invokable") controller reference - a controller class on its own, or a
 * one-element `[Controller]` tuple. The kernel resolves the instance via the container and calls its
 * `__invoke` method.
 */
export type InvokableAction = Newable | readonly [controller: Newable]

/**
 * Either supported handler form: a closure, a `[Controller, method]` pair, or an
 * {@link InvokableAction} (a controller class - or `[Controller]` - whose `__invoke` is called).
 */
export type RouteHandler = RouteHandlerClosure | ControllerAction | InvokableAction

/**
 * Resolves a route-bound parameter to a value (typically a model) - the `Route::bind`
 * resolver. May return synchronously or as a `Promise` (both covered by `unknown`); returning
 * `null`/`undefined` makes the route a 404 (implicit-binding "not found").
 */
export type BindingResolver = (value: string, req: Request) => unknown

/** The HTTP verbs a route can be registered for. `HEAD` is served by matching a `GET` route. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD'

/**
 * A route-parameter constraint: a regex pattern (string or `RegExp`) the parameter's value must
 * fully match for the route to match.
 */
export type WherePattern = string | RegExp

/**
 * A renderer the {@link Router} defers {@link Router.view} routes to - given the view name, the
 * data bag, and the request, it produces the HTML string. The usual view-factory seam: `@plinthjs/http`
 * has no templating, so the app (or `@plinthjs/view`-style package) installs one via
 * {@link Router.renderViewsUsing} or the `viewRenderer` {@link RouterOptions construction option}.
 */
export type ViewRenderer = (
  view: string,
  data: Record<string, unknown>,
  req: Request,
) => string | Promise<string>

/** Options for {@link Router.group}: a shared path prefix, shared middleware, and/or a host domain. */
export interface RouteGroupOptions {
  prefix?: string
  /**
   * Parameter constraints applied to every route registered inside the group - the conventional
   * `Route::group(['where' => [...]])` / group-level `pattern` equivalent. A route's own
   * {@link Route.where} for the same parameter overrides the group's.
   */
  where?: Record<string, WherePattern>
  /**
   * Shared middleware for every route in the group. Accepts concrete entries (function/class) and
   * `string` names referencing a registered alias or middleware group; names are resolved when a
   * matched route's stack is assembled.
   */
  middleware?: MiddlewareReference | MiddlewareReference[]
  /**
   * A host pattern (e.g. `{account}.myapp.com`) constraining every route in the group. When groups
   * nest, the innermost `domain` wins.
   */
  domain?: string
}

/** The outcome of {@link Router.match}. */
export type RouteMatch =
  | { readonly type: 'matched'; readonly route: Route; readonly params: Record<string, string> }
  | { readonly type: 'method-not-allowed'; readonly allowed: HttpMethod[] }
  | { readonly type: 'not-found' }

/**
 * A single route in a {@link RouteCache} snapshot - a plain, JSON-serializable description of a
 * registered route. The handler is recorded as a `[controllerName, method]` pair (closures cannot
 * be serialized; see {@link Router.toCache}), and middleware are recorded by name only.
 */
export interface CachedRoute {
  readonly methods: readonly HttpMethod[]
  readonly path: string
  readonly name: string | undefined
  readonly domain: string | undefined
  /** Middleware names (function/class names) - recorded for inspection and optional rehydration. */
  readonly middleware: readonly string[]
  /** The controller class name and method invoked for this route. */
  readonly action: readonly [controller: string, method: string]
}

/** A JSON-serializable snapshot of a {@link Router}'s routes - the `route:cache` artifact. */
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
  // Inbound request paths are almost always canonical already; skip the regex pass for those.
  if (path === '/' || (path.startsWith('/') && !path.endsWith('/') && !path.includes('//'))) {
    return path
  }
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

/** One segment of a route path: a literal, a required `{param}`, or an optional `{param?}`. */
type PathSegment =
  | { readonly kind: 'literal'; readonly value: string }
  | { readonly kind: 'required'; readonly name: string }
  | { readonly kind: 'optional'; readonly name: string }

/**
 * Split a path into its non-empty segments, classifying full-segment `{param}` / `{param?}`
 * placeholders. Shared by {@link compilePath} and the dispatch-index builder so both agree on
 * which paths are static and how many segments a parametric route can span.
 */
function parseSegments(path: string): PathSegment[] {
  const result: PathSegment[] = []
  for (const segment of path.split('/')) {
    if (segment.length === 0) continue
    const optional = /^\{(\w+)\?\}$/.exec(segment)
    if (optional) {
      result.push({ kind: 'optional', name: optional[1]! })
      continue
    }
    const required = /^\{(\w+)\}$/.exec(segment)
    if (required) {
      result.push({ kind: 'required', name: required[1]! })
      continue
    }
    result.push({ kind: 'literal', value: segment })
  }
  return result
}

/** Compile a path pattern into an anchored regex plus the ordered list of parameter names. */
function compilePath(path: string): CompiledPath {
  const params: string[] = []
  let pattern = ''
  for (const segment of parseSegments(path)) {
    if (segment.kind === 'optional') {
      params.push(segment.name)
      pattern += '(?:/([^/]+))?'
    } else if (segment.kind === 'required') {
      params.push(segment.name)
      pattern += '/([^/]+)'
    } else {
      pattern += `/${escapeRegex(segment.value)}`
    }
  }
  return { regex: new RegExp(`^${pattern === '' ? '/' : pattern}$`), params }
}

/**
 * Count the segments of an already-normalized path (`/` → 0, `/a/b` → 2). Parameter captures are
 * `[^/]+`, so a route can only match paths whose segment count falls in its required..total range -
 * the invariant the dispatch index's length buckets rely on.
 */
function countSegments(path: string): number {
  if (path.length <= 1) return 0
  let count = 1
  for (let index = 1; index < path.length; index += 1) {
    if (path.codePointAt(index) === 47) count += 1
  }
  return count
}

/** The first segment of an already-normalized path (`/a/b` → `a`, `/` → empty). */
function firstSegment(path: string): string {
  if (path.length <= 1) return ''
  const end = path.indexOf('/', 1)
  return end === -1 ? path.slice(1) : path.slice(1, end)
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

/** Why a signature failed to validate, or `'valid'` - surfaced by {@link Router.validateSignature}. */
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

/**
 * The name recorded for a middleware in a route cache. Anonymous middleware (an inline arrow, an
 * anonymous class, a plain object) has no stable name to rehydrate from, so caching fails loudly
 * rather than silently dropping it and leaving the cached route unprotected.
 */
function cacheableMiddlewareName(entry: MiddlewareReference, route: Route): string {
  const name = middlewareName(entry)
  if (name === '' || name === 'Object') {
    const named = route.getName()
    const label = named === undefined ? route.path : `${route.path} (${named})`
    throw new Error(
      `Unable to prepare route [${label}] for caching: it uses anonymous middleware. ` +
        'Register the middleware under an alias (router.aliasMiddleware) and reference it by ' +
        'name, or use a named function or class.',
    )
  }
  return name
}

/** Type guard: is a route handler a `[Controller, method]` controller action (not a closure)? */
function isControllerAction(handler: RouteHandler): handler is ControllerAction {
  return Array.isArray(handler) && handler.length === 2 && typeof handler[1] === 'string'
}

/**
 * Type guard: is a route handler an {@link InvokableAction} - a controller class on its own, or a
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

/** The canonical constraint patterns behind the `whereNumber`/`whereUuid`/… shorthands. */
const WHERE_PATTERNS = {
  number: '[0-9]+',
  alpha: '[a-zA-Z]+',
  alphanumeric: '[a-zA-Z0-9]+',
  uuid: '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',
  ulid: '[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}',
} as const

/** Anchor a {@link WherePattern} so a constraint must match the whole parameter value. */
function compileConstraint(pattern: WherePattern): RegExp {
  const source = typeof pattern === 'string' ? pattern : pattern.source
  return new RegExp(`^(?:${source})$`)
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
  /** Per-parameter constraints; a parameter only matches when its value satisfies the regex. */
  private readonly constraints = new Map<string, RegExp>()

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
   * Match a request `host` against this route's domain. Returns the extracted domain params, or `undefined` when the route has a domain that the host does not satisfy (including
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

  // --- Parameter constraints (the `->where()` family) ------------------------

  /**
   * Constrain route parameter(s) to a regex pattern. Accepts a
   * single `param`/`pattern` pair or a `{ param: pattern }` record; patterns are strings or
   * `RegExp`s, anchored so the **whole** parameter value must match. A non-matching value makes this
   * route not match at all, so the request falls through to later routes (or a 404). Chains.
   */
  where(param: string, pattern: WherePattern): this
  where(patterns: Record<string, WherePattern>): this
  where(paramOrPatterns: string | Record<string, WherePattern>, pattern?: WherePattern): this {
    if (typeof paramOrPatterns === 'string') {
      if (pattern === undefined) {
        throw new Error(`Route.where('${paramOrPatterns}') requires a pattern.`)
      }
      this.constraints.set(paramOrPatterns, compileConstraint(pattern))
      return this
    }
    for (const [param, value] of Object.entries(paramOrPatterns)) {
      this.constraints.set(param, compileConstraint(value))
    }
    return this
  }

  /** Constrain `param` to digits only. Chains. */
  whereNumber(param: string): this {
    return this.where(param, WHERE_PATTERNS.number)
  }

  /** Constrain `param` to ASCII letters only. Chains. */
  whereAlpha(param: string): this {
    return this.where(param, WHERE_PATTERNS.alpha)
  }

  /** Constrain `param` to letters and digits. Chains. */
  whereAlphaNumeric(param: string): this {
    return this.where(param, WHERE_PATTERNS.alphanumeric)
  }

  /** Constrain `param` to a UUID shape. Chains. */
  whereUuid(param: string): this {
    return this.where(param, WHERE_PATTERNS.uuid)
  }

  /** Constrain `param` to a ULID shape. Chains. */
  whereUlid(param: string): this {
    return this.where(param, WHERE_PATTERNS.ulid)
  }

  /** Constrain `param` to one of `values` (matched literally). The `->whereIn()` equivalent. Chains. */
  whereIn(param: string, values: readonly string[]): this {
    const alternation = values.map((value) => escapeRegex(value)).join('|')
    return this.where(param, alternation.length > 0 ? alternation : '(?!)')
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
   * The middleware stack for this route (a copy), as registered - so `string` alias/group names are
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

  /**
   * Extract route parameters if `path` matches this route's pattern, else `undefined`. Any
   * {@link Route.where} constraints are enforced here: a parameter value that fails its constraint
   * makes the whole route a non-match (so an absent optional parameter is never constrained).
   */
  match(path: string): Record<string, string> | undefined {
    const result = this.compiled.regex.exec(path)
    if (!result) return undefined
    const params: Record<string, string> = {}
    for (const [index, name] of this.compiled.params.entries()) {
      const value = result[index + 1]
      if (value !== undefined) {
        // decodeURIComponent only rewrites %-escapes, so unescaped values pass through untouched.
        params[name] = value.includes('%') ? decodeURIComponent(value) : value
      }
    }
    if (this.constraints.size > 0) {
      for (const [name, regex] of this.constraints) {
        const value = params[name]
        if (value !== undefined && !regex.test(value)) return undefined
      }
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
  readonly where: Record<string, WherePattern>
}

/** The seven canonical resource controller methods, in registration order. */
export type ResourceMethod = 'index' | 'create' | 'store' | 'show' | 'edit' | 'update' | 'destroy'

/**
 * Options for {@link Router.resource} / {@link Router.apiResource}. Every option also has a chained
 * counterpart on the returned {@link ResourceRegistration}; values passed here are applied first and
 * may be further narrowed/renamed by chaining.
 */
export interface ResourceOptions {
  /** Register only these resource methods (others are skipped). */
  only?: readonly ResourceMethod[]
  /** Register every resource method except these. */
  except?: readonly ResourceMethod[]
  /** Override the generated route name for specific methods. */
  names?: Partial<Record<ResourceMethod, string>>
  /**
   * Override the URI parameter name(s). A single string renames the resource's one parameter; a map
   * renames per resource-name key (for nested resources).
   */
  parameters?: string | Record<string, string>
  /**
   * For a dot-nested resource (`team.members`), drop the parent prefix from the member routes
   * (`show`/`edit`/`update`/`destroy` become `/members/{member}`, named `members.show`).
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

/** The canonical resource method table - the `ResourceRegistrar` route map. */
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
  readonly where: Record<string, WherePattern>
}

/**
 * A pending resource-route registration - the builder returned by {@link Router.resource} /
 * {@link Router.apiResource}, the `PendingResourceRegistration` equivalent. Routes are not
 * created when this is returned; instead the registration is **deferred** and finalized (built into
 * real {@link Route}s) the first time the owning {@link Router} is matched, enumerated, has a named
 * URL generated, or is cached. This lets `.only()` / `.except()` / `.names()` / `.parameters()` /
 * `.shallow()` be chained after the call and still take effect - each just narrows/renames config,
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

  /** Mark this resource's member routes as shallow (no parent prefix). Chains. */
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

  /** The dot-separated segments of the resource name (`team.members` is `['team', 'members']`). */
  private nameSegments(): string[] {
    return this.resourceName.split('.').filter((segment) => segment.length > 0)
  }

  /** The URI parameter name for the parent resource `segment` of a nested resource. */
  private parentParameter(segment: string): string {
    return this.parameterMap[segment] ?? Str.singular(segment)
  }

  /**
   * The resolved URI parameter name for this resource's own member (override, then string map by
   * full or leaf name, then singular of the leaf name).
   */
  private resolvedParameter(): string {
    const segments = this.nameSegments()
    const leaf = segments.at(-1) ?? this.resourceName
    const mapped = this.parameterMap[this.resourceName] ?? this.parameterMap[leaf]
    if (mapped !== undefined) return mapped
    if (this.parameterName !== undefined) return this.parameterName
    return Str.singular(leaf)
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
    const names = this.nameSegments()
    const leaf = names.at(-1) ?? this.resourceName
    // Shallow member routes drop the parent prefix (`/members/{member}`) and are named by the
    // leaf resource alone (`members.show`); collection routes keep the full nesting.
    const shallowMember = this.isShallow && spec.member
    const segments: string[] = []
    if (shallowMember) {
      segments.push(leaf)
    } else {
      for (const [index, name] of names.entries()) {
        segments.push(name)
        if (index < names.length - 1) segments.push(`{${this.parentParameter(name)}}`)
      }
    }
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
    if (Object.keys(this.context.where).length > 0) route.where(this.context.where)
    route.name(
      this.nameOverrides[spec.method] ??
        `${shallowMember ? leaf : this.resourceName}.${spec.method}`,
    )
    return route
  }
}

/** The singleton-resource methods. */
export type SingletonMethod = 'show' | 'edit' | 'update' | 'destroy'

/** The verb(s), URI suffix, and api-availability for one singleton method. */
interface SingletonMethodSpec {
  readonly method: SingletonMethod
  readonly verbs: readonly HttpMethod[]
  readonly suffix: string | undefined
  /** Whether {@link Router.apiSingleton} registers this method by default. */
  readonly api: boolean
}

/** The canonical singleton method table - the singleton `ResourceRegistrar` route map. */
const SINGLETON_SPECS: readonly SingletonMethodSpec[] = [
  { method: 'show', verbs: ['GET'], suffix: undefined, api: true },
  { method: 'edit', verbs: ['GET'], suffix: 'edit', api: false },
  { method: 'update', verbs: ['PUT', 'PATCH'], suffix: undefined, api: true },
]

/**
 * A pending singleton-resource registration - the builder returned by {@link Router.singleton} /
 * {@link Router.apiSingleton}, the `PendingSingletonResourceRegistration` equivalent. A
 * singleton resource has exactly one instance per context (a profile, a thumbnail), so no `index`,
 * `create`/`store`, or `{param}` segment is registered:
 *
 * - `GET name` → `show` (`name.show`)
 * - `GET name/edit` → `edit` (`name.edit`, omitted by {@link Router.apiSingleton})
 * - `PUT|PATCH name` → `update` (`name.update`)
 * - `DELETE name` → `destroy` (`name.destroy`, only after chaining {@link SingletonRegistration.destroyable})
 *
 * Registration is **deferred** exactly like {@link ResourceRegistration} (built on first
 * match/enumeration), so `.destroyable()` may be chained after the call. The enclosing group
 * context is captured up-front. Resolving is idempotent.
 */
export class SingletonRegistration {
  private isDestroyable = false
  private builtRoutes: Route[] | undefined

  constructor(
    private readonly resourceName: string,
    private readonly controller: Newable,
    private readonly api: boolean,
    private readonly context: ResourceContext,
    private readonly register: (route: Route) => void,
  ) {}

  /** Also register `DELETE name` → `destroy`. Chains. */
  destroyable(value?: boolean): this {
    this.isDestroyable = value ?? true
    return this
  }

  /** Build (once) and register every selected route, returning them. Idempotent. */
  resolve(): Route[] {
    if (this.builtRoutes !== undefined) return this.builtRoutes
    const built: Route[] = []
    for (const spec of SINGLETON_SPECS) {
      if (this.api && !spec.api) continue
      built.push(this.buildRoute(spec.method, spec.verbs, spec.suffix))
    }
    if (this.isDestroyable) built.push(this.buildRoute('destroy', ['DELETE']))
    this.builtRoutes = built
    return built
  }

  /** Construct and register a single singleton {@link Route}, named `name.method`. */
  private buildRoute(
    method: SingletonMethod,
    verbs: readonly HttpMethod[],
    suffix?: string,
  ): Route {
    const segments = suffix === undefined ? this.resourceName : `${this.resourceName}/${suffix}`
    const fullPath = normalizePath(`${this.context.prefix}/${segments}`)
    const route = new Route(
      [...verbs],
      fullPath,
      [this.controller, method],
      this.context.middleware,
      this.context.domain,
    )
    if (Object.keys(this.context.where).length > 0) route.where(this.context.where)
    route.name(`${this.resourceName}.${method}`)
    this.register(route)
    return route
  }
}

/** Anything the router defers building until its routes are first observed. */
interface PendingRegistration {
  resolve(): Route[]
}

/** A route plus its registration position - the merge key that preserves precedence. */
interface DispatchEntry {
  readonly route: Route
  readonly order: number
}

/**
 * Parametric routes that can match a given segment count, split by their first segment: routes
 * opening with a literal are findable by that literal (`byFirst`), while routes opening with a
 * parameter - or an optional, which may vanish and shift a later segment into first position -
 * must be tried against every path of this length (`wildcard`).
 */
interface DynamicBucket {
  readonly byFirst: Map<string, DispatchEntry[]>
  readonly wildcard: DispatchEntry[]
}

/**
 * The lazily built dispatch index behind {@link Router.match}. `staticPaths` maps each fully
 * literal route's exact path to its routes (O(1) lookup, no regex). `dynamicByLength` buckets
 * parametric routes under every segment count they can span (required..total, optionals widening
 * the range), discriminated further by first literal segment - so only same-shape candidates are
 * regex-tested. All entry lists keep registration order; match merges the streams by `order` so
 * precedence, where()-fallthrough, and 405 allowed-method collection behave exactly like the
 * original full scan. Any route registration drops the index ({@link Router.registerRoute});
 * per-route mutations that stay correct without a rebuild (domain(), where()) are read live at
 * match time.
 */
interface DispatchIndex {
  readonly staticPaths: Map<string, DispatchEntry[]>
  readonly dynamicByLength: Map<number, DynamicBucket>
}

export class Router {
  private readonly routes: Route[] = []
  private readonly groupStack: GroupFrame[] = []
  private fallbackHandler: RouteHandler | undefined
  private readonly bindings = new Map<string, BindingResolver>()
  private readonly middlewareGroups = new Map<string, MiddlewareReference[]>()
  private readonly middlewareAliases = new Map<string, MiddlewareEntry>()
  private signingKey: string | undefined
  private readonly pendingResources: PendingRegistration[] = []
  private viewRenderer: ViewRenderer | undefined
  private dispatchIndex: DispatchIndex | undefined

  constructor(options: RouterOptions = {}) {
    this.signingKey = options.key
    this.viewRenderer = options.viewRenderer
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

  // --- Convenience routes (the `Route::view` / `Route::redirect` family) -----

  /**
   * Install the renderer {@link Router.view} routes defer to - the seam an app (or a view package)
   * plugs its template engine into. Chains.
   */
  renderViewsUsing(renderer: ViewRenderer): this {
    this.viewRenderer = renderer
    return this
  }

  /**
   * Register a `GET` route that renders `view` with `data`.
   * `@plinthjs/http` ships no template engine, so rendering is deferred to the {@link ViewRenderer}
   * configured via {@link Router.renderViewsUsing} (or the `viewRenderer` construction option);
   * dispatching the route without one throws a clear error. The renderer's string becomes an HTML
   * {@link Response}.
   */
  view(uri: string, view: string, data: Record<string, unknown> = {}): Route {
    return this.get(uri, async (req) => {
      if (this.viewRenderer === undefined) {
        throw new Error(
          `No view renderer is configured to render [${view}]. ` +
            'Install one with renderViewsUsing() or the { viewRenderer } Router option.',
        )
      }
      return Response.html(await this.viewRenderer(view, data, req))
    })
  }

  /**
   * Register a route answering every verb with a redirect to `destination` (default `302`). The
   * `Route::redirect()` equivalent.
   */
  redirect(uri: string, destination: string, status = 302): Route {
    return this.any(uri, () => Response.redirect(destination, status))
  }

  /** Register a `301` redirect route. */
  permanentRedirect(uri: string, destination: string): Route {
    return this.redirect(uri, destination, 301)
  }

  // --- Resource routes (the `Route::resource` family) -----------------------

  /**
   * Register the seven canonical RESTful routes for `controller` under `name`, mapping each verb+URI
   * to a controller method:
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
   * (the HTML form-presenting endpoints).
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
      (route) => {
        this.registerRoute(route)
      },
      options ?? {},
    )
    this.pendingResources.push(registration)
    return registration
  }

  /**
   * Register a singleton resource - routes for a resource with exactly one instance (a profile, a
   * settings page), mapping `GET name` → `show`, `GET name/edit` → `edit`, and `PUT|PATCH name` →
   * `update` (no `{param}` segment, no `index`/`create`/`store`). Chain {@link SingletonRegistration.destroyable} to add `DELETE name` → `destroy`.
   * Registration is deferred exactly like {@link Router.resource}.
   */
  singleton(name: string, controller: Newable): SingletonRegistration {
    return this.registerSingleton(name, controller, false)
  }

  /**
   * Like {@link Router.singleton} but for APIs: omits the HTML `edit` route, registering only
   * `show` and `update` (plus `destroy` after `.destroyable()`).
   */
  apiSingleton(name: string, controller: Newable): SingletonRegistration {
    return this.registerSingleton(name, controller, true)
  }

  /** Shared builder for {@link Router.singleton} / {@link Router.apiSingleton}. */
  private registerSingleton(
    name: string,
    controller: Newable,
    api: boolean,
  ): SingletonRegistration {
    const registration = new SingletonRegistration(
      name,
      controller,
      api,
      this.currentResourceContext(),
      (route) => {
        this.registerRoute(route)
      },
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
    return { prefix, middleware, domain, where: this.currentGroupWhere() }
  }

  /** The merged group-level parameter constraints, innermost group winning on a key clash. */
  private currentGroupWhere(): Record<string, WherePattern> {
    const merged: Record<string, WherePattern> = {}
    for (const frame of this.groupStack) Object.assign(merged, frame.where)
    return merged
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
    this.groupStack.push({ prefix, middleware, domain: options.domain, where: options.where ?? {} })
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
   * Register a named middleware *group* - a list of references (concrete entries and/or other
   * alias/group names) that expand in place wherever the group name is used on a route or group. The
   * `Route::middlewareGroup('web', [...])` equivalent. Re-registering a name replaces it.
   * Names are resolved (recursively) at match time by {@link Router.resolveMiddleware}.
   */
  middlewareGroup(name: string, entries: MiddlewareReference[]): this {
    this.middlewareGroups.set(name, [...entries])
    return this
  }

  /**
   * Register a middleware *alias* - a short `string` name for a single concrete {@link MiddlewareEntry}.
   *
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
   * (→ its references, expanded recursively). An unknown name **throws**, which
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
   * sibling branches - only re-entrancy along a single path is rejected.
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
   * Closures cannot be serialized. Mirroring the conventional `route:cache` - which aborts with
   * "Unable to prepare route … for serialization. Uses Closure." - this **throws** when any route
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
        middleware: route.getMiddleware().map((entry) => cacheableMiddlewareName(entry, route)),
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
      this.registerRoute(route)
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
    const index = this.dispatchIndex ?? this.buildDispatchIndex()
    const normalized = normalizePath(path)
    const verb = method.toUpperCase() as HttpMethod
    const staticEntries = index.staticPaths.get(normalized)
    const bucket = index.dynamicByLength.get(countSegments(normalized))
    let firstEntries: DispatchEntry[] | undefined
    let wildcardEntries: DispatchEntry[] | undefined
    if (bucket !== undefined) {
      firstEntries = bucket.byFirst.get(firstSegment(normalized))
      if (bucket.wildcard.length > 0) wildcardEntries = bucket.wildcard
    }
    let allowed: Set<HttpMethod> | undefined
    let staticAt = 0
    let firstAt = 0
    let wildcardAt = 0
    for (;;) {
      // Merge the three candidate streams by registration order so precedence is identical to
      // scanning the full route list (the index only prunes routes whose regexes could never
      // match: wrong exact path, out-of-range segment count, or a different first literal).
      const nextStatic = staticEntries === undefined ? undefined : staticEntries[staticAt]
      const nextFirst = firstEntries === undefined ? undefined : firstEntries[firstAt]
      const nextWildcard = wildcardEntries === undefined ? undefined : wildcardEntries[wildcardAt]
      let entry = nextStatic
      let source = 0
      if (nextFirst !== undefined && (entry === undefined || nextFirst.order < entry.order)) {
        entry = nextFirst
        source = 1
      }
      if (nextWildcard !== undefined && (entry === undefined || nextWildcard.order < entry.order)) {
        entry = nextWildcard
        source = 2
      }
      if (entry === undefined) break
      const fromStatic = source === 0
      if (fromStatic) staticAt += 1
      else if (source === 1) firstAt += 1
      else wildcardAt += 1
      const { route } = entry
      // Domains can be attached after registration (chained .domain()), so read them live rather
      // than baking a flag into the index.
      let domainParams: Record<string, string> | undefined
      if (route.getDomain() !== undefined) {
        domainParams = route.matchDomain(host)
        if (domainParams === undefined) continue
      }
      // A static entry was selected by exact-path key equality, which is exactly what its regex
      // would prove - and a parameter-less route has no values for where() to constrain.
      const params = fromStatic ? {} : route.match(normalized)
      if (params === undefined) continue
      if (route.methods.includes(verb) || (verb === 'HEAD' && route.methods.includes('GET'))) {
        const merged = domainParams === undefined ? params : { ...domainParams, ...params }
        return { type: 'matched', route, params: merged }
      }
      allowed ??= new Set<HttpMethod>()
      for (const routeVerb of route.methods) allowed.add(routeVerb)
    }
    if (allowed !== undefined && allowed.size > 0) {
      return { type: 'method-not-allowed', allowed: [...allowed] }
    }
    if (this.fallbackHandler !== undefined) {
      const route = new Route([verb], normalized, this.fallbackHandler)
      return { type: 'matched', route, params: {} }
    }
    return { type: 'not-found' }
  }

  /** Build (and memoize) the {@link DispatchIndex} over the current route list. */
  private buildDispatchIndex(): DispatchIndex {
    const staticPaths = new Map<string, DispatchEntry[]>()
    const dynamicByLength = new Map<number, DynamicBucket>()
    for (const [order, route] of this.routes.entries()) {
      const segments = parseSegments(route.path)
      let optionalCount = 0
      let staticPath = ''
      let isStatic = true
      for (const segment of segments) {
        if (segment.kind === 'literal') {
          staticPath += `/${segment.value}`
        } else {
          isStatic = false
          if (segment.kind === 'optional') optionalCount += 1
        }
      }
      const entry: DispatchEntry = { route, order }
      if (isStatic) {
        const key = staticPath === '' ? '/' : staticPath
        const list = staticPaths.get(key)
        if (list === undefined) staticPaths.set(key, [entry])
        else list.push(entry)
        continue
      }
      const head = segments[0]
      const firstLiteral = head?.kind === 'literal' ? head.value : undefined
      for (let count = segments.length - optionalCount; count <= segments.length; count += 1) {
        let bucket = dynamicByLength.get(count)
        if (bucket === undefined) {
          bucket = { byFirst: new Map<string, DispatchEntry[]>(), wildcard: [] }
          dynamicByLength.set(count, bucket)
        }
        if (firstLiteral === undefined) {
          bucket.wildcard.push(entry)
        } else {
          const list = bucket.byFirst.get(firstLiteral)
          if (list === undefined) bucket.byFirst.set(firstLiteral, [entry])
          else list.push(entry)
        }
      }
    }
    const index: DispatchIndex = { staticPaths, dynamicByLength }
    this.dispatchIndex = index
    return index
  }

  /** Append a registered route and drop the dispatch index so the next match rebuilds it. */
  private registerRoute(route: Route): void {
    this.routes.push(route)
    this.dispatchIndex = undefined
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
   * Build a signed URL for the named route. The `URL::signedRoute()` equivalent: the route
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
   * Build a signed URL that expires after `expiresIn` seconds from now. The conventional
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
   * A middleware that aborts unsigned/invalid/expired requests with a `403`. On a valid signature it passes control inward.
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
    // Group-level parameter constraints apply first so a route-level where() can override them.
    const groupWhere = this.currentGroupWhere()
    if (Object.keys(groupWhere).length > 0) route.where(groupWhere)
    this.registerRoute(route)
    return route
  }
}
