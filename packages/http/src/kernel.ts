/**
 * `HttpKernel` - the request lifecycle.
 * {@link HttpKernel.handle} runs a request through the global middleware stack, matches it against
 * the {@link Router}, runs any route middleware, invokes the handler (resolving controller classes
 * through the `@plinthjs/core` container), and coerces the result to a {@link Response}.
 *
 * Errors (a missing route, a method mismatch, a throwing handler or route middleware) are rendered
 * to a {@link Response} *inside* the pipeline by the {@link ExceptionHandler}, so global middleware
 * always receive a real response from `next()` and can post-process it (save the session, set
 * cookies) even when the request failed. Terminable middleware run after the response exists.
 *
 * The kernel is socket-free: call `handle(request)` with a synthetic {@link Request} to test the
 * entire pipeline without a server.
 */

import {
  EXCEPTION_HANDLER,
  ExceptionHandler,
  MethodNotAllowedHttpException,
  NotFoundHttpException,
} from './exceptions'
import {
  composeMiddleware,
  isTerminable,
  requestForError,
  runMiddleware,
  terminateMiddleware,
} from './middleware'
import { Response } from './response'

import type { MiddlewareEntry, MiddlewareReference, Next, TerminableMiddleware } from './middleware'
import type { Request } from './request'
import type { Route, RouteHandler, RouteHandlerClosure, RouteResult, Router } from './router'
import type { Container, Newable } from '@plinthjs/core'

/**
 * Is `fn` a class constructor (an invokable single-action controller) rather than a plain closure?
 * The primary signal is structural: a class exposing `prototype.__invoke` (own or inherited).
 * Arrow functions and methods have no prototype at all, and plain functions have no `__invoke`.
 * A class without `__invoke` is still recognised by its `class` source prefix so the kernel can
 * report the missing action clearly instead of calling the constructor without `new`.
 */
function isClassConstructor(fn: RouteHandlerClosure | Newable): fn is Newable {
  const proto = (fn as { prototype?: { __invoke?: unknown } }).prototype
  if (typeof proto?.__invoke === 'function') return true
  return Function.prototype.toString.call(fn).startsWith('class')
}

/**
 * Per-route dispatch state, computed once and reused across requests: the resolved middleware
 * stack's composed pipeline (ending in the route action), its terminable subset, and the reference
 * list it was built from (so appending via `route.middleware(...)` invalidates the entry).
 */
interface RoutePipeline {
  source: readonly MiddlewareReference[]
  terminables: readonly TerminableMiddleware[]
  pipeline: Next
}

/**
 * Identity-compare two reference lists. Concrete entries always resolve to themselves, so a stack
 * whose references are unchanged composes to an identical pipeline and the cached one is reusable.
 */
function sameReferences(
  a: readonly MiddlewareReference[],
  b: readonly MiddlewareReference[],
): boolean {
  return a.length === b.length && a.every((reference, index) => reference === b[index])
}

/** Construction options for {@link HttpKernel}. */
export interface HttpKernelOptions {
  /** Global middleware wrapping every request, outermost first. */
  middleware?: MiddlewareEntry[]
  /** Container used to resolve controller classes for `[Controller, method]` route handlers. */
  container?: Container
  /** Handler that renders thrown errors to responses. Defaults to a fresh {@link ExceptionHandler}. */
  exceptionHandler?: ExceptionHandler
  /**
   * Honour an HTML form's `_method` field (`@method("PUT")`): a `POST` carrying `_method` of `PUT`,
   * `PATCH` or `DELETE` is dispatched as that verb, before any middleware runs (so CSRF still
   * applies). Defaults to `true`; `request.realMethod()` keeps the original `POST`.
   */
  methodOverride?: boolean
}

/** The verbs a `POST` form may spoof through `_method`. */
const OVERRIDABLE_METHODS = new Set(['PUT', 'PATCH', 'DELETE'])

export class HttpKernel {
  private readonly router: Router
  private readonly middleware: MiddlewareEntry[]
  private readonly container: Container | undefined
  private readonly exceptionHandler: ExceptionHandler
  private readonly methodOverride: boolean
  /** Composed per-route pipelines; see {@link HttpKernel.routePipeline} for the reuse rules. */
  private readonly pipelines = new WeakMap<Route, RoutePipeline>()
  /** Resolved route actions (`null` = plain closure). `route.handler` is immutable, so no staleness. */
  private readonly actions = new WeakMap<Route, readonly [Newable, string] | null>()

