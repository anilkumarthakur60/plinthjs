/**
 * The {@link Validator} — the `Illuminate\Validation\Validator` equivalent. Construct one with
 * {@link Validator.make}, passing the data, a rule map, and optional message overrides; then ask
 * whether it {@link Validator.passes} / {@link Validator.fails}, pull the {@link ErrorBag} via
 * {@link Validator.errors}, or {@link Validator.validate} to extract only the validated fields
 * (throwing {@link ValidationError} on failure).
 */

import { dataGet } from '@mason/support'

import { ErrorBag } from './error-bag'
import {
  defaultMessages,
  formatMessage,
  isEmpty,
  isPresent,
  ruleExists,
  rules as ruleRegistry,
} from './rules'

/**
 * A closure rule — the `function ($attribute, $value, $fail)` form, simplified to return `true`
 * when the value passes or a string message when it fails. Receives the value and the full data.
 */
export type ClosureRule = (value: unknown, data: unknown) => string | true

/**
 * One rule in array form: a bare rule name (`'required'`), a `[name, ...params]` tuple
 * (`['min', 3]`), or a {@link ClosureRule}.
 */
export type RuleDefinition = string | [string, ...unknown[]] | ClosureRule

/** A field's rules: a pipe string (`'required|string|min:3'`) or an array of {@link RuleDefinition}. */
export type FieldRules = string | RuleDefinition[]

/** The rule map handed to {@link Validator.make}: field (dot-path) → its rules. */
export type RulesMap = Record<string, FieldRules>

/**
 * Custom message overrides. Keyed by either `'field.rule'` (most specific) or bare `'rule'`
 * (applies to every field). Mirrors Laravel's `$messages` array.
 */
export type MessagesMap = Record<string, string>

/** A normalised rule ready to run: its name, its params, and (for closures) the closure itself. */
interface NormalizedRule {
  name: string
  params: string[]
  closure?: ClosureRule
}

/**
 * `ValidationError` — the `Illuminate\Validation\ValidationException` equivalent. Carries the full
 * `field → messages` bag so callers (e.g. an HTTP layer) can render a 422 response.
 */
export class ValidationError extends Error {
  /** The grouped failure messages, mirroring `ValidationException::errors()`. */
  readonly errors: Record<string, string[]>
  /** The HTTP status this renders as — read structurally by `@mason/http`'s handler (the Laravel 422). */
  readonly status = 422

