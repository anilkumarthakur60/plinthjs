/**
 * The {@link Validator}. Construct one with
 * {@link Validator.make}, passing the data, a rule map, and optional message overrides; then ask
 * whether it {@link Validator.passes} / {@link Validator.fails}, pull the {@link ErrorBag} via
 * {@link Validator.errors}, or {@link Validator.validate} to extract only the validated fields
 * (throwing {@link ValidationError} on failure).
 *
 * The public API is async (rules may hit a database via the injected
 * {@link PresenceVerifier}, and closure/object rules may return promises): `await v.passes()`,
 * `await v.validate()`, `await v.errors()`.
 */

import { dataGet } from '@plinthjs/support'

import { ErrorBag } from './error-bag'
import {
  defaultMessages,
  formatMessage,
  isEmpty,
  isPresent,
  ruleExists,
  rules as ruleRegistry,
  stringifyValue,
} from './rules'
import { ValidatedInput } from './validated-input'
import { expandWildcards, substituteIndices } from './wildcards'

import type {
  ClosureRule,
  DatabaseRuleDefinition,
  FieldRules,
  HasherSeam,
  MessagesMap,
  PresenceVerifier,
  RuleConvertible,
  RuleDefinition,
  RuleObject,
  RulesMap,
} from './contracts'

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
  RulesMap,
} from './contracts'

/** A normalised rule ready to run: its name, its params, and any closure/object/database payload. */
interface NormalizedRule {
  name: string
  params: string[]
  closure?: ClosureRule
  object?: RuleObject
  database?: DatabaseRuleDefinition
}

/** A `sometimes(field, rules, condition)` registration awaiting its conditional merge. */
interface SometimesRegistration {
  field: string
  rules: FieldRules
  condition: (data: Record<string, unknown>) => boolean
}

/** The `validator.after(...)` hook shape - receives the validator once all rules have run. */
export type AfterCallback = (validator: Validator) => void | Promise<void>

/**
 * `ValidationError`. Carries the full
 * `field → messages` bag so callers (e.g. an HTTP layer) can render a 422 response.
 */
export class ValidationError extends Error {
  /** The grouped failure messages, mirroring `ValidationException::errors()`. */
  readonly errors: Record<string, string[]>
  /** The HTTP status this renders as - read structurally by `@plinthjs/http`'s handler. */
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
  private runPromise: Promise<void> | undefined
  private readonly sometimesRegistrations: SometimesRegistration[] = []
  private readonly afterCallbacks: AfterCallback[] = []
  private shouldStopOnFirstFailure = false
  private presenceVerifier: PresenceVerifier | undefined
  private hasher: HasherSeam | undefined
  private userResolver: (() => Record<string, unknown> | undefined) | undefined
  private attributeNames: Record<string, string> = {}

  private constructor(
    private readonly data: Record<string, unknown>,
    private readonly ruleMap: RulesMap,
    private readonly messages: MessagesMap,
    attributes: Record<string, string>,
  ) {
    this.attributeNames = { ...attributes }
  }

  /**
   * Build a validator - the `Validator::make()` factory. `data` is the input object, `ruleMap`
   * maps fields (dot-notation) to rules, and `messages` optionally overrides the default text.
   */
  static make(
    data: Record<string, unknown>,
    ruleMap: RulesMap,
    messages: MessagesMap = {},
    attributes: Record<string, string> = {},
  ): Validator {
    return new Validator(data, ruleMap, messages, attributes)
  }

  /**
   * Custom display names for fields, used wherever a message shows `:attribute` (default and custom
   * messages alike): `{ email: 'email address' }` turns "The email field is required." into
   * "The email address field is required.". Merges with names already set. The
   * `Validator::setAttributeNames()` equivalent.
   */
  setAttributeNames(names: Record<string, string>): this {
    this.attributeNames = { ...this.attributeNames, ...names }
    return this
  }

  /**
   * Inject the database seam used by `exists`/`unique` - the
   * `Validator::setPresenceVerifier()` equivalent.
   */
  setPresenceVerifier(verifier: PresenceVerifier): this {
    this.presenceVerifier = verifier
    return this
  }

  /** Inject the hashing seam used by `current_password` (pairs with {@link setUserResolver}). */
  setHasher(hasher: HasherSeam): this {
    this.hasher = hasher
    return this
  }

