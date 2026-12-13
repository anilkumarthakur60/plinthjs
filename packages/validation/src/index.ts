/**
 * @plinthjs/validation - a rule-based validator with error bags, the conventional API
 * equivalent.
 *
 * Build a {@link Validator} with `Validator.make(data, rules, messages?)`, then ask whether it
 * `passes()` / `fails()` (async - rules may hit a database via the injected `PresenceVerifier`),
 * read the {@link ErrorBag} via `errors()`, or call `validate()` to extract the validated fields
 * (throwing {@link ValidationError} on failure). Rules are written as a pipe string
 * (`'required|string|min:3'`) or an array mixing names, tuples, closures, and fluent builders
 * (`['required', ['min', 3], Rule.unique('users', 'email'), Password.min(10), (v) => …]`).
 */

/** The Plinth version this build of `validation` ships with. */
export const VERSION = '0.1.0'

export type {
  ClosureRule,
  DatabaseRuleDefinition,
  FieldRules,
  HasherSeam,
  MessagesMap,
  PresenceVerifier,
  RuleConvertible,
  RuleDefinition,
  RuleObject,
  RuleObjectResult,
  RulesMap,
} from './contracts'
export { parseDate, parseDateFormat } from './dates'
export { ErrorBag } from './error-bag'
export {
  detectImageType,
  EXTENSIONS_BY_IMAGE_TYPE,
  type FileLike,
  imageDimensions,
  type ImageSize,
  type ImageType,
  isUploadedFile,
  MIME_BY_IMAGE_TYPE,
} from './files'
export { AuthorizationError, FormRequest, inputWithFiles, validate } from './form-request'
export {
  ConditionalRules,
  DimensionsRule,
  EnumRule,
  ExistsRule,
  FileRule,
  Password,
  Rule,
  type RuleCondition,
  UniqueRule,
} from './rule-builders'
export {
  defaultMessages,
  formatMessage,
  hasKey,
  isEmpty,
  isPresent,
  rule,
  type RuleContext,
  ruleExists,
  type RulePredicate,
  rules,
  sizeOf,
  stringifyValue,
} from './rules'
export { ValidatedInput } from './validated-input'
export { type AfterCallback, ValidationError, Validator } from './validator'
export { expandWildcards, substituteIndices, type WildcardExpansion } from './wildcards'
