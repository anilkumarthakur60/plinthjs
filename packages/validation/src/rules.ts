/**
 * The built-in rule set.
 *
 * Each rule is a pure predicate `(value, params, data, context?) => boolean`: it answers "does
 * this value satisfy the rule?" given any colon-parameters (`min:3` → `['3']`), the full data set
 * (needed by cross-field rules like `same`/`gt`/`required_if`), and - for rules that care about
 * key presence or wildcard siblings (`present`, `filled`, `distinct`) - a {@link RuleContext}
 * carrying the concrete field path and the original (possibly wildcarded) rule pattern. The
 * {@link Validator} drives these and turns a `false` result into a message via
 * {@link defaultMessages}.
 *
 * `nullable`, `sometimes`, `required`, `bail`, the `exclude*` family, and the database/auth rules
 * (`exists`, `unique`, `current_password`) are *structural* rules: their behaviour needs validator
 * state (scheduling, the presence verifier, the hasher seam), so they are handled in the
 * validator. They still appear here (as trivial predicates) so the registry is complete and
 * {@link ruleExists} reports them.
 */

import { isIP, isIPv4, isIPv6 } from 'node:net'

import { dataGet } from '@plinthjs/support'

import { parseDate, parseDateFormat } from './dates'
import {
  detectImageType,
  EXTENSIONS_BY_IMAGE_TYPE,
  IMAGE_EXTENSIONS,
  imageDimensions,
  isUploadedFile,
  MIME_BY_IMAGE_TYPE,
} from './files'
import { expandWildcards } from './wildcards'

/** Where a predicate runs: the concrete field path and the original (wildcard) rule pattern. */
export interface RuleContext {
  /** The concrete dot-path being validated (`items.2.name`). */
  field: string
  /** The rule pattern the field came from (`items.*.name`); equals `field` when not wildcarded. */
  pattern: string
}

/**
 * A single rule predicate. Receives the field's `value`, the rule's colon-`params`, the whole
 * `data` object (so cross-field rules can read sibling values), and the optional
 * {@link RuleContext}.
 */
export type RulePredicate = (
  value: unknown,
  params: string[],
  data: unknown,
  context?: RuleContext,
) => boolean

/** True when a value is considered "empty" for validation purposes. */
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
 * The "size" of a value, used by `min`/`max`/`between`/`size`/`gt`…: numeric value for numbers,
 * length for strings, element count for arrays, and kilobytes for uploaded files. Mirrors
 * the conventional `getSize()`.
 */
export function sizeOf(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) return value.length
  if (isUploadedFile(value)) return value.getSize() / 1024
  return 0
}

/** Coerce a scalar to the string form used by `in`/`required_if`-style membership checks. */
export function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return ''
}

/** Whether the dot-path `key` exists in `data` (regardless of its value). */
export function hasKey(data: unknown, key: string): boolean {
  const sentinel = Symbol('missing')
  return dataGet(data, key, () => sentinel) !== sentinel
}

// Pragmatic, dependency-free patterns. Not RFC-complete, but match the conventional "good enough" intent.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-([0-9a-f])[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ULID_RE = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/i
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const MAC_COLON_RE = /^(?:[0-9a-f]{2}([:-]))(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}$/i
const MAC_CISCO_RE = /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i

/** The truthy forms `accepted`/`accepted_if`/`required_if_accepted` recognise. */
const ACCEPTED_VALUES = new Set(['yes', 'on', '1', 'true'])
/** The falsy forms `declined`/`declined_if`/`required_if_declined` recognise. */
const DECLINED_VALUES = new Set(['no', 'off', '0', 'false'])

/** Whether a value is "accepted" in the sense (`yes`, `on`, `1`, `true`, or boolean true). */
function isAccepted(value: unknown): boolean {
  return ACCEPTED_VALUES.has(stringifyValue(value).toLowerCase())
}

/** Whether a value is "declined" in the sense (`no`, `off`, `0`, `false`, or boolean false). */
function isDeclined(value: unknown): boolean {
  return DECLINED_VALUES.has(stringifyValue(value).toLowerCase())
}

/** The digit string of a value for the `digits*` rules, or `null` when it is not all-digits. */
function digitString(value: unknown): string | null {
  const text = typeof value === 'number' ? String(value) : value
  if (typeof text !== 'string' || !/^\d+$/.test(text)) return null
  return text
}

/**
 * Resolve the two comparable magnitudes for `gt`/`gte`/`lt`/`lte`: the parameter names another
 * field when one exists at that path, otherwise a numeric literal. Returns `null` when the two sides are not of comparable types.
 */
