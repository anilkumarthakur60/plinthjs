/**
 * Shared validation contracts — the rule-definition shapes plus the injectable seams
 * (`Illuminate\Validation\PresenceVerifierInterface`, the hasher behind `current_password`).
 * Kept in their own module so the {@link Validator}, the rule registry, and the fluent
 * `Rule`/`Password` builders can all reference them without import cycles.
 */

/**
 * A closure rule — the `function ($attribute, $value, $fail)` form, simplified to return `true`
 * when the value passes or a string message when it fails (optionally async). Receives the value
 * and the full data.
 */
export type ClosureRule = (value: unknown, data: unknown) => string | true | Promise<string | true>

/** What a {@link RuleObject} returns: `true` to pass, or one/more failure messages. */
export type RuleObjectResult = true | string | string[]

/**
 * A custom rule object — the `Illuminate\Contracts\Validation\ValidationRule` equivalent (the
 * `Password` and `Rule.enum()` builders implement it). `validate` returns `true` to pass or the
 * failure message(s), optionally async.
 */
export interface RuleObject {
  /** The name used to resolve `field.name` message overrides (e.g. `'password'`, `'enum'`). */
  readonly ruleName?: string
  /** Judge the value; `attribute` is the concrete field path being validated. */
  validate(
    attribute: string,
    value: unknown,
    data: Record<string, unknown>,
  ): RuleObjectResult | Promise<RuleObjectResult>
}

/**
 * A composable builder that expands into ordinary rules at validation time — how
 * `Rule.when()`/`Rule.requiredIf()`/`Rule.dimensions()` mix into a rules array alongside pipe
 * strings (Laravel's `Stringable`/`ConditionalRules` behaviour).
 */
export interface RuleConvertible {
  /** Expand into concrete rule definitions, given the data under validation. */
  toValidationRules(data: Record<string, unknown>): RuleDefinition[]
}

/**
 * The data behind a database rule — what `Rule.exists()`/`Rule.unique()` build and the validator
 * hands to the {@link PresenceVerifier}. Mirrors `Illuminate\Validation\Rules\Exists`/`Unique`.
 */
export interface DatabaseRuleDefinition {
  /** Discriminates the rule kind. */
  readonly databaseRule: 'exists' | 'unique'
  /** The table to query. */
  readonly table: string
  /** The column to match, or `null` to use the field name being validated. */
  readonly column: string | null
  /** Extra `where(column, value)` constraints, forwarded to the verifier as `extra`. */
  readonly wheres: readonly (readonly [string, unknown])[]
  /** (`unique` only) the id to ignore — `Rule.unique(...).ignore(id)`. */
  readonly ignoreId?: unknown
  /** (`unique` only) the id column to ignore by; defaults to `id`. */
  readonly ignoreColumn?: string | undefined
}

/**
 * One rule in array form: a bare rule name (`'required'`), a `[name, ...params]` tuple
 * (`['min', 3]`), a {@link ClosureRule}, a {@link RuleObject}, a {@link RuleConvertible} builder,
 * or a database rule built via `Rule.exists()`/`Rule.unique()`.
 */
export type RuleDefinition =
  | string
  | [string, ...unknown[]]
  | ClosureRule
  | RuleObject
  | RuleConvertible
  | DatabaseRuleDefinition

/** A field's rules: a pipe string (`'required|string|min:3'`) or an array of {@link RuleDefinition}. */
export type FieldRules = string | RuleDefinition[]

/** The rule map handed to `Validator.make`: field (dot-path) → its rules. */
export type RulesMap = Record<string, FieldRules>

/**
 * Custom message overrides. Keyed by either `'field.rule'` (most specific) or bare `'rule'`
 * (applies to every field). Mirrors Laravel's `$messages` array.
 */
export type MessagesMap = Record<string, string>

/**
 * The database seam behind `exists`/`unique` — the
 * `Illuminate\Validation\PresenceVerifierInterface` equivalent. Implementations count matching
 * rows; the validator never touches a database driver directly.
 */
export interface PresenceVerifier {
  /**
   * Count the rows in `table` whose `column` equals `value`, optionally excluding the row whose
   * `excludeColumn` (default `id`) equals `excludeId`, and applying the `extra` equality wheres.
   */
  getCount(
    table: string,
    column: string,
    value: unknown,
    excludeId?: unknown,
    excludeColumn?: string,
    extra?: Record<string, unknown>,
  ): Promise<number> | number
}

/**
 * The hashing seam behind `current_password` — the `Illuminate\Contracts\Hashing\Hasher::check`
 * slice the rule needs. Inject via `Validator.setHasher()` together with a user resolver.
 */
export interface HasherSeam {
  /** Whether the plain `value` matches the stored `hashedValue`. */
  check(value: string, hashedValue: string): boolean | Promise<boolean>
}
