/**
 * @plinthjs/authorization — the Laravel `Illuminate\Auth\Access` equivalent.
 *
 * A {@link Gate} that registers named abilities and resource {@link Policy} objects, then answers
 * authorization questions: `allows`/`denies`/`check` booleans, `inspect` for the raw {@link Response},
 * `any`/`none` across several abilities, and `authorize` which throws {@link AuthorizationError} on
 * denial. `resource` registers the standard `viewAny`/`view`/`create`/`update`/`delete` abilities for
 * a policy, `getPolicyFor` looks a policy up by model, `has`/`abilities` report what is defined,
 * `allowIf`/`denyIf` authorize ad-hoc conditions, `before`/`after` hooks short-circuit or backfill
 * decisions, `forUser` binds a default user, and guests (`null`/`undefined`) are denied unless a
 * `before` hook allows them. {@link Response} carries an allow/deny verdict plus an optional message,
 * code, and (via `denyWithStatus`/`denyAsNotFound`) an HTTP status for the denial, and its
 * `authorize` throws when denied. {@link AuthorizationError} carries a structural `status` (the
 * response's, defaulting to `403`) so `@plinthjs/http`'s handler renders it correctly.
 */

/** The Plinth version this build of `authorization` ships with. */
export const VERSION = '0.1.0'

export { AuthorizationError } from './authorization-error'
export {
  type AbilityCallback,
  type AbilityResult,
  type AfterCallback,
  type BeforeCallback,
  Gate,
  type GateCondition,
  type Policy,
} from './gate'
export { Response } from './response'
