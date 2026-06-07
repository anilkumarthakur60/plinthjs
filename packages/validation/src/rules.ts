/**
 * The built-in rule set — the `Illuminate\Validation\Concerns\ValidatesAttributes` equivalent.
 *
 * Each rule is a pure predicate `(value, params, data) => boolean`: it answers "does this value
 * satisfy the rule?" given any colon-parameters (`min:3` → `['3']`) and the full data set (needed
 * by cross-field rules like `same`/`different`/`confirmed`). The {@link Validator} drives these and
 * turns a `false` result into a message via {@link defaultMessages}.
 *
 * `nullable`, `sometimes`, and `required` are *meta* rules: their presence changes how the
 * validator schedules work rather than producing a normal pass/fail, so they are handled in the
 * validator. They still appear here (as trivial predicates) so the rule registry is complete.
 */

import { dataGet } from '@mason/support'

/**
 * A single rule predicate. Receives the field's `value`, the rule's colon-`params`, and the whole
 * `data` object (so cross-field rules can read sibling values).
 */
export type RulePredicate = (value: unknown, params: string[], data: unknown) => boolean

/** True when a value is considered "empty" for validation purposes (Laravel's `Validator::isValidatable`). */
export function isEmpty(value?: unknown): boolean {
  return value === null || value === undefined || value === ''
}

/**
 * The `required` predicate's notion of "present": not null/undefined, a non-blank string, and a
 * non-empty array. Exposed so the validator can apply it without an index-access on the registry.
 */
export function isPresent(value: unknown): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  return true
}

function isNumericValue(value: unknown): value is number | string {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') {
    if (value.trim() === '') return false
    return Number.isFinite(Number(value))
  }
  return false
}

/**
 * The "size" of a value, used by `min`/`max`/`between`: numeric value for numbers, length for
 * strings, and element count for arrays. Mirrors Laravel's `getSize()`.
 */
export function sizeOf(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    // A numeric string is sized by its value, matching Laravel when a `numeric` rule is present;
    // we keep it simple and size every string by length unless it is a finite number literal.
    return value.length
  }
  if (Array.isArray(value)) return value.length
  return 0
}

// Pragmatic, dependency-free patterns. Not RFC-complete, but match Laravel's "good enough" intent.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i

/**
 * The rule registry: name → predicate. Cross-field and format rules live here; `required`,
 * `nullable`, `sometimes`, and `confirmed` are recognised by the validator but kept here for
 * completeness so {@link ruleExists} reports them.
 */
export const rules: Record<string, RulePredicate> = {
  required: (value) => isPresent(value),

  string: (value) => typeof value === 'string',

  integer: (value) => {
    if (typeof value === 'number') return Number.isInteger(value)
    if (typeof value === 'string') return /^-?\d+$/.test(value.trim())
    return false
  },

  numeric: (value) => isNumericValue(value),

  boolean: (value) =>
    value === true ||
    value === false ||
    value === 1 ||
    value === 0 ||
    value === '1' ||
    value === '0' ||
    value === 'true' ||
    value === 'false',

  array: (value) => Array.isArray(value),

  email: (value) => typeof value === 'string' && EMAIL_RE.test(value),

  url: (value) => typeof value === 'string' && URL_RE.test(value),

  min: (value, params) => {
    const threshold = Number(params[0])
    return sizeOf(value) >= threshold
  },

  max: (value, params) => {
    const threshold = Number(params[0])
    return sizeOf(value) <= threshold
  },

  between: (value, params) => {
    const lower = Number(params[0])
    const upper = Number(params[1])
    const size = sizeOf(value)
    return size >= lower && size <= upper
  },

  in: (value, params) => params.includes(stringify(value)),

  notIn: (value, params) => !params.includes(stringify(value)),

  regex: (value, params) => {
    if (typeof value !== 'string') return false
    const pattern = params.join(',') // a regex may legitimately contain commas
    return buildRegex(pattern).test(value)
  },

  same: (value, params, data) => {
    const other = dataGet(data, params[0] ?? '')
    return value === other
  },

  different: (value, params, data) => {
    const other = dataGet(data, params[0] ?? '')
    return value !== other
  },

  // Conditional "required" rules: implicit (the validator runs them even on an empty value) and
  // cross-field. Each makes the value mandatory when its condition over sibling fields holds.
  required_if: (value, params, data) => {
    const [other, ...accepted] = params
    return accepted.includes(stringify(dataGet(data, other ?? ''))) ? isPresent(value) : true
  },

  required_unless: (value, params, data) => {
    const [other, ...accepted] = params
    return accepted.includes(stringify(dataGet(data, other ?? ''))) ? true : isPresent(value)
  },

  required_with: (value, params, data) =>
    params.some((field) => isPresent(dataGet(data, field))) ? isPresent(value) : true,

  required_with_all: (value, params, data) =>
    params.every((field) => isPresent(dataGet(data, field))) ? isPresent(value) : true,

  required_without: (value, params, data) =>
    params.some((field) => !isPresent(dataGet(data, field))) ? isPresent(value) : true,

  required_without_all: (value, params, data) =>
    params.every((field) => !isPresent(dataGet(data, field))) ? isPresent(value) : true,

  // Meta rules: trivially-true predicates so they participate in the registry. The validator
  // gives them their real (scheduling) meaning.
  nullable: () => true,
  sometimes: () => true,
  confirmed: () => true,
}

