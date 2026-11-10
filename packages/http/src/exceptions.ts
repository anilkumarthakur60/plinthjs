/**
 * HTTP exceptions and the exception handler — the Laravel
 * `Symfony\Component\HttpKernel\Exception\HttpException` family plus
 * `App\Exceptions\Handler`. {@link HttpException} carries a status code; {@link ExceptionHandler}
 * renders any thrown error into a {@link Response}, negotiating JSON vs. HTML from the request.
 */
import { Response } from './response'

import type { Request } from './request'
import type { Newable } from '@plinthjs/core'

/**
 * Container token for the application's {@link ExceptionHandler}. Bind a custom handler under this
 * token (the Laravel `App\Exceptions\Handler` contract binding) and {@link HttpKernel} resolves and
 * uses it — `app.singleton(EXCEPTION_HANDLER, () => new MyHandler())`. A symbol token (rather than
 * the {@link ExceptionHandler} class itself) keeps the binding key decoupled, so an app may bind any
 * handler shape without the class participating as a key.
 */
// The explicit `: symbol` annotation is mandated by `isolatedDeclarations` (TS9010) for this
// exported const; ESLint's no-inferrable-types disagrees, so it is disabled on this line.
// eslint-disable-next-line @typescript-eslint/no-inferrable-types -- required by isolatedDeclarations (TS9010) for exported const
export const EXCEPTION_HANDLER: symbol = Symbol('plinth.exceptionHandler')

/**
 * A reportable callback registered via {@link ExceptionHandler.reportable}. Returning `false` halts
 * further reporting of that error (no later reportable callbacks and no default sink run) — the
 * Laravel `reportable(fn)->stop()` / `return false` convention. Any other return (including
 * returning nothing) lets reporting continue; the return is `unknown` so void callbacks fit too.
 */
export type ReportableCallback = (error: unknown) => unknown

/**
 * A renderable callback registered via {@link ExceptionHandler.renderable}. Returning a
 * {@link Response} makes {@link ExceptionHandler.render} use it; returning `undefined` falls through
 * to the next renderable, then the default rendering. The Laravel `renderable(fn)` convention.
 */
export type RenderableCallback = (error: unknown, request?: Request) => Response | undefined

/** The terminal report destination — where un-stopped errors are sent. The settable log seam. */
export type ReportSink = (error: unknown, context: Record<string, unknown>) => void

/** The log severities an exception may be reported at — the PSR-3 / Laravel `level()` levels. */
export type LogLevel =
  | 'debug'
  | 'info'
  | 'notice'
  | 'warning'
  | 'error'
  | 'critical'
  | 'alert'
  | 'emergency'

/** A base HTTP error carrying a status code. The `HttpException` equivalent. */
export class HttpException extends Error {
  /** Extra headers to attach to the rendered response. */
  readonly headers: Record<string, string>

  constructor(
    /** The HTTP status code this exception renders as. */
    readonly status: number,
    message = '',
    headers: Record<string, string> = {},
  ) {
    super(message)
    this.name = 'HttpException'
    this.headers = headers
  }
}

/** A `404 Not Found`. The `NotFoundHttpException` equivalent. */
export class NotFoundHttpException extends HttpException {
  constructor(message = 'Not Found') {
    super(404, message)
    this.name = 'NotFoundHttpException'
  }
}

/** A `405 Method Not Allowed`, advertising the `Allow` header. The `MethodNotAllowedHttpException` equivalent. */
export class MethodNotAllowedHttpException extends HttpException {
  constructor(allowed: string[] = [], message = 'Method Not Allowed') {
    super(405, message, allowed.length > 0 ? { Allow: allowed.join(', ') } : {})
    this.name = 'MethodNotAllowedHttpException'
  }
}

/** The standard reason phrase for a status code, used as a default message. */
function reasonPhrase(status: number): string {
  const phrases: Record<number, string> = {
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    405: 'Method Not Allowed',
    422: 'Unprocessable Entity',
    500: 'Internal Server Error',
  }
  return phrases[status] ?? 'Error'
}

/**
 * `ExceptionHandler` — renders a thrown error to a {@link Response}, the `App\Exceptions\Handler`
 * equivalent. JSON when the request {@link Request.wantsJson wants JSON}, otherwise an HTML page.
 * The handler is deterministic: it derives status and message from the error, never the clock.
 */
export class ExceptionHandler {
  /** Reportable callbacks, run in registration order by {@link ExceptionHandler.report}. */
  private readonly reportCallbacks: ReportableCallback[] = []

  /** Renderable callbacks, tried in registration order by {@link ExceptionHandler.render}. */
  private readonly renderCallbacks: RenderableCallback[] = []

  /**
   * Error constructors whose instances are not reported. Seeded with {@link HttpException} (an
   * `instanceof` check, so every subclass — 404/405/… — is covered too), mirroring Laravel's small
   * internal don't-report list. Extend with {@link ExceptionHandler.ignore} / shrink with
   * {@link ExceptionHandler.stopIgnoring}.
   */
  private readonly ignored: Newable[] = [HttpException]

