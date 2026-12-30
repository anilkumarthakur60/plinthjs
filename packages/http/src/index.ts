/**
 * @plinthjs/http - the conventional API and its supporting layer (Tier 3).
 *
 * The {@link Request} / {@link Response} value objects - including response macros
 * ({@link Response.macro}), redirect helpers with flash intent ({@link Response.redirectTo} /
 * {@link Response.with}), and file/download builders ({@link Response.file} /
 * {@link Response.download}) - the async middleware pipeline ({@link Middleware} /
 * {@link runMiddleware}, with {@link TerminableMiddleware} support), the HTTP exception hierarchy
 * ({@link HttpException} and friends) and its {@link ExceptionHandler}, the {@link Router} (params,
 * optional params, groups, named routes + URL generation, signed URLs via {@link Router.signedUrl},
 * fallback), the {@link HttpKernel} that drives the request lifecycle over the `@plinthjs/core`
 * container, and a {@link createServer}/{@link serve} adapter over Node's built-in `node:http`.
 */

/** The Plinth version this build of `http` ships with. */
export const VERSION = '0.1.0'

export { httpCommands } from './commands'
export {
  enterMaintenance,
  leaveMaintenance,
  MAINTENANCE_FILE,
  maintenanceMode,
  type MaintenanceState,
  maintenanceState,
} from './maintenance'
export { Controller } from './controller'
export {
  abort,
  abortIf,
  abortUnless,
  EXCEPTION_HANDLER,
  ExceptionHandler,
  HttpException,
  type LogLevel,
  MethodNotAllowedHttpException,
  NotFoundHttpException,
  type RenderableCallback,
  type ReportableCallback,
  type ReportSink,
} from './exceptions'
export { HttpKernel, type HttpKernelOptions } from './kernel'
export { isTerminable, runMiddleware, terminateMiddleware } from './middleware'
export type {
  Middleware,
  MiddlewareEntry,
  MiddlewareReference,
  Next,
  TerminableMiddleware,
} from './middleware'
export type { MultipartField, MultipartFilePart, MultipartParseResult } from './multipart'
export { PayloadTooLargeHttpException, Request } from './request'
export type { FromNodeOptions, JsonValue, RequestInit, TrustedProxies } from './request'
export { UploadedFile } from './uploaded-file'
export type { UploadedFileInit } from './uploaded-file'
export { Response } from './response'
export type {
  CookieOptions,
  FlashBag,
  JsonStreamData,
  ResponseMacro,
  StreamChunk,
  StreamSource,
} from './response'
export {
  type BindingResolver,
  type CachedRoute,
  type ControllerAction,
  type ControllerResolver,
  type HttpMethod,
  type InvokableAction,
  type LoadCacheOptions,
  type MiddlewareResolver,
  ResourceRegistration,
  type ResourceMethod,
  type ResourceOptions,
  Route,
  type RouteCache,
  type RouteGroupOptions,
  type RouteHandler,
  type RouteHandlerClosure,
  type RouteMatch,
  type RouteResult,
  Router,
  type RouterOptions,
  type SignatureResult,
  SingletonRegistration,
  type SingletonMethod,
  type ViewRenderer,
  type WherePattern,
} from './router'
export { errorPrinter } from './error-printer'
export type { ErrorPrinterOptions } from './error-printer'
export { requestLogger } from './request-log'
export type { HandledRequest, RequestLoggerOptions } from './request-log'
export { TestClient, TestResponse } from './test-client'
export type { RequestHandler, TestClientOptions, TestForm } from './test-client'
export { createServer, gracefulShutdown, serve } from './server'
export type { GracefulShutdownOptions, ServerOptions } from './server'
export { cors, securityHeaders, throttle } from './presets'
export type {
  CorsOptions,
  RateLimiterSeam,
  SecurityHeadersOptions,
  ThrottleOptions,
} from './presets'