function comparisonOperands(
  value: unknown,
  param: string | undefined,
  data: unknown,
): [number, number] | null {
  if (param === undefined || param === '') return null
  let other: unknown
  if (hasKey(data, param)) {
    other = dataGet(data, param)
  } else if (isNumericValue(param)) {
    other = Number(param)
  } else {
    return null
  }
  if (isNumericValue(value) && isNumericValue(other)) return [Number(value), Number(other)]
  if (typeof value === 'string' && typeof other === 'string') return [value.length, other.length]
  if (Array.isArray(value) && Array.isArray(other)) return [value.length, other.length]
  if (isUploadedFile(value) && isUploadedFile(other)) {
    return [value.getSize() / 1024, other.getSize() / 1024]
  }
  return null
}

/**
 * Resolve the comparison date for `before`/`after`/`date_equals`: the parameter is another field
 * when one exists at that path, otherwise a literal date string. Returns epoch ms
 * or `null`.
 */
function comparisonDate(param: string | undefined, data: unknown): number | null {
  if (param === undefined || param === '') return null
  if (hasKey(data, param)) return parseDate(dataGet(data, param))
  return parseDate(param)
}

/** Compare the value's date against the rule parameter with `compare`, failing on unparseable input. */
function dateComparison(
  value: unknown,
  params: string[],
  data: unknown,
  compare: (own: number, other: number) => boolean,
): boolean {
  const own = parseDate(value)
  const other = comparisonDate(params[0], data)
  return own !== null && other !== null && compare(own, other)
}

/** The IANA timezone names the `timezone` rule accepts, resolved once via `Intl`. */
let timezoneNames: Set<string> | undefined
function timezones(): Set<string> {
  timezoneNames ??= new Set([...Intl.supportedValuesOf('timeZone'), 'UTC'])
  return timezoneNames
}

/** Collect every value matching a (possibly wildcarded) dot-path - used by `in_array`/`distinct`. */
function valuesAtPattern(data: unknown, pattern: string): unknown[] {
  if (!pattern.includes('*')) {
    const direct = dataGet(data, pattern)
    return Array.isArray(direct) ? direct : [direct]
  }
  return expandWildcards(data, pattern).map(({ path }) => dataGet(data, path))
}

/** Parse `dimensions` named parameters (`min_width=100`) into a record. */
function namedParameters(params: string[]): Record<string, string> {
  const named: Record<string, string> = {}
  for (const param of params) {
    const eq = param.indexOf('=')
    if (eq > 0) named[param.slice(0, eq)] = param.slice(eq + 1)
  }
  return named
}

/** Whether `actual` violates a numeric `dimensions` constraint when it is configured. */
function dimensionFails(
  named: Record<string, string>,
  key: string,
  actual: number,
  check: (actual: number, expected: number) => boolean,
): boolean {
  const raw = named[key]
  return raw !== undefined && !check(actual, Number(raw))
}