  /**
   * Inject the accessor for the currently authenticated user - `current_password` checks the
   * value against the user's `password` hash via the injected {@link HasherSeam}.
   */
  setUserResolver(resolver: () => Record<string, unknown> | undefined): this {
    this.userResolver = resolver
    return this
  }

  /**
   * Conditionally add rules for a field - the `Validator::sometimes()` equivalent. The condition
   * receives the full input and the rules are merged in only when it returns true. Supports
   * wildcard fields.
   */
  sometimes(
    field: string | string[],
    rules: FieldRules,
    condition: (data: Record<string, unknown>) => boolean,
  ): this {
    for (const one of Array.isArray(field) ? field : [field]) {
      this.sometimesRegistrations.push({ field: one, rules, condition })
    }
    return this
  }

  /**
   * Register an after-validation hook - the `Validator::after()` equivalent. Runs once all rules
   * have finished; add extra failures via `validator.getMessageBag().add(...)`.
   */
  after(callback: AfterCallback): this {
    this.afterCallbacks.push(callback)
    return this
  }

  /** Stop validating remaining fields after the first failing field - `stopOnFirstFailure()`. */
  stopOnFirstFailure(stop = true): this {
    this.shouldStopOnFirstFailure = stop
    return this
  }

  /** Run every rule (once) and report whether all fields passed. Mirrors `Validator::passes()`. */
  async passes(): Promise<boolean> {
    await this.run()
    return this.bag.isEmpty()
  }

  /** The inverse of {@link passes}. Mirrors `Validator::fails()`. */
  async fails(): Promise<boolean> {
    return !(await this.passes())
  }

  /** The accumulated {@link ErrorBag}. Triggers a run if validation has not happened yet. */
  async errors(): Promise<ErrorBag> {
    await this.run()
    return this.bag
  }

  /**
   * The raw {@link ErrorBag} without triggering a run - the `Validator::getMessageBag()`
   * equivalent, useful inside {@link after} hooks to add custom failures.
   */
  getMessageBag(): ErrorBag {
    return this.bag
  }

  /**
   * Validate and return only the fields that had rules and passed - the `Validator::validate()`
   * equivalent. Throws {@link ValidationError} (carrying the full bag) when any field fails.
   * Fields removed by the `exclude*` rules are absent from the result.
   */
  async validate(): Promise<Record<string, unknown>> {
    if (await this.fails()) {
      throw new ValidationError(this.bag.all())
    }
    return this.validatedFields
  }

  /** Alias of {@link validate}, mirroring `Validator::validated()`. */
  async validated(): Promise<Record<string, unknown>> {
    return this.validate()
  }

  /**
   * Validate and wrap the result in a {@link ValidatedInput} - the `Validator::safe()`
   * equivalent, exposing `only()`/`except()`/`all()`/`merge()`.
   */
  async safe(): Promise<ValidatedInput> {
    return new ValidatedInput(await this.validate())
  }

  /** Run validation once; concurrent and repeat callers share the same in-flight run. */
  private run(): Promise<void> {
    this.runPromise ??= this.doRun()
    return this.runPromise
  }

  /** The actual validation pass over every (possibly wildcarded) field. */
  private async doRun(): Promise<void> {
    const entries: [string, FieldRules][] = Object.entries(this.ruleMap)
    for (const registration of this.sometimesRegistrations) {
      if (registration.condition(this.data)) {
        entries.push([registration.field, registration.rules])
      }
    }

    outer: for (const [field, definition] of entries) {
      if (field.includes('*')) {
        // A wildcard field (`items.*.name`) expands against the data into concrete element paths.
        for (const { path, indices } of expandWildcards(this.data, field)) {
          await this.validateField(path, field, definition, indices)
          if (this.shouldStopOnFirstFailure && this.bag.isNotEmpty()) break outer
        }
      } else {
        await this.validateField(field, field, definition, [])
        if (this.shouldStopOnFirstFailure && this.bag.isNotEmpty()) break
      }
    }

    for (const callback of this.afterCallbacks) {
      await callback(this)
    }
  }

