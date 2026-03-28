/**
 * @mason/authorization — the Laravel `Illuminate\Auth\Access` equivalent.
 *
 * A {@link Gate} that registers named abilities and resource {@link Policy} objects, then answers
 * authorization questions: `allows`/`denies`/`check` booleans, `inspect` for the raw {@link Response},
 * `any`/`none` across several abilities, and `authorize` which throws {@link AuthorizationError} on
 * denial. `before`/`after` hooks short-circuit or backfill decisions, `forUser` binds a default user,
 * and guests (`null`/`undefined`) are denied unless a `before` hook allows them. {@link Response}
 * carries an allow/deny verdict plus an optional message and code for the UI.
 */

/** The Mason version this build of `authorization` ships with. */
export const VERSION = '0.1.0'

export {
  type AbilityCallback,
  type AbilityResult,
  type AfterCallback,
  AuthorizationError,
  type BeforeCallback,
  Gate,
  type Policy,
} from './gate'
export { Response } from './response'
