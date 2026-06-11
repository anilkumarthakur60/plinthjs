/**
 * Middleware — the Laravel `Illuminate\Pipeline`-driven HTTP middleware stack. A
 * {@link Middleware} receives the {@link Request} and a `next` continuation, and either calls
 * `next` (passing control inward) or returns a {@link Response} directly to short-circuit.
 * {@link runMiddleware} composes a stack around a final handler; {@link isTerminable} /
 * {@link TerminableMiddleware} support the `terminate()` hook that runs after the response is built.
 */
import type { Request } from './request'
import type { Response } from './response'

/** The continuation handed to a middleware: invoke it to pass control to the next layer. */
export type Next = (req: Request) => Promise<Response>

/**
 * An HTTP middleware. Call `next(req)` to continue (optionally with a modified request), or return
 * a {@link Response} without calling `next` to short-circuit the stack. The Laravel
 * `handle($request, Closure $next)` equivalent.
 */
export type Middleware = (req: Request, next: Next) => Promise<Response>

/** A middleware that also wants a post-response `terminate()` callback (e.g. session save). */
export interface TerminableMiddleware {
  /** The request-handling phase. */
  handle: Middleware
  /** Runs after the response has been produced. The `terminate($request, $response)` equivalent. */
  terminate(req: Request, res: Response): void | Promise<void>
}

/** A middleware in either supported form: a bare function or a {@link TerminableMiddleware} object. */
export type MiddlewareEntry = Middleware | TerminableMiddleware

/**
 * A middleware *reference* accepted on routes and groups: either a concrete {@link MiddlewareEntry}
 * (function/class) or a `string` naming a registered {@link import('./router').Router.aliasMiddleware
 * alias} or {@link import('./router').Router.middlewareGroup group}. Strings are resolved to concrete
 * entries when a matched route's stack is assembled (see {@link import('./router').Router.resolveMiddleware}).
 */
export type MiddlewareReference = MiddlewareEntry | string

/** Type guard: does this entry carry a `terminate()` hook? */
export function isTerminable(entry: MiddlewareEntry): entry is TerminableMiddleware {
  return typeof entry === 'object' && typeof entry.terminate === 'function'
}

/** Normalize an entry to its handling function. */
function toHandle(entry: MiddlewareEntry): Middleware {
  return typeof entry === 'function' ? entry : entry.handle
}

/**
 * Compose `stack` around `destination` into a single {@link Next}, outermost first. Each layer's
 * `next` is a fixed function (not per-request state), so the composed pipeline is re-entrant: it
 * can be built once, cached, and invoked for many concurrent requests — including a middleware
 * that calls `next` twice, which re-runs the inner chain exactly as an uncached stack would.
 */
export function composeMiddleware(stack: readonly MiddlewareEntry[], destination: Next): Next {
  let next = destination
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const entry = stack[index]
    if (entry === undefined) continue
    const handle = toHandle(entry)
    const inner = next
    next = (request: Request) => handle(request, inner)
  }
  return next
}

/**
 * Compose `stack` around `destination`, running the middleware left-to-right (outermost first) and
 * returning the resulting {@link Response}. Equivalent to passing the request through Laravel's
 * `Pipeline`. A middleware that returns without calling `next` short-circuits everything inward.
 */
export function runMiddleware(
  req: Request,
  stack: MiddlewareEntry[],
  destination: Next,
): Promise<Response> {
  return composeMiddleware(stack, destination)(req)
}

/**
 * Invoke `terminate()` on every terminable entry in `stack`, in order, after the response is sent.
 * Errors in one terminator do not prevent the others from running.
 */
export async function terminateMiddleware(
  req: Request,
  res: Response,
  stack: readonly MiddlewareEntry[],
): Promise<void> {
  for (const entry of stack) {
    if (isTerminable(entry)) {
      await entry.terminate(req, res)
    }
  }
}