  /** The terminal report sink; a no-op by default. Replace via {@link ExceptionHandler.reportUsing}. */
  private reportSink: ReportSink = () => {
    // No-op by default: reporting is opt-in via reportUsing() to stay dependency-free.
  }

  /** When `true`, an already-reported error instance is skipped on later {@link report} calls. */
  private deduplicate = false

  /** Exception mappings, applied (first match wins) before reporting/rendering. See {@link map}. */
  private readonly mappers: [Newable, (error: unknown) => unknown][] = []

  /** Per-constructor log levels consulted by {@link ExceptionHandler.levelFor}. */
  private readonly levels: [Newable, LogLevel][] = []

  /**
   * Input keys never flashed back to the session on a validation redirect — the Laravel
   * `$dontFlash` list, seeded with its defaults. `@plinthjs/http` itself has no redirect/flash path,
   * so the list is stored here and exposed via {@link ExceptionHandler.getDontFlash} for the
   * session/validation layer to consume when it re-flashes old input.
   */
  private dontFlashKeys: string[] = ['current_password', 'password', 'password_confirmation']

  /** Error instances already reported, for {@link ExceptionHandler.withoutDuplicates} de-duplication. */
  private readonly reported = new WeakSet()

  /**
   * @param debug When `true`, non-HTTP errors expose their real message (and a stack hint in JSON);
   *              otherwise they render a generic `500`. The `APP_DEBUG` equivalent.
   */
  constructor(private readonly debug = false) {}

  /**
   * The status code an error should render as: an {@link HttpException}'s status, a numeric `status`
   * carried structurally by the error (e.g. a validation `422` or authorization `403`), else `500`.
   */
  statusFor(error: unknown): number {
    if (error instanceof HttpException) return error.status
    return carriedStatus(error) ?? 500
  }

  // --- Exception mapping / levels / dontFlash --------------------------------

  /**
   * Map one exception type to another: whenever an instance of `from` reaches the handler, it is
   * first converted via `to` and the *result* is reported and rendered instead. The Laravel
   * `$exceptions->map(From::class, fn ($e) => new To(..., $e))` equivalent. Mappings are checked in
   * registration order; the first `instanceof` match applies (once — the mapped error is not
   * re-mapped). Chains.
   */
  map<T>(from: Newable<T>, to: (error: T) => unknown): this {
    this.mappers.push([from, to as (error: unknown) => unknown])
    return this
  }

  /** Apply the first matching {@link ExceptionHandler.map} mapping to `error`, if any. */
  mapException(error: unknown): unknown {
    for (const [from, to] of this.mappers) {
      if (error instanceof from) return to(error)
    }
    return error
  }

  /**
   * Set the log level instances of `ctor` are reported at — the Laravel
   * `$exceptions->level(Type::class, LogLevel::WARNING)` equivalent. The level is surfaced as the
   * `level` key of the context passed to the {@link ReportSink}. Chains.
   */
  level(ctor: Newable, logLevel: LogLevel): this {
    this.levels.push([ctor, logLevel])
    return this
  }

  /** The log level `error` reports at: the first registered `instanceof` match, else `'error'`. */
  levelFor(error: unknown): LogLevel {
    for (const [ctor, logLevel] of this.levels) {
      if (error instanceof ctor) return logLevel
    }
    return 'error'
  }

  /**
   * Replace the list of input keys that must never be flashed back on a validation redirect — the
   * Laravel `$exceptions->dontFlash([...])` equivalent. Defaults to `current_password`, `password`,
   * and `password_confirmation`. There is no redirect/flash path inside `@plinthjs/http`, so the list
   * is exposed via {@link ExceptionHandler.getDontFlash} for the session/validation layer that
   * re-flashes old input. Chains.
   */
  dontFlash(keys: string[]): this {
    this.dontFlashKeys = [...keys]
    return this
  }

  /** The input keys never flashed back on a validation redirect (a copy). */
  getDontFlash(): string[] {
    return [...this.dontFlashKeys]
  }

  // --- Reporting (the `report()` half of Laravel's Handler) -----------------

  /**
   * Register a reportable callback. Runs in order during {@link ExceptionHandler.report}; returning
   * `false` from a callback stops all further reporting of that error. Chains.
   */
  reportable(callback: ReportableCallback): this {
    this.reportCallbacks.push(callback)
    return this
  }

  /**
   * Add error constructors to the don't-report list (the Laravel `ignore()` / `$dontReport`
   * equivalent). Matching is by `instanceof`, so a base class also suppresses its subclasses. Chains.
   */
  ignore(...classes: Newable[]): this {
    this.ignored.push(...classes)
    return this
  }

  /** Alias of {@link ExceptionHandler.ignore} — the Laravel `$dontReport` spelling. */
  dontReport(...classes: Newable[]): this {
    return this.ignore(...classes)
  }

  /** Remove error constructors from the don't-report list. The Laravel `stopIgnoring()` equivalent. */
  stopIgnoring(...classes: Newable[]): this {
    const drop = new Set<Newable>(classes)
    for (let i = this.ignored.length - 1; i >= 0; i--) {
      if (drop.has(this.ignored[i]!)) this.ignored.splice(i, 1)
    }
    return this
  }

