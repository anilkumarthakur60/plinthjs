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
  ExceptionHandler,
  MethodNotAllowedHttpException,
  NotFoundHttpException,
} from './exceptions'
import { runMiddleware, terminateMiddleware } from './middleware'
import { Response } from './response'

import type { MiddlewareEntry, Next } from './middleware'
import type { Request } from './request'
import type { Route, RouteHandlerClosure, RouteResult, Router } from './router'
import type { Container, Newable } from '@mason/core'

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
    this.exceptionHandler = options.exceptionHandler ?? new ExceptionHandler()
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
        const bound = await this.bindModels(outerReq.withParams(matched.params), matched.params)
        return await runMiddleware(bound, routeMiddleware, (finalReq) =>
          this.runAction(matched.route, finalReq),
        )
      } catch (error) {
        return this.exceptionHandler.render(outerReq, error)
      }
    }

    let response: Response
    try {
      response = await runMiddleware(req, this.middleware, dispatch)
    } catch (error) {
      // A global middleware threw before a response was produced.
      response = this.exceptionHandler.render(req, error)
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

  /** Invoke a route's handler (closure or resolved controller action) and coerce the result. */
  private async runAction(route: Route, req: Request): Promise<Response> {
    const { handler } = route
    if (typeof handler === 'function') {
      return HttpKernel.toResponse(await handler(req))
    }
    const [controller, method] = handler
    const instance = this.resolveController(controller)
    const action = instance[method]
    if (typeof action !== 'function') {
      throw new TypeError(`Controller action [${controller.name}@${method}] is not callable.`)
    }
    return HttpKernel.toResponse(await (action as RouteHandlerClosure).call(instance, req))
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