  constructor(errors: Record<string, string[]>, message = 'The given data was invalid.') {
    super(message)
    this.name = 'ValidationError'
    this.errors = errors
    // Restore the prototype chain when targeting ES2022 down-levels.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export class Validator {
  private readonly bag = new ErrorBag()
  private validatedFields: Record<string, unknown> = {}
  private hasRun = false

  private constructor(
    private readonly data: Record<string, unknown>,
    private readonly ruleMap: RulesMap,
    private readonly messages: MessagesMap,
  ) {}

  /**
   * Build a validator — the `Validator::make()` factory. `data` is the input object, `ruleMap`
   * maps fields (dot-notation) to rules, and `messages` optionally overrides the default text.
   */
  static make(
    data: Record<string, unknown>,
    ruleMap: RulesMap,
    messages: MessagesMap = {},
  ): Validator {
    return new Validator(data, ruleMap, messages)
  }

  /** Run every rule (once) and report whether all fields passed. Mirrors `Validator::passes()`. */
  passes(): boolean {
    this.run()
    return this.bag.isEmpty()
  }

  /** The inverse of {@link passes}. Mirrors `Validator::fails()`. */
  fails(): boolean {
    return !this.passes()
  }

  /** The accumulated {@link ErrorBag}. Triggers a run if validation has not happened yet. */
  errors(): ErrorBag {
    this.run()
    return this.bag
  }

  /**
   * Validate and return only the fields that had rules and passed — the `Validator::validate()`
   * equivalent. Throws {@link ValidationError} (carrying the full bag) when any field fails.
   */
  validate(): Record<string, unknown> {
    if (this.fails()) {
      throw new ValidationError(this.bag.all())
    }
    return this.validatedFields
  }

  /** Alias of {@link validate}, mirroring `Validator::validated()`. */
  validated(): Record<string, unknown> {
    return this.validate()
  }

  /** Run validation if it has not already run. Idempotent within a validator instance. */
  private run(): void {
    if (this.hasRun) return
    this.hasRun = true

    for (const field of Object.keys(this.ruleMap)) {
      const definition = this.ruleMap[field]!
      // A wildcard field (`items.*.name`) is expanded against the data into concrete element paths.
      if (field.includes('*')) {
        for (const concrete of expandWildcards(this.data, field)) {
          this.validateField(concrete, definition)
        }
      } else {
        this.validateField(field, definition)
      }
    }
  }

  /** Validate a single field against its (string or array) rule definition. */
  private validateField(field: string, definition: FieldRules): void {
    const normalized = this.normalize(definition)
    const names = new Set(normalized.map((r) => r.name))

    const present = this.fieldIsPresent(field)

    const value = dataGet(this.data, field)

    // `sometimes`: skip the field entirely when the key is absent.
    if (names.has('sometimes') && !present) return

    let fieldPassed = true

    for (const rule of normalized) {
      if (this.isMetaRule(rule.name)) {
        // Meta rules other than `required` produce no message on their own.
        if (rule.name === 'required' && !isPresent(value)) {
          this.fail(field, rule)
          fieldPassed = false
        }
        continue
      }

      // Non-implicit rules run only on a non-empty value (Laravel's "isValidatable"). An empty
      // value (`null`/`undefined`/`''`) skips them, but *implicit* rules (the conditional
      // `required_*` family) still run — they decide whether an empty value is in fact required.
      if (isEmpty(value) && !IMPLICIT_RULES.has(rule.name)) continue

      if (rule.closure) {
        const result = rule.closure(value, this.data)
        if (result !== true) {
          this.bag.add(field, result)
          fieldPassed = false
        }
        continue
      }

      // `confirmed` needs the field name to find its `<field>_confirmation` sibling, so it is
      // checked here rather than via the field-agnostic predicate registry.
      if (rule.name === 'confirmed') {
        const confirmation = dataGet(this.data, `${field}_confirmation`)
        if (value !== confirmation) {
          this.fail(field, rule)
          fieldPassed = false
        }
        continue
      }

      const predicate = ruleRegistry[rule.name]
      if (!predicate) {
        throw new Error(`Unknown validation rule [${rule.name}] for field [${field}].`)
      }
      if (!predicate(value, rule.params, this.data)) {
        this.fail(field, rule)
        fieldPassed = false
      }
    }

    // Only fields that had rules and passed are surfaced from validate()/validated().
    if (fieldPassed && (present || names.has('required'))) {
      this.putValidated(field, value)
    }
  }

  /** Set a validated value at a dot-path, building arrays for numeric segments (`items.0.name`). */
  private putValidated(path: string, value: unknown): void {
    const parts = path.split('.')
    let node: Record<string, unknown> | unknown[] = this.validatedFields
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i]!
      const childIsIndex = /^\d+$/.test(parts[i + 1]!)
      let child = readNode(node, key)
      if (childIsIndex ? !Array.isArray(child) : !isObjectNode(child)) {
        child = childIsIndex ? [] : {}
        writeNode(node, key, child)
      }
      node = child as Record<string, unknown> | unknown[]
    }
    writeNode(node, parts.at(-1)!, value)
  }

  /** Whether the field's key exists in the data (dot-path aware). */
  private fieldIsPresent(field: string): boolean {
    const sentinel = Symbol('missing')

    return dataGet(this.data, field, () => sentinel) !== sentinel
  }

  /** Meta rules whose meaning is structural rather than a normal predicate. */
  private isMetaRule(name: string): boolean {
    return name === 'nullable' || name === 'sometimes' || name === 'required'
  }

  /** Record a failure for `field`/`rule`, honouring message overrides. */
  private fail(field: string, rule: NormalizedRule): void {
    this.bag.add(field, this.messageFor(field, rule))
  }

  /** Resolve the message for a failure: `field.rule` override → `rule` override → default. */
  private messageFor(field: string, rule: NormalizedRule): string {
    const specific = this.messages[`${field}.${rule.name}`]
    const generic = this.messages[rule.name]
    const template = specific ?? generic ?? defaultMessages[rule.name] ?? `The ${field} is invalid.`
    return formatMessage(template, field, rule.params)
  }

  /** Normalise a field's rule definition into a uniform list of {@link NormalizedRule}. */
  private normalize(definition: FieldRules): NormalizedRule[] {
    if (typeof definition === 'string') {
      return definition
        .split('|')
        .map((segment) => segment.trim())
        .filter((segment) => segment.length > 0)
        .map((segment) => this.parseStringRule(segment))
    }

    return definition.map((entry) => this.parseArrayRule(entry))
  }

  /** Parse a pipe-segment like `min:3` or `between:1,5` or `confirmed`. */
  private parseStringRule(segment: string): NormalizedRule {
    const colon = segment.indexOf(':')
    if (colon === -1) {
      this.assertKnown(segment)
      return { name: segment, params: [] }
    }
    const name = segment.slice(0, colon)
    const params = segment
      .slice(colon + 1)
      .split(',')
      .map((p) => p.trim())
    this.assertKnown(name)
    return { name, params }
  }

  /** Parse an array-form rule: `'required'`, `['min', 3]`, or a closure. */
  private parseArrayRule(entry: RuleDefinition): NormalizedRule {
    if (typeof entry === 'function') {
      return { name: 'closure', params: [], closure: entry }
    }
    if (typeof entry === 'string') {
      return this.parseStringRule(entry)
    }
    const [name, ...params] = entry
    this.assertKnown(name)
    return { name, params: params.map(String) }
  }

  /** Guard against typos: an unknown rule name is a programmer error, surfaced immediately. */
  private assertKnown(name: string): void {
    if (name === 'confirmed') return
    if (!ruleExists(name)) {
      throw new Error(`Unknown validation rule [${name}].`)
    }
  }
}