/**
 * The rule registry: name → predicate. Cross-field, format, date, and file rules live here;
 * `required`, `nullable`, `sometimes`, `bail`, `confirmed`, the `exclude*` family, and
 * `exists`/`unique`/`current_password` are recognised by the validator but kept here (as trivial
 * predicates) so {@link ruleExists} reports them.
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

  /** The `list` rule - an array with sequential integer keys. */
  list: (value) => Array.isArray(value) && Object.keys(value).length === value.length,

  email: (value) => typeof value === 'string' && EMAIL_RE.test(value),

  url: (value) => typeof value === 'string' && URL_RE.test(value),

  /**
   * The `active_url` rule. Conventional implementations resolve DNS (`dns_get_record`); staying dependency- and
   * network-free, this instead validates URL shape - `http(s)` scheme plus a non-empty host.
   */
  active_url: (value) => {
    if (typeof value !== 'string') return false
    try {
      const parsed = new URL(value)
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== ''
    } catch {
      return false
    }
  },

  min: (value, params) => sizeOf(value) >= Number(params[0]),

  max: (value, params) => sizeOf(value) <= Number(params[0]),

  between: (value, params) => {
    const size = sizeOf(value)
    return size >= Number(params[0]) && size <= Number(params[1])
  },

  /** The `size` rule - the value's {@link sizeOf} must equal the parameter exactly. */
  size: (value, params) => sizeOf(value) === Number(params[0]),

  // Field-or-value comparisons.
  gt: (value, params, data) => {
    const operands = comparisonOperands(value, params[0], data)
    return operands !== null && operands[0] > operands[1]
  },

  gte: (value, params, data) => {
    const operands = comparisonOperands(value, params[0], data)
    return operands !== null && operands[0] >= operands[1]
  },

  lt: (value, params, data) => {
    const operands = comparisonOperands(value, params[0], data)
    return operands !== null && operands[0] < operands[1]
  },

  lte: (value, params, data) => {
    const operands = comparisonOperands(value, params[0], data)
    return operands !== null && operands[0] <= operands[1]
  },

  /** The `multiple_of` rule - numeric and evenly divisible by the parameter. */
  multiple_of: (value, params) => {
    if (!isNumericValue(value) || !isNumericValue(params[0] ?? '')) return false
    const divisor = Number(params[0])
    if (divisor === 0) return false
    const quotient = Number(value) / divisor
    return Math.abs(quotient - Math.round(quotient)) < 1e-9
  },

  /** The `decimal:min[,max]` rule - numeric with the given number of decimal places. */
  decimal: (value, params) => {
    if (!isNumericValue(value)) return false
    const match = /^[+-]?\d*\.?(\d*)$/.exec(String(value))
    if (!match) return false
    const places = match[1]!.length
    const min = Number(params[0])
    const max = params[1] === undefined ? min : Number(params[1])
    return places >= min && places <= max
  },

  /** The `digits:n` rule - all digits, exactly `n` long (numbers are checked by their string form). */
  digits: (value, params) => digitString(value)?.length === Number(params[0]),

  digits_between: (value, params) => {
    const digits = digitString(value)
    return (
      digits !== null && digits.length >= Number(params[0]) && digits.length <= Number(params[1])
    )
  },

  min_digits: (value, params) => {
    const digits = digitString(value)
    return digits !== null && digits.length >= Number(params[0])
  },

  max_digits: (value, params) => {
    const digits = digitString(value)
    return digits !== null && digits.length <= Number(params[0])
  },

  /**
   * The `distinct` rule - within a wildcard pattern (`items.*.id`), the value must not repeat in
   * any sibling branch. Supports the `strict` (===) and `ignore_case` modifiers.
   */
  distinct: (value, params, data, context) => {
    if (!context?.pattern.includes('*')) return true
    const siblings = expandWildcards(data, context.pattern)
      .filter(({ path }) => path !== context.field)
      .map(({ path }) => dataGet(data, path))
    if (params.includes('ignore_case')) {
      return !siblings.some(
        (sibling) => stringifyValue(sibling).toLowerCase() === stringifyValue(value).toLowerCase(),
      )
    }
    if (params.includes('strict')) {
      return !siblings.includes(value)
    }
    return !siblings.some((sibling) => stringifyValue(sibling) === stringifyValue(value))
  },

  in: (value, params) => params.includes(stringifyValue(value)),

  notIn: (value, params) => !params.includes(stringifyValue(value)),

  /** framework-style alias of `notIn` (`not_in:foo,bar`). */
  not_in: (value, params) => !params.includes(stringifyValue(value)),

  /** The `in_array:other.*` rule - the value must appear among the other field's values. */
  in_array: (value, params, data) => {
    const pattern = params[0] ?? ''
    return valuesAtPattern(data, pattern).some(
      (candidate) => stringifyValue(candidate) === stringifyValue(value),
    )
  },

  regex: (value, params) => {
    if (typeof value !== 'string') return false
    const pattern = params.join(',') // a regex may legitimately contain commas
    return buildRegex(pattern).test(value)
  },

  /** The `not_regex` rule - the inverse of `regex`. */
  not_regex: (value, params) => {
    if (typeof value !== 'string') return false
    return !buildRegex(params.join(',')).test(value)
  },

  same: (value, params, data) => {
    const other = dataGet(data, params[0] ?? '')
    return value === other
  },

  different: (value, params, data) => {
    const other = dataGet(data, params[0] ?? '')
    return value !== other
  },

  // ─── Date / time ────────────────────────────────────────────────────────────────────────────

  /** The `date` rule - parseable as a date (see {@link parseDate} for the accepted forms). */
  date: (value) => parseDate(value) !== null,

  /** The `date_format` rule - matches one of the given `Y-m-d H:i:s`-style formats exactly. */
  date_format: (value, params) =>
    typeof value === 'string' && params.some((format) => parseDateFormat(value, format) !== null),

  /** The `date_equals` rule - same instant as the other field or literal date. */
  date_equals: (value, params, data) =>
    dateComparison(value, params, data, (own, other) => own === other),

  before: (value, params, data) => dateComparison(value, params, data, (own, other) => own < other),

  after: (value, params, data) => dateComparison(value, params, data, (own, other) => own > other),

  before_or_equal: (value, params, data) =>
    dateComparison(value, params, data, (own, other) => own <= other),

  after_or_equal: (value, params, data) =>
    dateComparison(value, params, data, (own, other) => own >= other),

  /** The `timezone` rule - an IANA zone name per `Intl.supportedValuesOf('timeZone')`. */
  timezone: (value) => typeof value === 'string' && timezones().has(value),

  // ─── Acceptance / presence ──────────────────────────────────────────────────────────────────

  accepted: (value) => isAccepted(value),

  accepted_if: (value, params, data) => {
    const [other, ...expected] = params
    return expected.includes(stringifyValue(dataGet(data, other ?? ''))) ? isAccepted(value) : true
  },

  declined: (value) => isDeclined(value),

  declined_if: (value, params, data) => {
    const [other, ...expected] = params
    return expected.includes(stringifyValue(dataGet(data, other ?? ''))) ? isDeclined(value) : true
  },

  present: (value, params, data, context) => context !== undefined && hasKey(data, context.field),

  present_if: (value, params, data, context) => {
    const [other, ...expected] = params
    return expected.includes(stringifyValue(dataGet(data, other ?? '')))
      ? context !== undefined && hasKey(data, context.field)
      : true
  },

  present_unless: (value, params, data, context) => {
    const [other, ...expected] = params
    return expected.includes(stringifyValue(dataGet(data, other ?? '')))
      ? true
      : context !== undefined && hasKey(data, context.field)
  },

  present_with: (value, params, data, context) =>
    params.some((field) => isPresent(dataGet(data, field)))
      ? context !== undefined && hasKey(data, context.field)
      : true,

  present_with_all: (value, params, data, context) =>
    params.every((field) => isPresent(dataGet(data, field)))
      ? context !== undefined && hasKey(data, context.field)
      : true,

  missing: (value, params, data, context) => context === undefined || !hasKey(data, context.field),

  missing_if: (value, params, data, context) => {
    const [other, ...expected] = params
    return expected.includes(stringifyValue(dataGet(data, other ?? '')))
      ? context === undefined || !hasKey(data, context.field)
      : true
  },

  missing_unless: (value, params, data, context) => {
    const [other, ...expected] = params
    return expected.includes(stringifyValue(dataGet(data, other ?? '')))
      ? true
      : context === undefined || !hasKey(data, context.field)
  },

  missing_with: (value, params, data, context) =>
    params.some((field) => isPresent(dataGet(data, field)))
      ? context === undefined || !hasKey(data, context.field)
      : true,

  missing_with_all: (value, params, data, context) =>
    params.every((field) => isPresent(dataGet(data, field)))
      ? context === undefined || !hasKey(data, context.field)
      : true,

  /** The `filled` rule - when the key is present, the value must not be empty. */
  filled: (value, params, data, context) =>
    context !== undefined && hasKey(data, context.field) ? isPresent(value) : true,

  /** The `prohibited` rule - fails whenever it runs (it only runs on a non-empty value). */
  prohibited: () => false,

  prohibited_if: (value, params, data) => {
    const [other, ...expected] = params
    return !expected.includes(stringifyValue(dataGet(data, other ?? '')))
  },

  prohibited_unless: (value, params, data) => {
    const [other, ...expected] = params
    return expected.includes(stringifyValue(dataGet(data, other ?? '')))
  },

  /** The `prohibits` rule - when this field is filled, the listed fields must be missing/empty. */
  prohibits: (value, params, data) => params.every((field) => !isPresent(dataGet(data, field))),

  /** The `required_array_keys` rule - an object/array carrying every listed key. */
  required_array_keys: (value, params) => {
    if (typeof value !== 'object' || value === null) return false
    return params.every((key) => Object.hasOwn(value, key))
  },

  required_if_accepted: (value, params, data) =>
    isAccepted(dataGet(data, params[0] ?? '')) ? isPresent(value) : true,

  required_if_declined: (value, params, data) =>
    isDeclined(dataGet(data, params[0] ?? '')) ? isPresent(value) : true,

  // Conditional "required" rules: implicit (the validator runs them even on an empty value) and
  // cross-field. Each makes the value mandatory when its condition over sibling fields holds.
  required_if: (value, params, data) => {
    const [other, ...accepted] = params
    return accepted.includes(stringifyValue(dataGet(data, other ?? ''))) ? isPresent(value) : true
  },

  required_unless: (value, params, data) => {
    const [other, ...accepted] = params
    return accepted.includes(stringifyValue(dataGet(data, other ?? ''))) ? true : isPresent(value)
  },

  required_with: (value, params, data) =>
    params.some((field) => isPresent(dataGet(data, field))) ? isPresent(value) : true,

  required_with_all: (value, params, data) =>
    params.every((field) => isPresent(dataGet(data, field))) ? isPresent(value) : true,

  required_without: (value, params, data) =>
    params.some((field) => !isPresent(dataGet(data, field))) ? isPresent(value) : true,

  required_without_all: (value, params, data) =>
    params.every((field) => !isPresent(dataGet(data, field))) ? isPresent(value) : true,

  // ─── String / format ────────────────────────────────────────────────────────────────────────

  /** The `alpha` rule - Unicode letters by default, ASCII-only with the `ascii` parameter. */
  alpha: (value, params) => {
    if (typeof value !== 'string') return false
    return params.includes('ascii') ? /^[a-z]+$/i.test(value) : /^[\p{L}\p{M}]+$/u.test(value)
  },

  alpha_dash: (value, params) => {
    if (typeof value !== 'string' && typeof value !== 'number') return false
    const text = String(value)
    return params.includes('ascii') ? /^[\w-]+$/.test(text) : /^[\p{L}\p{M}\p{N}_-]+$/u.test(text)
  },

  alpha_num: (value, params) => {
    if (typeof value !== 'string' && typeof value !== 'number') return false
    const text = String(value)
    return params.includes('ascii') ? /^[a-z0-9]+$/i.test(text) : /^[\p{L}\p{M}\p{N}]+$/u.test(text)
  },

  /** The `ascii` rule - 7-bit characters only. */
  ascii: (value) =>
    typeof value === 'string' &&
    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- code-point iteration is exactly the 7-bit check
    [...value].every((char) => char.codePointAt(0)! <= 0x7f),

  starts_with: (value, params) =>
    typeof value === 'string' && params.some((prefix) => value.startsWith(prefix)),

  ends_with: (value, params) =>
    typeof value === 'string' && params.some((suffix) => value.endsWith(suffix)),

  doesnt_start_with: (value, params) =>
    typeof value === 'string' && !params.some((prefix) => value.startsWith(prefix)),

  doesnt_end_with: (value, params) =>
    typeof value === 'string' && !params.some((suffix) => value.endsWith(suffix)),

  /** The `contains` rule - an array containing every listed value. */
  contains: (value, params) =>
    Array.isArray(value) &&
    params.every((needle) => value.some((item) => stringifyValue(item) === needle)),

  /** The `doesnt_contain` rule - an array containing none of the listed values. */
  doesnt_contain: (value, params) =>
    Array.isArray(value) &&
    !params.some((needle) => value.some((item) => stringifyValue(item) === needle)),

  lowercase: (value) => typeof value === 'string' && value === value.toLowerCase(),

  uppercase: (value) => typeof value === 'string' && value === value.toUpperCase(),

  ip: (value) => typeof value === 'string' && isIP(value) !== 0,

  ipv4: (value) => typeof value === 'string' && isIPv4(value),

  ipv6: (value) => typeof value === 'string' && isIPv6(value),

  /** The `mac_address` rule - colon/hyphen pairs or Cisco dotted-quad style. */
  mac_address: (value) =>
    typeof value === 'string' && (MAC_COLON_RE.test(value) || MAC_CISCO_RE.test(value)),

  /** The `uuid` rule - RFC 4122 shaped, optionally pinned to a version (`uuid:4`). */
  uuid: (value, params) => {
    if (typeof value !== 'string') return false
    const match = UUID_RE.exec(value)
    if (!match) return false
    return params.length === 0 || match[1] === params[0]
  },

  ulid: (value) => typeof value === 'string' && ULID_RE.test(value),

  /** The `json` rule - a string that parses as JSON. */
  json: (value) => {
    if (typeof value !== 'string') return false
    try {
      JSON.parse(value)
      return true
    } catch {
      return false
    }
  },

  hex_color: (value) => typeof value === 'string' && HEX_COLOR_RE.test(value),

  // ─── Files ──────────────────────────────────────────────────────────────────────────────────

  /** The `file` rule - an uploaded file instance. */
  file: (value) => isUploadedFile(value),

  /**
   * The `image` rule - content sniffed as JPEG/PNG/GIF/WebP/BMP (SVG with `image:allow_svg`). The
   * client-declared MIME type is never trusted: content that does not sniff as an image fails.
   */
  image: (value, params) => {
    if (!isUploadedFile(value)) return false
    const detected = detectImageType(value.get())
    if (detected === null) return false
    return detected === 'svg' ? params.includes('allow_svg') : true
  },

  /**
   * The `mimes:jpg,png,…` rule - the file's extension list. Sniffed content wins (a JPEG renamed
   * `.png` fails `mimes:png`). Non-image content falls back to the client original extension, unless
   * that extension claims an image the bytes are not (a script renamed `evil.png` fails).
   */
  mimes: (value, params) => {
    if (!isUploadedFile(value)) return false
    const allowed = new Set(params.map((extension) => extension.toLowerCase()))
    const detected = detectImageType(value.get())
    if (detected !== null) {
      return EXTENSIONS_BY_IMAGE_TYPE[detected].some((extension) => allowed.has(extension))
    }
    const extension = value.getClientOriginalExtension()
    if (IMAGE_EXTENSIONS.has(extension)) return false
    return allowed.has(extension)
  },

  /**
   * The `mimetypes:image/png,…` rule - sniffed MIME when possible, client MIME otherwise (but a
   * declared `image/*` type the bytes do not back up fails).
   */
  mimetypes: (value, params) => {
    if (!isUploadedFile(value)) return false
    const allowed = new Set(params.map((mime) => mime.toLowerCase()))
    const detected = detectImageType(value.get())
    if (detected !== null) return allowed.has(MIME_BY_IMAGE_TYPE[detected])
    const declared = value.getMimeType().toLowerCase()
    if (declared.startsWith('image/')) return false
    return allowed.has(declared)
  },

  /** The `extensions:jpg,…` rule - the client original extension must be listed. */
  extensions: (value, params) => {
    if (!isUploadedFile(value)) return false
    const allowed = params.map((extension) => extension.toLowerCase())
    return allowed.includes(value.getClientOriginalExtension())
  },

  /**
   * The `dimensions` rule - `min_width`/`max_width`/`min_height`/`max_height`/`width`/`height`/
   * `ratio` constraints read from the image header.
   */
  dimensions: (value, params) => {
    if (!isUploadedFile(value)) return false
    const detected = detectImageType(value.get())
    if (detected === 'svg') return true
    const dims = imageDimensions(value.get())
    if (!dims) return false
    const named = namedParameters(params)
    const { width, height } = dims
    if (dimensionFails(named, 'width', width, (actual, expected) => actual === expected))
      return false
    if (dimensionFails(named, 'height', height, (actual, expected) => actual === expected))
      return false
    if (dimensionFails(named, 'min_width', width, (actual, expected) => actual >= expected))
      return false
    if (dimensionFails(named, 'max_width', width, (actual, expected) => actual <= expected))
      return false
    if (dimensionFails(named, 'min_height', height, (actual, expected) => actual >= expected))
      return false
    if (dimensionFails(named, 'max_height', height, (actual, expected) => actual <= expected))
      return false
    const ratio = named['ratio']
    if (ratio !== undefined) {
      const [numerator = '1', denominator = '1'] = ratio.split('/')
      const expected = Number(numerator) / Number(denominator)
      // the conventional tolerance: 1 / (max((w + h) / 2, h) + 1).
      const precision = 1 / (Math.max((width + height) / 2, height) + 1)
      if (Math.abs(expected - width / height) > precision) return false
    }
    return true
  },

  // ─── Structural rules (the validator gives these their real meaning) ───────────────────────
  nullable: () => true,
  sometimes: () => true,
  confirmed: () => true,
  bail: () => true,
  exclude: () => true,
  exclude_if: () => true,
  exclude_unless: () => true,
  exclude_with: () => true,
  exclude_without: () => true,
  exists: () => true,
  unique: () => true,
  current_password: () => true,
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

