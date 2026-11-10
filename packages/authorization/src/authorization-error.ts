/**
 * The authorization failure — the Laravel `Illuminate\Auth\Access\AuthorizationException` equivalent.
 * Thrown by {@link Gate.authorize}/{@link Response.authorize} when an ability is denied. It carries a
 * structural `status` (read by `@plinthjs/http`'s exception handler so the response renders with the
 * right code — `403` by default, or whatever the denying {@link Response} set via `denyWithStatus`/
 * `denyAsNotFound`) alongside the response and its error code, so callers can inspect why.
 */

import type { Response } from './response'

/**
 * `AuthorizationError` — the `Illuminate\Auth\Access\AuthorizationException` equivalent. Carries the
 * denying {@link Response} (so callers can read its message/code) and a structural `status` so
 * `@plinthjs/http`'s handler renders it without this package depending on the HTTP layer. The status is
 * the response's own (e.g. `404` from `denyAsNotFound`), falling back to the Laravel `403`.
 */
export class AuthorizationError extends Error {
  /** The HTTP status this renders as — the denying response's status, or the default `403`. */
  readonly status: number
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
    this.status = response.status() ?? 403
    // Restore the prototype chain when targeting ES2022 down-levels.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}
