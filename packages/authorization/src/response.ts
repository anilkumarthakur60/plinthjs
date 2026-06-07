/**
 * Authorization responses — the Laravel `Illuminate\Auth\Access\Response` equivalent. A
 * {@link Response} is the rich result of an authorization check: it carries an allowed/denied
 * verdict plus an optional human-readable message and an optional error code. Gate check callbacks
 * may return a bare boolean (which the {@link Gate} normalizes into a {@link Response}) or build one
 * explicitly via {@link Response.allow}/{@link Response.deny} to attach a message the UI can surface.
 */

import { AuthorizationError } from './authorization-error'

/**
 * `Response` — the `Illuminate\Auth\Access\Response` equivalent. Immutable result of an
 * authorization decision: it is either allowed or denied, optionally with a message and (when
 * denied) an error code. Construct one through the {@link Response.allow}/{@link Response.deny}
 * factories rather than the constructor.
 */
export class Response {
  /**
   * @param granted Whether the decision allows the action.
   * @param msg     Optional human-readable explanation (typically used on denial).
   * @param errCode Optional machine-readable error code attached to a denial.
   */
  private constructor(
    private readonly granted: boolean,
    private readonly msg: string | null = null,
    private readonly errCode: string | number | null = null,
  ) {}

  /**
   * Build an allowing response — the `Response::allow` equivalent. The optional `message` is
   * preserved so callers can surface a reason even on success.
   */
  static allow(message?: string): Response {
    return new Response(true, message ?? null, null)
  }

  /**
   * Build a denying response — the `Response::deny` equivalent. The optional `message` and `code`
   * describe why the action was refused.
   */
  static deny(message?: string, code?: string | number): Response {
    return new Response(false, message ?? null, code ?? null)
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
   * Assert this response allows the action — the `Response::authorize` equivalent. Returns the
   * response (for chaining) when allowed; otherwise throws so a denial bubbles up to the caller.
   *
   * @throws {AuthorizationError} when {@link Response.denied}, carrying this response.
   */
  authorize(): this {
    if (!this.granted) throw new AuthorizationError(this)
    return this
  }
}