/**
 * Compile a regex described by a rule param. Accepts both a bare body (`^\d+$`) and a delimited
 * literal (`/^\d+$/i`), mirroring how the conventional forwards the `regex:` pattern to `preg_match`.
 */
function buildRegex(pattern: string): RegExp {
  const delimited = /^\/(.*)\/([a-z]*)$/s.exec(pattern)
  if (delimited) {
    return new RegExp(delimited[1]!, delimited[2])
  }
  return new RegExp(pattern)
}

/**
 * Default, human-readable failure messages - the `validation` lang-file equivalent. Each entry is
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
  list: 'The :attribute must be a list.',
  email: 'The :attribute must be a valid email address.',
  url: 'The :attribute must be a valid URL.',
  active_url: 'The :attribute is not a valid URL.',
  min: 'The :attribute must be at least :min.',
  max: 'The :attribute may not be greater than :max.',
  between: 'The :attribute must be between :min and :max.',
  size: 'The :attribute must be :size.',
  gt: 'The :attribute must be greater than :value.',
  gte: 'The :attribute must be greater than or equal to :value.',
  lt: 'The :attribute must be less than :value.',
  lte: 'The :attribute must be less than or equal to :value.',
  multiple_of: 'The :attribute must be a multiple of :value.',
  decimal: 'The :attribute must have :decimal decimal places.',
  digits: 'The :attribute must be :digits digits.',
  digits_between: 'The :attribute must be between :min and :max digits.',
  min_digits: 'The :attribute must have at least :min digits.',
  max_digits: 'The :attribute must not have more than :max digits.',
  distinct: 'The :attribute field has a duplicate value.',
  in: 'The selected :attribute is invalid.',
  notIn: 'The selected :attribute is invalid.',
  not_in: 'The selected :attribute is invalid.',
  in_array: 'The :attribute field does not exist in :other.',
  regex: 'The :attribute format is invalid.',
  not_regex: 'The :attribute format is invalid.',
  same: 'The :attribute and :other must match.',
  different: 'The :attribute and :other must be different.',
  date: 'The :attribute is not a valid date.',
  date_format: 'The :attribute does not match the format :format.',
  date_equals: 'The :attribute must be a date equal to :date.',
  before: 'The :attribute must be a date before :date.',
  after: 'The :attribute must be a date after :date.',
  before_or_equal: 'The :attribute must be a date before or equal to :date.',
  after_or_equal: 'The :attribute must be a date after or equal to :date.',
  timezone: 'The :attribute must be a valid timezone.',
  accepted: 'The :attribute must be accepted.',
  accepted_if: 'The :attribute must be accepted when :other is :value.',
  declined: 'The :attribute must be declined.',
  declined_if: 'The :attribute must be declined when :other is :value.',
  present: 'The :attribute field must be present.',
  present_if: 'The :attribute field must be present when :other is :value.',
  present_unless: 'The :attribute field must be present unless :other is :value.',
  present_with: 'The :attribute field must be present when :values is present.',
  present_with_all: 'The :attribute field must be present when :values are present.',
  missing: 'The :attribute field must be missing.',
  missing_if: 'The :attribute field must be missing when :other is :value.',
  missing_unless: 'The :attribute field must be missing unless :other is :value.',
  missing_with: 'The :attribute field must be missing when :values is present.',
  missing_with_all: 'The :attribute field must be missing when :values are present.',
  prohibited: 'The :attribute field is prohibited.',
  prohibited_if: 'The :attribute field is prohibited when :other is :value.',
  prohibited_unless: 'The :attribute field is prohibited unless :other is in :values.',
  prohibits: 'The :attribute field prohibits :other from being present.',
  filled: 'The :attribute field must have a value.',
  required_array_keys: 'The :attribute field must contain entries for: :values.',
  required_if: 'The :attribute field is required when :other is :value.',
  required_unless: 'The :attribute field is required unless :other is in :values.',
  required_if_accepted: 'The :attribute field is required when :other is accepted.',
  required_if_declined: 'The :attribute field is required when :other is declined.',
  required_with: 'The :attribute field is required when :values is present.',
  required_with_all: 'The :attribute field is required when :values are present.',
  required_without: 'The :attribute field is required when :values is not present.',
  required_without_all: 'The :attribute field is required when none of :values are present.',
  confirmed: 'The :attribute confirmation does not match.',
  alpha: 'The :attribute may only contain letters.',
  alpha_dash: 'The :attribute may only contain letters, numbers, dashes and underscores.',
  alpha_num: 'The :attribute may only contain letters and numbers.',
  ascii: 'The :attribute must only contain single-byte alphanumeric characters and symbols.',
  starts_with: 'The :attribute must start with one of the following: :values.',
  ends_with: 'The :attribute must end with one of the following: :values.',
  doesnt_start_with: 'The :attribute may not start with one of the following: :values.',
  doesnt_end_with: 'The :attribute may not end with one of the following: :values.',
  contains: 'The :attribute field must contain :values.',
  doesnt_contain: 'The :attribute field must not contain :values.',
  lowercase: 'The :attribute must be lowercase.',
  uppercase: 'The :attribute must be uppercase.',
  ip: 'The :attribute must be a valid IP address.',
  ipv4: 'The :attribute must be a valid IPv4 address.',
  ipv6: 'The :attribute must be a valid IPv6 address.',
  mac_address: 'The :attribute must be a valid MAC address.',
  uuid: 'The :attribute must be a valid UUID.',
  ulid: 'The :attribute must be a valid ULID.',
  json: 'The :attribute must be a valid JSON string.',
  hex_color: 'The :attribute must be a valid hexadecimal color.',
  file: 'The :attribute must be a file.',
  image: 'The :attribute must be an image.',
  mimes: 'The :attribute must be a file of type: :values.',
  mimetypes: 'The :attribute must be a file of type: :values.',
  extensions: 'The :attribute field must have one of the following extensions: :values.',
  dimensions: 'The :attribute has invalid image dimensions.',
  exists: 'The selected :attribute is invalid.',
  unique: 'The :attribute has already been taken.',
  current_password: 'The password is incorrect.',
  password: 'The :attribute is invalid.',
  enum: 'The selected :attribute is invalid.',
}

/**
 * The placeholders {@link formatMessage} replaces, in substitution order (longer names first so a
 * prefix like `:value` does not consume the start of `:values`).
 */