  constructor(router: Router, options: HttpKernelOptions = {}) {
    this.router = router
    this.middleware = options.middleware ?? []
    this.container = options.container
    this.exceptionHandler = HttpKernel.resolveHandler(options.exceptionHandler, this.container)
    this.methodOverride = options.methodOverride ?? true
  }

  /** Apply the `_method` override to a form `POST` (see {@link HttpKernelOptions.methodOverride}). */
  private overrideMethod(req: Request): Request {
    if (!this.methodOverride || req.method() !== 'POST') return req
    const spoofed = req.input('_method')
    if (typeof spoofed !== 'string') return req
    const method = spoofed.toUpperCase()
    return OVERRIDABLE_METHODS.has(method) ? req.withMethod(method) : req
  }

  /**
   * Choose the {@link ExceptionHandler} by precedence: an explicit `options.exceptionHandler` wins;
   * otherwise a handler bound under {@link EXCEPTION_HANDLER} in the container (so an app or service
   * provider can install a custom handler) is resolved; otherwise a fresh {@link ExceptionHandler}.
   */
  private static resolveHandler(
    explicit: ExceptionHandler | undefined,
    container: Container | undefined,
  ): ExceptionHandler {
    if (explicit !== undefined) return explicit
    if (container?.bound(EXCEPTION_HANDLER) === true) {
      return container.make<ExceptionHandler>(EXCEPTION_HANDLER)
    }
    return new ExceptionHandler()
  }

  /**
   * The active {@link ExceptionHandler} (after applying the {@link HttpKernel.resolveHandler}
   * precedence). Exposed so app wiring can configure its report sink, ignore list, etc.
   */
  getExceptionHandler(): ExceptionHandler {
    return this.exceptionHandler
  }

  /**
   * Report `error`, then render it to a {@link Response}. Used at both
   * pipeline catch sites so every thrown error is both reported and rendered.
   */
  private reportThenRender(req: Request, error: unknown): Response {
    try {
      this.exceptionHandler.report(error)
    } catch {
      // A failure while reporting must not prevent the error from being rendered to a response.
    }
    return this.exceptionHandler.render(req, error)
  }

  /** Run `req` through the full pipeline and return the resulting {@link Response}. */
  async handle(incoming: Request): Promise<Response> {
    const req = this.overrideMethod(incoming)
    let routeTerminables: readonly TerminableMiddleware[] = []

    // Route matching + dispatch. Any error here is rendered in place so that global middleware
    // always receive a Response from `next()`.
    const dispatch: Next = async (outerReq) => {
      try {
        const matched = this.router.match(outerReq.method(), outerReq.path(), outerReq.host())
        if (matched.type === 'not-found') throw new NotFoundHttpException()
        if (matched.type === 'method-not-allowed') {
          throw new MethodNotAllowedHttpException(matched.allowed)
        }
        // Resolve + compose the route's middleware first, so an unknown alias/group name fails
        // before anything else runs.
        const entry = this.routePipeline(matched.route)
        routeTerminables = entry.terminables
        let prepared = outerReq.withParams(matched.params)
        // Attach the matched route's name so handlers/middleware can use `req.routeIs(...)`.
        const routeName = matched.route.getName()
        if (routeName !== undefined) prepared = prepared.withRouteName(routeName)
        // Model bindings resolve inside the pipeline, after the route's middleware, so a
        // middleware that rejects (auth, throttle) stops the request before any lookup runs.
        return await entry.pipeline(prepared)
      } catch (error) {
        // Render against the request the route's middleware passed on (a group-level forceJson's
        // Accept header, for example), not the one the route was matched with.
        return this.reportThenRender(requestForError(error) ?? outerReq, error)
      }
    }

    let response: Response
    try {
      response =
        this.middleware.length === 0
          ? await dispatch(req)
          : await runMiddleware(req, this.middleware, dispatch)
    } catch (error) {
      // A global middleware threw before a response was produced.
      response = this.reportThenRender(requestForError(error) ?? req, error)
    }

    if (req.method() === 'HEAD') response.body = null
    // Terminators run global-stack first, then the matched route's - the combined-stack order.
    if (this.middleware.length > 0) {
      await terminateMiddleware(req, response, [...this.middleware, ...routeTerminables])
    } else if (routeTerminables.length > 0) {
      await terminateMiddleware(req, response, routeTerminables)
    }
    return response
  }

