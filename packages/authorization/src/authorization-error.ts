/**
 * The authorization failure — the Laravel `Illuminate\Auth\Access\AuthorizationException` equivalent.
 * Thrown by {@link Gate.authorize}/{@link Response.authorize} when an ability is denied. It carries a
 * structural `status = 403` (read by `@mason/http`'s exception handler so the response renders as a
 * Forbidden) alongside the denying {@link Response} and its error code, so callers can inspect why.
 */

import type { Response } from './response'

/**
 * `AuthorizationError` — the `Illuminate\Auth\Access\AuthorizationException` equivalent. Carries the
 * denying {@link Response} (so callers can read its message/code) and a structural `status = 403` so
 * `@mason/http`'s handler renders it as a Forbidden without this package depending on the HTTP layer.
 */
export class AuthorizationError extends Error {
  /** The HTTP status this renders as — read structurally by `@mason/http`'s handler (the Laravel 403). */
  readonly status = 403
  /** The error code attached to the denying {@link Response}, when any. */
  readonly code: string | number | null
  /** The full denying {@link Response} that triggered this error. */
  readonly response: Response

  /**
   * @param response The denying {@link Response}; its message becomes the error message.
   */
  constructor(response: Response) {
    super(response.message() ?? 'This action is unauthorized.')
    this.name = 'AuthorizationError'
    this.response = response
    this.code = response.code()
    // Restore the prototype chain when targeting ES2022 down-levels.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}