const PLACEHOLDER_ORDER = [
  ':attribute',
  ':values',
  ':value',
  ':decimal',
  ':digits',
  ':format',
  ':other',
  ':min',
  ':max',
  ':date',
  ':size',
] as const

/**
 * Per-rule placeholder overrides - the `replaceAcceptedIf()`-style replacers. Rules whose first
 * parameter is another field name map `:value`/`:values` to the *remaining* parameters.
 */
const placeholderOverrides: Record<string, (params: string[]) => Record<string, string>> = {
  accepted_if: otherAndValue,
  declined_if: otherAndValue,
  present_if: otherAndValue,
  present_unless: otherAndValue,
  missing_if: otherAndValue,
  missing_unless: otherAndValue,
  prohibited_if: otherAndValue,
  prohibited_unless: (params) => ({
    ':other': params[0] ?? '',
    ':values': params.slice(1).join(', '),
  }),
  prohibits: (params) => ({ ':other': params.join(', ') }),
  required_if: otherAndValue,
  required_unless: (params) => ({
    ':other': params[0] ?? '',
    ':values': params.slice(1).join(', '),
  }),
  decimal: (params) => ({ ':decimal': params.join('-') }),
  date_format: (params) => ({ ':format': params.join(', ') }),
}

/** `:other` is the first param, `:value` the rest - shared by the `*_if`/`*_unless` replacers. */
function otherAndValue(params: string[]): Record<string, string> {
  return { ':other': params[0] ?? '', ':value': params.slice(1).join(', ') }
}