/** The conditional `required_*` rules — implicit, so they run even when the value is empty. */
const IMPLICIT_RULES = new Set([
  'required_if',
  'required_unless',
  'required_with',
  'required_with_all',
  'required_without',
  'required_without_all',
])

/** Expand a wildcard rule path (`items.*.name`) into the concrete element paths present in `data`. */
function expandWildcards(data: unknown, pattern: string): string[] {
  let paths: string[] = ['']
  for (const segment of pattern.split('.')) {
    const next: string[] = []
    for (const path of paths) {
      if (segment === '*') {
        const collection = path === '' ? data : dataGet(data, path)
        if (Array.isArray(collection)) {
          for (const [index] of collection.entries()) {
            next.push(path === '' ? String(index) : `${path}.${String(index)}`)
          }
        }
      } else {
        next.push(path === '' ? segment : `${path}.${segment}`)
      }
    }
    paths = next
  }
  return paths
}

/** Read a child of an object/array node by string key (numeric index for arrays). */
function readNode(node: Record<string, unknown> | unknown[], key: string): unknown {
  return Array.isArray(node) ? node[Number(key)] : node[key]
}

/** Write a child of an object/array node by string key (numeric index for arrays). */
function writeNode(node: Record<string, unknown> | unknown[], key: string, value: unknown): void {
  if (Array.isArray(node)) node[Number(key)] = value
  else node[key] = value
}

/** Whether a value is a plain (non-array) object node. */
function isObjectNode(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