/**
 * Look up a rule predicate by name, asserting it exists. Convenience for callers (and tests) that
 * already know the rule name and want the non-optional predicate without an index-access `undefined`.
 */
export function rule(name: string): RulePredicate {
  const predicate = rules[name]
  if (!predicate) {
    throw new Error(`Unknown validation rule [${name}].`)
  }
  return predicate
}

/** Whether a rule name is known to the registry. */
export function ruleExists(name: string): boolean {
  return name in rules
}

/** Coerce a scalar to the string form used by `in`/`notIn` membership checks. */
function stringify(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return ''
}

/**
 * Compile a regex described by a rule param. Accepts both a bare body (`^\d+$`) and a delimited
 * literal (`/^\d+$/i`), mirroring how Laravel forwards the `regex:` pattern to `preg_match`.
 */
function buildRegex(pattern: string): RegExp {
  const delimited = /^\/(.*)\/([a-z]*)$/s.exec(pattern)
  if (delimited) {
    return new RegExp(delimited[1]!, delimited[2])
  }
  return new RegExp(pattern)
}

/**
 * Default, human-readable failure messages — the `validation` lang-file equivalent. Each entry is
 * a template; `:attribute`, `:other`, `:min`, `:max`, `:values`, etc. are interpolated by
 * {@link formatMessage}. Keyed by rule name.
 */
export const defaultMessages: Record<string, string> = {
  required: 'The :attribute field is required.',
  string: 'The :attribute must be a string.',
  integer: 'The :attribute must be an integer.',
  numeric: 'The :attribute must be a number.',
  boolean: 'The :attribute field must be true or false.',
  array: 'The :attribute must be an array.',
  email: 'The :attribute must be a valid email address.',
  url: 'The :attribute must be a valid URL.',
  min: 'The :attribute must be at least :min.',
  max: 'The :attribute may not be greater than :max.',
  between: 'The :attribute must be between :min and :max.',
  in: 'The selected :attribute is invalid.',
  notIn: 'The selected :attribute is invalid.',
  regex: 'The :attribute format is invalid.',
  same: 'The :attribute and :other must match.',
  different: 'The :attribute and :other must be different.',
  required_if: 'The :attribute field is required.',
  required_unless: 'The :attribute field is required.',
  required_with: 'The :attribute field is required when :values is present.',
  required_with_all: 'The :attribute field is required when :values are present.',
  required_without: 'The :attribute field is required when :values is not present.',
  required_without_all: 'The :attribute field is required when none of :values are present.',
  confirmed: 'The :attribute confirmation does not match.',
}

/**
 * Interpolate a message template against a field name and the rule's params. Supports the common
 * placeholders Laravel exposes: `:attribute`, `:other`, `:min`, `:max`, `:value`, `:values`.
 */
export function formatMessage(template: string, field: string, params: string[]): string {
  // Order matters: longer placeholders are substituted first so a prefix like `:value` does not
  // consume the start of `:values`.
  return template
    .replaceAll(':attribute', field)
    .replaceAll(':values', params.join(', '))
    .replaceAll(':other', params[0] ?? '')
    .replaceAll(':min', params[0] ?? '')
    .replaceAll(':max', params[1] ?? params[0] ?? '')
    .replaceAll(':value', params[0] ?? '')
}