  /** Validate a single concrete field against its (string or array) rule definition. */
  private async validateField(
    field: string,
    pattern: string,
    definition: FieldRules,
    indices: number[],
  ): Promise<void> {
    const normalized = this.normalize(definition, indices)
    const names = new Set(normalized.map((r) => r.name))

    // The exclude* family removes the field from validation (and validated()) when it matches.
    for (const rule of normalized) {
      if (EXCLUDE_RULES.has(rule.name) && this.shouldExclude(rule)) {
        return
      }
    }

    const present = this.fieldIsPresent(field)
    const value = dataGet(this.data, field)

    // `sometimes`: skip the field entirely when the key is absent.
    if (names.has('sometimes') && !present) return

    const bail = names.has('bail')
    let fieldPassed = true

    for (const rule of normalized) {
      const passed = await this.runRule(field, pattern, value, rule)
      if (!passed) {
        fieldPassed = false
        // `bail` stops at this field's first failure.
        if (bail) break
      }
    }

    // Only fields that had rules and passed are surfaced from validate()/validated().
    if (fieldPassed && (present || names.has('required'))) {
      this.putValidated(field, value)
    }
  }

  /** Run one rule against a value, recording any failure. Returns whether the rule passed. */
  private async runRule(
    field: string,
    pattern: string,
    value: unknown,
    rule: NormalizedRule,
  ): Promise<boolean> {
    // Scheduling-only rules never fail here.
    if (rule.name === 'nullable' || rule.name === 'sometimes' || rule.name === 'bail') return true
    if (EXCLUDE_RULES.has(rule.name)) return true

    if (rule.name === 'required') {
      if (isPresent(value)) return true
      this.fail(field, rule)
      return false
    }

    // Non-implicit rules run only on a non-empty value. An empty
    // value (`null`/`undefined`/`''`) skips them, but *implicit* rules (the conditional
    // `required_*`/`present_*`/`missing_*`/`accepted` families) still run - they decide whether
    // an empty value is in fact acceptable.
    if (isEmpty(value) && !IMPLICIT_RULES.has(rule.name)) return true

    if (rule.closure) {
      const result = await rule.closure(value, this.data)
      if (result === true) return true
      this.bag.add(field, result)
      return false
    }

    if (rule.object) {
      return this.runObjectRule(field, value, rule)
    }

    if (rule.name === 'exists' || rule.name === 'unique') {
      return this.runDatabaseRule(field, value, rule)
    }

    if (rule.name === 'current_password') {
      return this.runCurrentPasswordRule(field, value, rule)
    }

    // `confirmed` needs the field name to find its `<field>_confirmation` sibling, so it is
    // checked here rather than via the field-agnostic predicate registry.
    if (rule.name === 'confirmed') {
      if (value === dataGet(this.data, `${field}_confirmation`)) return true
      this.fail(field, rule)
      return false
    }

    const predicate = ruleRegistry[rule.name]
    if (!predicate) {
      throw new Error(`Unknown validation rule [${rule.name}] for field [${field}].`)
    }
    if (predicate(value, rule.params, this.data, { field, pattern })) return true
    this.fail(field, rule)
    return false
  }

  /** Run a {@link RuleObject} (e.g. `Password`, `Rule.enum()`), honouring message overrides. */
  private async runObjectRule(
    field: string,
    value: unknown,
    rule: NormalizedRule,
  ): Promise<boolean> {
    const result = await rule.object!.validate(field, value, this.data)
    if (result === true) return true
    const override = this.messages[`${field}.${rule.name}`] ?? this.messages[rule.name]
    if (override === undefined) {
      for (const message of Array.isArray(result) ? result : [result]) {
        this.bag.add(field, message)
      }
    } else {
      this.bag.add(
        field,
        formatMessage(override, field, rule.params, rule.name, this.attributeNames),
      )
    }
    return false
  }

  /** Run `exists`/`unique` through the injected {@link PresenceVerifier}. */
  private async runDatabaseRule(
    field: string,
    value: unknown,
    rule: NormalizedRule,
  ): Promise<boolean> {
    const verifier = this.presenceVerifier
    if (!verifier) {
      throw new Error(
        `A presence verifier is required to use the [${rule.name}] rule. Call setPresenceVerifier() on the validator first.`,
      )
    }

    let table: string
    let column: string
    let excludeId: unknown
    let excludeColumn: string | undefined
    let extra: Record<string, unknown> | undefined

    if (rule.database) {
      table = rule.database.table
      column = rule.database.column ?? guessColumn(field)
      excludeId = rule.database.databaseRule === 'unique' ? rule.database.ignoreId : undefined
      excludeColumn =
        rule.database.databaseRule === 'unique' && rule.database.ignoreId !== undefined
          ? (rule.database.ignoreColumn ?? 'id')
          : undefined
      if (rule.database.wheres.length > 0) {
        extra = Object.fromEntries(rule.database.wheres)
      }
    } else {
      // String form: `exists:table,column` / `unique:table,column,exceptId,idColumn`.
      const [tableParam, columnParam, exceptParam, idColumnParam] = rule.params
      if (tableParam === undefined || tableParam === '') {
        throw new Error(`The [${rule.name}] rule requires at least a table name.`)
      }
      table = tableParam
      column =
        columnParam === undefined || columnParam === 'NULL' ? guessColumn(field) : columnParam
      excludeId =
        rule.name === 'unique' && exceptParam !== undefined && exceptParam !== 'NULL'
          ? exceptParam
          : undefined
      excludeColumn = excludeId === undefined ? undefined : (idColumnParam ?? 'id')
    }

    const count = await verifier.getCount(table, column, value, excludeId, excludeColumn, extra)
    const passed = rule.name === 'exists' ? count > 0 : count === 0
    if (!passed) this.fail(field, rule)
    return passed
  }