  /** Whether `error` should be reported: `false` when it (or a superclass) is in the ignore list. */
  shouldReport(error: unknown): boolean {
    for (const ctor of this.ignored) {
      if (error instanceof ctor) return false
    }
    return true
  }

  /** Replace the terminal report sink (the logger seam). The Laravel `reportable`/logger wiring. */
  reportUsing(sink: ReportSink): this {
    this.reportSink = sink
    return this
  }

  /** De-duplicate reports: the same error instance is reported at most once. The `withoutDuplicates()` flag. */
  withoutDuplicates(): this {
    this.deduplicate = true
    return this
  }

  /**
   * A hook for additional report context, merged into every report. Override in a subclass to attach
   * request-scoped data (user id, etc.). The Laravel `Handler::context()` equivalent.
   */
  context(): Record<string, unknown> {
    return {}
  }

  /**
   * Report `error`: if {@link ExceptionHandler.shouldReport} and not a duplicate (when
   * {@link ExceptionHandler.withoutDuplicates} is on), run the reportable callbacks in order — a
   * `false` return stops the chain (the default sink is skipped) — otherwise fall through to the
   * terminal sink. The Laravel `Handler::report()` equivalent.
   */
  report(error: unknown): void {
    const mapped = this.mapException(error)
    if (!this.shouldReport(mapped)) return
    if (this.deduplicate && typeof mapped === 'object' && mapped !== null) {
      if (this.reported.has(mapped)) return
      this.reported.add(mapped)
    }
    for (const callback of this.reportCallbacks) {
      if (callback(mapped) === false) return
    }
    this.reportSink(mapped, { level: this.levelFor(mapped), ...this.context() })
  }

  /** Register a renderable callback, tried first by {@link ExceptionHandler.render}. Chains. */
  renderable(callback: RenderableCallback): this {
    this.renderCallbacks.push(callback)
    return this
  }

  /**
   * Render `error` to a {@link Response}, negotiating JSON vs. HTML from `req`. Any
   * {@link ExceptionHandler.map} mapping is applied first, so renderables and the default rendering
   * see the mapped error.
   */
  render(req: Request, rawError: unknown): Response {
    const error = this.mapException(rawError)
    for (const callback of this.renderCallbacks) {
      const response = callback(error, req)
      if (response !== undefined) return response
    }
    const status = this.statusFor(error)
    const isHttp = error instanceof HttpException
    const message = this.messageFor(error, status, isHttp)
    const extraHeaders = isHttp ? error.headers : {}

    const errors = carriedErrors(error)

    if (req.wantsJson()) {
      const payload: Record<string, unknown> = { message, status }
      // A structural `errors` bag (e.g. from a validation 422) is surfaced for the client.
      if (errors !== undefined) payload['errors'] = errors
      if (this.debug && error instanceof Error && error.stack) payload['exception'] = error.stack
      return Response.json(payload, status).withHeaders(extraHeaders)
    }

    // A browser hitting a validation failure: redirect back to the form with the errors and the old
    // input flashed (the Laravel `back()->withErrors()->withInput()`), so `validate(req, rules)`
    // needs no try/catch in controllers. The session middleware drains the flash intent.
    if (errors !== undefined) {
      const back = req.header('referer') ?? '/'
      return Response.redirectTo(back).withErrors(errors).withInput(req.except(this.dontFlashKeys))
    }

    const html =
      `<!doctype html><html><head><title>${status} ${reasonPhrase(status)}</title></head>` +
      `<body><h1>${status} ${reasonPhrase(status)}</h1><p>${escapeHtml(message)}</p></body></html>`
    return Response.html(html, status).withHeaders(extraHeaders)
  }

  /** The user-facing message for an error, hiding internals for non-debug `500`s. */
  private messageFor(error: unknown, status: number, isHttp: boolean): string {
    if (isHttp && error instanceof HttpException && error.message) return error.message
    if (status >= 500 && !this.debug) return reasonPhrase(status)
    if (error instanceof Error && error.message) return error.message
    return reasonPhrase(status)
  }
}

/**
 * A numeric `status` carried structurally by a non-{@link HttpException} error — the decoupled
 * contract that lets a `@plinthjs/validation` `ValidationError` (422) or `AuthorizationError` (403)
 * render at the right status without `@plinthjs/http` depending on those packages.
 */
function carriedStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const { status } = error
    if (typeof status === 'number') return status
  }
  return undefined
}

/** A structural `field → messages` bag carried by an error (e.g. a validation failure), if any. */
function carriedErrors(error: unknown): Record<string, string[]> | undefined {
  if (typeof error === 'object' && error !== null && 'errors' in error) {
    const { errors } = error
    if (typeof errors === 'object' && errors !== null) {
      return errors as Record<string, string[]>
    }
  }
  return undefined
}

/** Escape the five HTML-significant characters so messages render as text, not markup. */
function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
