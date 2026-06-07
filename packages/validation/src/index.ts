/**
 * @mason/validation — a rule-based validator with error bags, the `Illuminate\Validation`
 * equivalent.
 *
 * Build a {@link Validator} with `Validator.make(data, rules, messages?)`, then ask whether it
 * `passes()` / `fails()`, read the {@link ErrorBag} via `errors()`, or call `validate()` to extract
 * the validated fields (throwing {@link ValidationError} on failure). Rules are written as a pipe
 * string (`'required|string|min:3'`) or an array (`['required', ['min', 3], (v) => …]`).
 */

/** The Mason version this build of `validation` ships with. */
export const VERSION = '0.1.0'

export { ErrorBag } from './error-bag'
export { AuthorizationError, FormRequest } from './form-request'
export {
  defaultMessages,
  formatMessage,
  isEmpty,
  isPresent,
  type RulePredicate,
  rule,
  ruleExists,
  rules,
  sizeOf,
} from './rules'
export {
  type ClosureRule,
  type FieldRules,
  type MessagesMap,
  type RuleDefinition,
  type RulesMap,
  ValidationError,
  Validator,
} from './validator'