  /** Run `current_password` through the injected hasher seam and user resolver. */
  private async runCurrentPasswordRule(
    field: string,
    value: unknown,
    rule: NormalizedRule,
  ): Promise<boolean> {
    const user = this.userResolver?.()
    const hash = user?.['password']
    const matches =
      this.hasher !== undefined &&
      typeof hash === 'string' &&
      (await this.hasher.check(String(value), hash))
    if (matches) return true
    this.fail(field, rule)
    return false
  }

  /** Whether an `exclude*` rule's condition holds for the current data. */
  private shouldExclude(rule: NormalizedRule): boolean {
    switch (rule.name) {
      case 'exclude': {
        return true
      }
      case 'exclude_if': {
        const [other, ...expected] = rule.params
        return expected.includes(stringifyValue(dataGet(this.data, other ?? '')))
      }
      case 'exclude_unless': {
        const [other, ...expected] = rule.params
        return !expected.includes(stringifyValue(dataGet(this.data, other ?? '')))
      }
      case 'exclude_with': {
        return rule.params.some((other) => this.fieldIsPresent(other))
      }
      case 'exclude_without': {
        return rule.params.some((other) => !this.fieldIsPresent(other))
      }
      default: {
        return false
      }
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

  /** Record a failure for `field`/`rule`, honouring message overrides. */
  private fail(field: string, rule: NormalizedRule): void {
    this.bag.add(field, this.messageFor(field, rule))
  }

  /** Resolve the message for a failure: `field.rule` override → `rule` override → default. */
  private messageFor(field: string, rule: NormalizedRule): string {
    const specific = this.messages[`${field}.${rule.name}`]
    const generic = this.messages[rule.name]
    const template = specific ?? generic ?? defaultMessages[rule.name] ?? `The ${field} is invalid.`
    return formatMessage(template, field, rule.params, rule.name, this.attributeNames)
  }

  /** Normalise a field's rule definition into a uniform list of {@link NormalizedRule}. */
  private normalize(definition: FieldRules, indices: number[]): NormalizedRule[] {
    const entries: RuleDefinition[] =
      typeof definition === 'string'
        ? definition
            .split('|')
            .map((segment) => segment.trim())
            .filter((segment) => segment.length > 0)
        : definition

    const normalized: NormalizedRule[] = []
    for (const entry of entries) {
      this.normalizeEntry(entry, indices, normalized)
    }
    return normalized
  }

  /** Normalise one rule entry (recursing into {@link RuleConvertible} builders). */
  private normalizeEntry(entry: RuleDefinition, indices: number[], out: NormalizedRule[]): void {
    if (typeof entry === 'function') {
      out.push({ name: 'closure', params: [], closure: entry })
      return
    }
    if (typeof entry === 'string') {
      out.push(this.parseStringRule(entry, indices))
      return
    }
    if (Array.isArray(entry)) {
      const [name, ...params] = entry
      this.assertKnown(name)
      out.push(this.substituted({ name, params: params.map(String) }, indices))
      return
    }
    if (isDatabaseRule(entry)) {
      out.push({ name: entry.databaseRule, params: [], database: entry })
      return
    }
    if (isRuleConvertible(entry)) {
      for (const expanded of entry.toValidationRules(this.data)) {
        this.normalizeEntry(expanded, indices, out)
      }
      return
    }
    if (isRuleObject(entry)) {
      out.push({ name: entry.ruleName ?? 'rule_object', params: [], object: entry })
      return
    }
    throw new TypeError('Unrecognised validation rule definition.')
  }

  /** Parse a pipe-segment like `min:3` or `between:1,5` or `confirmed`. */
  private parseStringRule(segment: string, indices: number[]): NormalizedRule {
    const colon = segment.indexOf(':')
    if (colon === -1) {
      this.assertKnown(segment)
      return { name: segment, params: [] }
    }
    const name = segment.slice(0, colon)
    const rawParams = segment.slice(colon + 1)
    // `regex`/`not_regex` take a single parameter that may itself contain commas/pipes.
    const params =
      name === 'regex' || name === 'not_regex'
        ? [rawParams]
        : rawParams.split(',').map((p) => p.trim())
    this.assertKnown(name)
    return this.substituted({ name, params }, indices)
  }

  /**
   * Re-anchor a dependent rule's field parameters into the wildcard branch being validated
   *: `same:items.*.a` validated at `items.2.b`
   * compares against `items.2.a`.
   */
  private substituted(rule: { name: string; params: string[] }, indices: number[]): NormalizedRule {
    if (indices.length === 0 || !DEPENDENT_RULES.has(rule.name)) return rule
    return { ...rule, params: rule.params.map((param) => substituteIndices(param, indices)) }
  }

  /** Guard against typos: an unknown rule name is a programmer error, surfaced immediately. */
  private assertKnown(name: string): void {
    if (!ruleExists(name)) {
      throw new Error(`Unknown validation rule [${name}].`)
    }
  }
}

/**
 * The implicit rules - they run even when the value is empty, because they decide whether an
 * empty/missing value is acceptable. Follows the usual `$implicitRules`.
 */
const IMPLICIT_RULES = new Set([
  'accepted',
  'accepted_if',
  'declined',
  'declined_if',
  'filled',
  'missing',
  'missing_if',
  'missing_unless',
  'missing_with',
  'missing_with_all',
  'present',
  'present_if',
  'present_unless',
  'present_with',
  'present_with_all',
  'required',
  'required_if',
  'required_if_accepted',
  'required_if_declined',
  'required_unless',
  'required_with',
  'required_with_all',
  'required_without',
  'required_without_all',
  'required_array_keys',
])

/**
 * The dependent rules - their parameters reference *other fields*, so wildcard indices are
 * substituted into them. Follows the usual `$dependentRules`.
 */
const DEPENDENT_RULES = new Set([
  'after',
  'after_or_equal',
  'before',
  'before_or_equal',
  'date_equals',
  'different',
  'exclude_if',
  'exclude_unless',
  'exclude_with',
  'exclude_without',
  'gt',
  'gte',
  'lt',
  'lte',
  'accepted_if',
  'declined_if',
  'required_if',
  'required_if_accepted',
  'required_if_declined',
  'required_unless',
  'required_with',
  'required_with_all',
  'required_without',
  'required_without_all',
  'present_if',
  'present_unless',
  'present_with',
  'present_with_all',
  'prohibited_if',
  'prohibited_unless',
  'prohibits',
  'missing_if',
  'missing_unless',
  'missing_with',
  'missing_with_all',
  'same',
  'in_array',
])

/** The rules that remove the field from validation and `validated()` output when they match. */
const EXCLUDE_RULES = new Set([
  'exclude',
  'exclude_if',
  'exclude_unless',
  'exclude_with',
  'exclude_without',
])

/** The column an `exists`/`unique` rule queries when none was given: the field's last segment. */
function guessColumn(field: string): string {
  return field.includes('.') ? field.split('.').at(-1)! : field
}

/** Whether a rule definition is a database rule built via `Rule.exists()`/`Rule.unique()`. */
function isDatabaseRule(entry: object): entry is DatabaseRuleDefinition {
  const candidate = entry as Partial<DatabaseRuleDefinition>
  return candidate.databaseRule === 'exists' || candidate.databaseRule === 'unique'
}

/** Whether a rule definition is a composable builder (`Rule.when()`, `Rule.dimensions()`, …). */
function isRuleConvertible(entry: object): entry is RuleConvertible {
  return typeof (entry as Partial<RuleConvertible>).toValidationRules === 'function'
}

/** Whether a rule definition is a custom rule object (`Password`, `Rule.enum()`, …). */
function isRuleObject(entry: object): entry is RuleObject {
  return typeof (entry as Partial<RuleObject>).validate === 'function'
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
