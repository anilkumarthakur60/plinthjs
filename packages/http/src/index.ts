/**
 * @mason/http — the Laravel `Illuminate\Http` request/response + middleware layer (Tier 3).
 *
 * The {@link Request} / {@link Response} value objects, the async middleware pipeline
 * ({@link Middleware} / {@link runMiddleware}, with {@link TerminableMiddleware} support), and the
 * HTTP exception hierarchy ({@link HttpException} and friends) together with the
 * {@link ExceptionHandler} that renders them into responses.
 */

/** The Mason version this build of `http` ships with. */
export const VERSION = '0.1.0'

export {
  ExceptionHandler,
  HttpException,
  MethodNotAllowedHttpException,
  NotFoundHttpException,
} from './exceptions'
export { isTerminable, runMiddleware } from './middleware'
export type { Middleware, MiddlewareEntry, Next, TerminableMiddleware } from './middleware'
export { Request } from './request'
export type { JsonValue, RequestInit } from './request'
export { Response } from './response'
export type { CookieOptions } from './response'
