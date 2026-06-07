/**
 * HTTP exceptions and the exception handler — the Laravel
 * `Symfony\Component\HttpKernel\Exception\HttpException` family plus
 * `App\Exceptions\Handler`. {@link HttpException} carries a status code; {@link ExceptionHandler}
 * renders any thrown error into a {@link Response}, negotiating JSON vs. HTML from the request.
 */
import { Response } from './response'

import type { Request } from './request'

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

  /** Render `error` to a {@link Response}, negotiating JSON vs. HTML from `req`. */
  render(req: Request, error: unknown): Response {
    const status = this.statusFor(error)
    const isHttp = error instanceof HttpException
    const message = this.messageFor(error, status, isHttp)
    const extraHeaders = isHttp ? error.headers : {}

    if (req.wantsJson()) {
      const payload: Record<string, unknown> = { message, status }
      // A structural `errors` bag (e.g. from a validation 422) is surfaced for the client.
      const errors = carriedErrors(error)
      if (errors !== undefined) payload['errors'] = errors
      if (this.debug && error instanceof Error && error.stack) payload['exception'] = error.stack
      return Response.json(payload, status).withHeaders(extraHeaders)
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
 * contract that lets a `@mason/validation` `ValidationError` (422) or `AuthorizationError` (403)
 * render at the right status without `@mason/http` depending on those packages.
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