  /**
   * The composed pipeline for `route` (its resolved middleware stack ending in the route action).
   * Cached per route so alias/group resolution and closure composition happen once, not per
   * request. A cached entry is reused only while the route's reference list is unchanged
   * ({@link sameReferences} - `route.middleware(...)` can append after registration), and stacks
   * containing `string` references are never cached: their alias/group registrations live in
   * mutable router registries and must be re-resolved each dispatch.
   */
  private routePipeline(route: Route): RoutePipeline {
    const source = route.getMiddleware()
    const cached = this.pipelines.get(route)
    if (cached !== undefined && sameReferences(cached.source, source)) return cached
    const entries = this.router.resolveMiddleware(source)
    const built: RoutePipeline = {
      source,
      terminables: entries.filter((entry) => isTerminable(entry)),
      pipeline: composeMiddleware(entries, async (request) =>
        this.runAction(route, await this.bindModels(request, request.params())),
      ),
    }
    if (!source.some((reference) => typeof reference === 'string')) {
      this.pipelines.set(route, built)
    }
    return built
  }

  /**
   * Resolve the router's route-model bindings for the matched params, attaching the resolved models
   * to the request. A binding that resolves to nullish is a 404 (implicit-binding "not found").
   */
  private async bindModels(req: Request, params: Record<string, string>): Promise<Request> {
    const keys = Object.keys(params)
    if (keys.length === 0) return req
    // Allocated lazily: most requests have params but no registered bindings.
    let resolved: Record<string, unknown> | undefined
    for (const key of keys) {
      const resolver = this.router.binding(key)
      if (resolver === undefined) continue
      const value = params[key]
      if (value === undefined) continue
      const model = await resolver(value, req)
      if (model === null || model === undefined) throw new NotFoundHttpException()
      resolved ??= {}
      resolved[key] = model
    }
    return resolved === undefined ? req : req.withBoundModels(resolved)
  }

  /**
   * Invoke a route's handler and coerce the result. A handler is one of: a closure (called with the
   * request), a `[Controller, method]` action, a `[Controller]` / bare-class invokable (its
   * `__invoke` is called), all resolved through the container. Bare-class invokables are told apart
   * from closures by {@link HttpKernel.resolveAction}.
   */
  private async runAction(route: Route, req: Request): Promise<Response> {
    // `route.handler` never changes, so the class-vs-closure sniff (a `Function.prototype.toString`
    // call) runs once per route. Controller instances are still resolved per request.
    let target = this.actions.get(route)
    if (target === undefined) {
      target = HttpKernel.resolveAction(route.handler) ?? null
      this.actions.set(route, target)
    }
    if (target === null) {
      return HttpKernel.toResponse(await (route.handler as RouteHandlerClosure)(req))
    }
    const [controller, method] = target
    const instance = this.resolveController(controller)
    const action = instance[method]
    if (typeof action !== 'function') {
      throw new TypeError(`Controller action [${controller.name}@${method}] is not callable.`)
    }
    return HttpKernel.toResponse(await (action as RouteHandlerClosure).call(instance, req))
  }

  /**
   * Normalize a {@link RouteHandler} to the controller class plus the method to invoke, or
   * `undefined` when it is a plain closure. A `[Controller, method]` tuple maps to itself; a
   * `[Controller]` tuple or a bare controller **class** maps to `[Controller, '__invoke']` (the
   * single-action controller form). Classes are distinguished from closures by their stringified
   * source (`class …`), so `router.get(path, Controller)` dispatches to `__invoke` while
   * `router.get(path, (req) => …)` stays a closure.
   */
  private static resolveAction(handler: RouteHandler): readonly [Newable, string] | undefined {
    if (Array.isArray(handler)) {
      const [controller, method] = handler as readonly [Newable, string?]
      return [controller, method ?? '__invoke']
    }
    if (typeof handler === 'function' && isClassConstructor(handler)) {
      return [handler, '__invoke']
    }
    return undefined
  }

  /** Resolve a controller instance from the container, or construct it directly when none is set. */
  private resolveController(controller: Newable): Record<string, unknown> {
    const instance = this.container ? this.container.make(controller) : new controller()
    return instance as Record<string, unknown>
  }

  /** Coerce a handler result into a {@link Response}: strings → HTML, objects → JSON, nullish → 204. */
  private static toResponse(result: RouteResult): Response {
    if (result instanceof Response) return result
    if (result === null || result === undefined) return Response.noContent()
    if (typeof result === 'string') return Response.html(result)
    return Response.json(result)
  }
}