/**
 * Interpolate a message template against a field name and the rule's params. Supports the common
 * placeholders the conventional exposes (`:attribute`, `:other`, `:min`, `:max`, `:value`, `:values`,
 * `:date`, `:digits`, `:decimal`, `:size`, `:format`), with per-rule overrides for the
 * `*_if`/`*_unless` families when `ruleName` is given. `attributes` maps field names to display
 * names used for `:attribute` (and `:other`).
 */
export function formatMessage(
  template: string,
  field: string,
  params: string[],
  ruleName?: string,
  attributes: Record<string, string> = {},
): string {
  const replacements: Record<string, string> = {
    ':attribute': attributes[field] ?? field,
    ':values': params.join(', '),
    ':value': params[0] ?? '',
    ':decimal': params.join('-'),
    ':digits': params[0] ?? '',
    ':format': params.join(', '),
    ':other': params[0] ?? '',
    ':min': params[0] ?? '',
    ':max': params[1] ?? params[0] ?? '',
    ':date': params[0] ?? '',
    ':size': params[0] ?? '',
  }
  const override = ruleName === undefined ? undefined : placeholderOverrides[ruleName]
  if (override) Object.assign(replacements, override(params))
  // A custom display name also applies to the other field a rule refers to.
  const other = replacements[':other']
  if (other !== undefined && attributes[other] !== undefined)
    replacements[':other'] = attributes[other]

  let message = template
  for (const placeholder of PLACEHOLDER_ORDER) {
    message = message.replaceAll(placeholder, replacements[placeholder] ?? '')
  }
  return message
}
