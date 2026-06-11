/**
 * `HttpKernel` — the request lifecycle, the Laravel `Illuminate\Foundation\Http\Kernel` equivalent.
 * {@link HttpKernel.handle} runs a request through the global middleware stack, matches it against
 * the {@link Router}, runs any route middleware, invokes the handler (resolving controller classes
 * through the `@mason/core` container), and coerces the result to a {@link Response}.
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
import { runMiddleware, terminateMiddleware } from './middleware'
import { Response } from './response'

import type { MiddlewareEntry, Next } from './middleware'
import type { Request } from './request'
import type { Route, RouteHandler, RouteHandlerClosure, RouteResult, Router } from './router'
import type { Container, Newable } from '@mason/core'

/**
 * Heuristic: is `fn` a class constructor (an invokable single-action controller) rather than a plain
 * closure? ES classes stringify starting with `class`; arrow/regular functions never do. Used to
 * tell `router.get(path, Controller)` (→ `__invoke`) apart from a closure handler.
 */
function isClassConstructor(fn: RouteHandlerClosure | Newable): fn is Newable {
  return Function.prototype.toString.call(fn).startsWith('class')
}

/** Construction options for {@link HttpKernel}. */
export interface HttpKernelOptions {
  /** Global middleware wrapping every request, outermost first. */
  middleware?: MiddlewareEntry[]
  /** Container used to resolve controller classes for `[Controller, method]` route handlers. */
  container?: Container
  /** Handler that renders thrown errors to responses. Defaults to a fresh {@link ExceptionHandler}. */
  exceptionHandler?: ExceptionHandler
}

export class HttpKernel {
  private readonly router: Router
  private readonly middleware: MiddlewareEntry[]
  private readonly container: Container | undefined
  private readonly exceptionHandler: ExceptionHandler

  constructor(router: Router, options: HttpKernelOptions = {}) {
    this.router = router
    this.middleware = options.middleware ?? []
    this.container = options.container
    this.exceptionHandler = HttpKernel.resolveHandler(options.exceptionHandler, this.container)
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
   * Report `error` (guarded so a throwing report can never break rendering — the Laravel handler
   * also isolates reporting from rendering), then render it to a {@link Response}. Used at both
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
  async handle(req: Request): Promise<Response> {
    let routeMiddleware: MiddlewareEntry[] = []

    // Route matching + dispatch. Any error here is rendered in place so that global middleware
    // always receive a Response from `next()`.
    const dispatch: Next = async (outerReq) => {
      try {
        const matched = this.router.match(outerReq.method(), outerReq.path(), outerReq.host())
        if (matched.type === 'not-found') throw new NotFoundHttpException()
        if (matched.type === 'method-not-allowed') {
          throw new MethodNotAllowedHttpException(matched.allowed)
        }
        // Resolve any string alias/group references on the matched route to concrete entries.
        routeMiddleware = this.router.resolveMiddleware(matched.route.getMiddleware())
        let prepared = outerReq.withParams(matched.params)
        // Attach the matched route's name so handlers/middleware can use `req.routeIs(...)`.
        const routeName = matched.route.getName()
        if (routeName !== undefined) prepared = prepared.withRouteName(routeName)
        const bound = await this.bindModels(prepared, matched.params)
        return await runMiddleware(bound, routeMiddleware, (finalReq) =>
          this.runAction(matched.route, finalReq),
        )
      } catch (error) {
        return this.reportThenRender(outerReq, error)
      }
    }

    let response: Response
    try {
      response = await runMiddleware(req, this.middleware, dispatch)
    } catch (error) {
      // A global middleware threw before a response was produced.
      response = this.reportThenRender(req, error)
    }

    if (req.method() === 'HEAD') response.body = null
    await terminateMiddleware(req, response, [...this.middleware, ...routeMiddleware])
    return response
  }

  /**
   * Resolve the router's route-model bindings for the matched params, attaching the resolved models
   * to the request. A binding that resolves to nullish is a 404 (implicit-binding "not found").
   */
  private async bindModels(req: Request, params: Record<string, string>): Promise<Request> {
    const resolved: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(params)) {
      const resolver = this.router.binding(key)
      if (resolver === undefined) continue
      const model = await resolver(value, req)
      if (model === null || model === undefined) throw new NotFoundHttpException()
      resolved[key] = model
    }
    return Object.keys(resolved).length > 0 ? req.withBoundModels(resolved) : req
  }

  /**
   * Invoke a route's handler and coerce the result. A handler is one of: a closure (called with the
   * request), a `[Controller, method]` action, a `[Controller]` / bare-class invokable (its
   * `__invoke` is called), all resolved through the container. Bare-class invokables are told apart
   * from closures by {@link HttpKernel.resolveAction}.
   */
  private async runAction(route: Route, req: Request): Promise<Response> {
    const target = HttpKernel.resolveAction(route.handler)
    if (target === undefined) {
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
