/**
 * Authorization responses — the Laravel `Illuminate\Auth\Access\Response` equivalent. A
 * {@link Response} is the rich result of an authorization check: it carries an allowed/denied
 * verdict plus an optional human-readable message, an optional error code, and (for denials) an
 * optional HTTP status. Gate check callbacks may return a bare boolean (which the {@link Gate}
 * normalizes into a {@link Response}) or build one explicitly via
 * {@link Response.allow}/{@link Response.deny}/{@link Response.denyWithStatus} to attach a message
 * the UI can surface or a status the HTTP layer should render (e.g. a `404` that hides existence).
 */

import { AuthorizationError } from './authorization-error'

/**
 * `Response` — the `Illuminate\Auth\Access\Response` equivalent. Immutable result of an
 * authorization decision: it is either allowed or denied, optionally with a message, an error
 * code, and (when denied) an HTTP status override. Construct one through the
 * {@link Response.allow}/{@link Response.deny}/{@link Response.denyWithStatus} factories rather
 * than the constructor.
 */
export class Response {
  /**
   * @param granted    Whether the decision allows the action.
   * @param msg        Optional human-readable explanation (typically used on denial).
   * @param errCode    Optional machine-readable error code attached to the decision.
   * @param statusCode Optional HTTP status a denial should render as (defaults to `403` downstream).
   */
  private constructor(
    private readonly granted: boolean,
    private readonly msg: string | null = null,
    private readonly errCode: string | number | null = null,
    private readonly statusCode: number | null = null,
  ) {}

  /**
   * Build an allowing response — the `Response::allow` equivalent. The optional `message` and
   * `code` are preserved so callers can surface a reason even on success.
   */
  static allow(message?: string, code?: string | number): Response {
    return new Response(true, message ?? null, code ?? null)
  }

  /**
   * Build a denying response — the `Response::deny` equivalent. The optional `message` and `code`
   * describe why the action was refused.
   */
  static deny(message?: string, code?: string | number): Response {
    return new Response(false, message ?? null, code ?? null)
  }

  /**
   * Build a denying response that should render with the given HTTP status — the
   * `Response::denyWithStatus` equivalent. The status is carried onto the
   * {@link AuthorizationError} thrown by {@link Response.authorize}, so the HTTP exception handler
   * renders e.g. a `404` instead of the default `403`.
   */
  static denyWithStatus(status: number, message?: string, code?: string | number): Response {
    return new Response(false, message ?? null, code ?? null, status)
  }

  /**
   * Build a denying response that renders as a `404 Not Found` — the `Response::denyAsNotFound`
   * equivalent, used to hide a resource's existence from unauthorized users.
   */
  static denyAsNotFound(message?: string, code?: string | number): Response {
    return Response.denyWithStatus(404, message, code)
  }

  /** Whether the decision allows the action — the `Response::allowed` equivalent. */
  allowed(): boolean {
    return this.granted
  }

  /** Whether the decision denies the action — the `Response::denied` equivalent. */
  denied(): boolean {
    return !this.granted
  }

  /** The attached message, or `null` when none was given — the `Response::message` equivalent. */
  message(): string | null {
    return this.msg
  }

  /** The attached error code, or `null` when none was given — the `Response::code` equivalent. */
  code(): string | number | null {
    return this.errCode
  }

  /**
   * The HTTP status a denial should render as, or `null` when none was set (denials default to
   * `403` downstream) — the `Response::status` equivalent.
   */
  status(): number | null {
    return this.statusCode
  }

  /**
   * Assert this response allows the action — the `Response::authorize` equivalent. Returns the
   * response (for chaining) when allowed; otherwise throws so a denial bubbles up to the caller.
   *
   * @throws {AuthorizationError} when {@link Response.denied}, carrying this response (and its
   *         status, when one was set via {@link Response.denyWithStatus}).
   */
  authorize(): this {
    if (!this.granted) throw new AuthorizationError(this)
    return this
  }
}
