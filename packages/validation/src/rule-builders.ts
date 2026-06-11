/**
 * Fluent rule builders — the `Illuminate\Validation\Rule` facade plus the dedicated
 * `Rules\Exists`/`Rules\Unique`/`Rules\Enum`/`Rules\Password`/`Rules\Dimensions`/`Rules\File`
 * objects. Builders compose with plain string rules inside the same rules array:
 *
 * ```ts
 * Validator.make(data, {
 *   email: ['required', 'email', Rule.unique('users', 'email').ignore(user.id)],
 *   role: [Rule.in(['admin', 'user'])],
 *   password: ['required', Password.min(10).mixedCase().numbers()],
 * })
 * ```
 */

import type {
  DatabaseRuleDefinition,
  FieldRules,
  RuleConvertible,
  RuleDefinition,
  RuleObject,
} from './contracts'

/** A condition usable by `Rule.when()`-style builders: a boolean or a callback over the data. */
export type RuleCondition = boolean | ((data: Record<string, unknown>) => boolean)

/** Evaluate a {@link RuleCondition} against the data under validation. */
function evaluateCondition(condition: RuleCondition, data: Record<string, unknown>): boolean {
  return typeof condition === 'function' ? condition(data) : condition
}

/** Split a `FieldRules` value into individual rule definitions (pipe strings are split). */
function toDefinitions(rules: FieldRules): RuleDefinition[] {
  if (typeof rules === 'string') {
    return rules
      .split('|')
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0)
  }
  return rules
}

/**
 * Conditionally-applied rules — the `Illuminate\Validation\ConditionalRules` equivalent behind
 * `Rule.when()` / `Rule.unless()` / `Rule.requiredIf()`. Expands to its rules (or the defaults)
 * at validation time, when the data is known.
 */
export class ConditionalRules implements RuleConvertible {
  constructor(
    private readonly condition: RuleCondition,
    private readonly rules: FieldRules,
    private readonly defaultRules: FieldRules = [],
  ) {}

  /** Expand into the active branch's rule definitions. */
  toValidationRules(data: Record<string, unknown>): RuleDefinition[] {
    return toDefinitions(evaluateCondition(this.condition, data) ? this.rules : this.defaultRules)
  }
}

/**
 * The shared base of `Rule.exists()` / `Rule.unique()` — the `Illuminate\Validation\Rules`
 * database rules. Carries the table/column plus fluent `where()` constraints; the validator hands
 * it to the injected `PresenceVerifier`.
 */
abstract class DatabaseRule {
  /** Extra equality constraints added via {@link DatabaseRule.where}. */
  readonly wheres: (readonly [string, unknown])[] = []

  constructor(
    /** The table to query. */
    readonly table: string,
    /** The column to match, or `null` to use the field name being validated. */
    readonly column: string | null = null,
  ) {}

  /** Add a `where(column, value)` equality constraint — `Rule::unique(...)->where(...)`. */
  where(column: string, value: unknown): this {
    this.wheres.push([column, value])
    return this
  }
}

/** The `Rule.exists()` builder — `Illuminate\Validation\Rules\Exists`. */
export class ExistsRule extends DatabaseRule implements DatabaseRuleDefinition {
  /** Discriminates the rule for the validator. */
  readonly databaseRule = 'exists' as const
}

/** The `Rule.unique()` builder — `Illuminate\Validation\Rules\Unique`. */
export class UniqueRule extends DatabaseRule implements DatabaseRuleDefinition {
  /** Discriminates the rule for the validator. */
  readonly databaseRule = 'unique' as const
  /** The id to exclude from the uniqueness check (`ignore()`). */
  ignoreId: unknown
  /** The column the ignored id lives in; defaults to `id`. */
  ignoreColumn: string | undefined

  /** Ignore the row whose `column` (default `id`) equals `id` — `Rule::unique(...)->ignore()`. */
  ignore(id: unknown, column = 'id'): this {
    this.ignoreId = id
    this.ignoreColumn = column
    return this
  }
}

/**
 * The `Rule.enum()` rule object — the `Illuminate\Validation\Rules\Enum` equivalent. Accepts an
 * array of allowed values or a TypeScript enum object (numeric reverse-mappings are filtered out)
 * and validates that the value is one of them. Numeric-string input is coerced like a backed enum.
 */
export class EnumRule implements RuleObject {
  /** The message-override key (`field.enum`). */
  readonly ruleName = 'enum'
  private readonly allowed: readonly unknown[]

  constructor(source: readonly unknown[] | Record<string, string | number>) {
    this.allowed = Array.isArray(source)
      ? [...(source as readonly unknown[])]
      : enumValues(source as Record<string, string | number>)
  }

  /** Pass when the value (or its numeric coercion) is one of the allowed enum values. */
  validate(attribute: string, value: unknown): true | string {
    if (this.allowed.includes(value)) return true
    if (typeof value === 'string' && value.trim() !== '' && this.allowed.includes(Number(value))) {
      return true
    }
    return `The selected ${attribute} is invalid.`
  }
}

/** The forward-mapping values of a TS enum object (reverse numeric mappings dropped). */
function enumValues(source: Record<string, string | number>): readonly unknown[] {
  return Object.keys(source)
    .filter((key) => Number.isNaN(Number(key)))
    .map((key) => source[key])
    .filter((value): value is string | number => value !== undefined)
}

/**
 * The `Password` rule builder — the `Illuminate\Validation\Rules\Password` equivalent. Build with
 * `Password.min(8).max(64).letters().mixedCase().numbers().symbols()`; configure an app-wide
 * default via `Password.defaults(() => Password.min(10).numbers())` and reuse it with
 * `Password.default()`.
 */
export class Password implements RuleObject {
  /** The message-override key (`field.password`). */
  readonly ruleName = 'password'

  private static defaultFactory: (() => Password) | undefined

  private minLength = 8
  private maxLength: number | undefined
  private requireLetters = false
  private requireMixedCase = false
  private requireNumbers = false
  private requireSymbols = false

  /** Start a builder with a minimum length — `Password::min(8)`. */
  static min(length: number): Password {
    return new Password().min(length)
  }

  /** The configured app-wide default (or `min(8)` when none was set) — `Password::default()`. */
  static default(): Password {
    return Password.defaultFactory === undefined ? Password.min(8) : Password.defaultFactory()
  }

  /**
   * Set (or clear) the app-wide default factory — `Password::defaults(fn () => ...)`. Called
   * without arguments it returns the current default, like Laravel.
   */
  static defaults(factory?: () => Password): Password | undefined {
    if (factory === undefined) return Password.default()
    Password.defaultFactory = factory
    return undefined
  }

  /** Require at least `length` characters. */
  min(length: number): this {
    this.minLength = length
    return this
  }

  /** Allow at most `length` characters. */
  max(length: number): this {
    this.maxLength = length
    return this
  }

  /** Require at least one letter. */
  letters(): this {
    this.requireLetters = true
    return this
  }

  /** Require at least one uppercase and one lowercase letter. */
  mixedCase(): this {
    this.requireMixedCase = true
    return this
  }

  /** Require at least one number. */
  numbers(): this {
    this.requireNumbers = true
    return this
  }

  /** Require at least one symbol. */
  symbols(): this {
    this.requireSymbols = true
    return this
  }

  /** Judge the password, returning every constraint violation (Laravel's per-rule messages). */
  validate(attribute: string, value: unknown): true | string[] {
    if (typeof value !== 'string') {
      return [`The ${attribute} must be a string.`]
    }
    const failures: string[] = []
    if (value.length < this.minLength) {
      failures.push(`The ${attribute} must be at least ${this.minLength} characters.`)
    }
    if (this.maxLength !== undefined && value.length > this.maxLength) {
      failures.push(`The ${attribute} may not be greater than ${this.maxLength} characters.`)
    }
    if (this.requireLetters && !/\p{L}/u.test(value)) {
      failures.push(`The ${attribute} must contain at least one letter.`)
    }
    if (this.requireMixedCase && !(/\p{Ll}/u.test(value) && /\p{Lu}/u.test(value))) {
      failures.push(
        `The ${attribute} must contain at least one uppercase and one lowercase letter.`,
      )
    }
    if (this.requireNumbers && !/\p{N}/u.test(value)) {
      failures.push(`The ${attribute} must contain at least one number.`)
    }
    if (this.requireSymbols && !/[\p{P}\p{S}]/u.test(value)) {
      failures.push(`The ${attribute} must contain at least one symbol.`)
    }
    return failures.length > 0 ? failures : true
  }
}

/**
 * The `Rule.dimensions()` builder — `Illuminate\Validation\Rules\Dimensions`. Expands to a
 * `dimensions:min_width=…` string rule.
 */
export class DimensionsRule implements RuleConvertible {
  private readonly constraints: [string, string][] = []

  /** Require an exact pixel width. */
  width(pixels: number): this {
    return this.constrain('width', String(pixels))
  }

  /** Require an exact pixel height. */
  height(pixels: number): this {
    return this.constrain('height', String(pixels))
  }

  /** Require a minimum pixel width. */
  minWidth(pixels: number): this {
    return this.constrain('min_width', String(pixels))
  }

  /** Require a maximum pixel width. */
  maxWidth(pixels: number): this {
    return this.constrain('max_width', String(pixels))
  }

  /** Require a minimum pixel height. */
  minHeight(pixels: number): this {
    return this.constrain('min_height', String(pixels))
  }

  /** Require a maximum pixel height. */
  maxHeight(pixels: number): this {
    return this.constrain('max_height', String(pixels))
  }

  /** Require a width/height ratio — a number (`1.5`) or a fraction string (`'3/2'`). */
  ratio(ratio: number | string): this {
    return this.constrain('ratio', String(ratio))
  }

  private constrain(key: string, value: string): this {
    this.constraints.push([key, value])
    return this
  }

  /** Expand into the `dimensions:` string rule. */
  toValidationRules(): RuleDefinition[] {
    const params = this.constraints.map(([key, value]) => `${key}=${value}`).join(',')
    return [params === '' ? 'dimensions' : `dimensions:${params}`]
  }
}

/**
 * The `Rule.file()` / `Rule.imageFile()` builder — the `Illuminate\Validation\Rules\File` and
 * `Rules\ImageFile` equivalent. Expands to `file`/`image` plus any `mimes`/`min`/`max` rules.
 */
export class FileRule implements RuleConvertible {
  private allowedExtensions: string[] = []
  private minKilobytes: number | undefined
  private maxKilobytes: number | undefined

  constructor(private readonly base: 'file' | 'image' = 'file') {}

  /** Restrict to the given extensions — `File::types(['jpg', 'png'])`. */
  types(extensions: string[]): this {
    this.allowedExtensions = [...extensions]
    return this
  }

  /** Require at least `kilobytes` KB. */
  min(kilobytes: number): this {
    this.minKilobytes = kilobytes
    return this
  }

  /** Allow at most `kilobytes` KB. */
  max(kilobytes: number): this {
    this.maxKilobytes = kilobytes
    return this
  }

  /** Expand into the underlying string rules. */
  toValidationRules(): RuleDefinition[] {
    const expanded: RuleDefinition[] = [this.base]
    if (this.allowedExtensions.length > 0)
      expanded.push(`mimes:${this.allowedExtensions.join(',')}`)
    if (this.minKilobytes !== undefined) expanded.push(`min:${this.minKilobytes}`)
    if (this.maxKilobytes !== undefined) expanded.push(`max:${this.maxKilobytes}`)
    return expanded
  }
}

/**
 * The `Rule` facade — the `Illuminate\Validation\Rule` equivalent. Static constructors for the
 * fluent rule objects; every product composes with plain string rules in the same rules array.
 */
export const Rule = {
  /** `Rule::in([...])` — membership in the given values. */
  in(values: readonly unknown[]): string {
    return `in:${values.map(String).join(',')}`
  },

  /** `Rule::notIn([...])` — absence from the given values. */
  notIn(values: readonly unknown[]): string {
    return `not_in:${values.map(String).join(',')}`
  },

  /** `Rule::requiredIf(...)` — `required` when the condition holds. */
  requiredIf(condition: RuleCondition): ConditionalRules {
    return new ConditionalRules(condition, 'required')
  },

  /** `Rule::excludeIf(...)` — `exclude` when the condition holds. */
  excludeIf(condition: RuleCondition): ConditionalRules {
    return new ConditionalRules(condition, 'exclude')
  },

  /** `Rule::prohibitedIf(...)` — `prohibited` when the condition holds. */
  prohibitedIf(condition: RuleCondition): ConditionalRules {
    return new ConditionalRules(condition, 'prohibited')
  },

  /** `Rule::when(condition, rules, defaultRules)` — apply `rules` only when the condition holds. */
  when(
    condition: RuleCondition,
    rules: FieldRules,
    defaultRules: FieldRules = [],
  ): ConditionalRules {
    return new ConditionalRules(condition, rules, defaultRules)
  },

  /** `Rule::unless(condition, rules, defaultRules)` — apply `rules` unless the condition holds. */
  unless(
    condition: RuleCondition,
    rules: FieldRules,
    defaultRules: FieldRules = [],
  ): ConditionalRules {
    const inverted: RuleCondition =
      typeof condition === 'function' ? (data): boolean => !condition(data) : !condition
    return new ConditionalRules(inverted, rules, defaultRules)
  },

  /** `Rule::exists(table, column)` — a row must exist (requires a `PresenceVerifier`). */
  exists(table: string, column?: string): ExistsRule {
    return new ExistsRule(table, column ?? null)
  },

  /** `Rule::unique(table, column)` — no other row may match (requires a `PresenceVerifier`). */
  unique(table: string, column?: string): UniqueRule {
    return new UniqueRule(table, column ?? null)
  },

  /** `Rule::enum(...)` — membership in an array of values or a TypeScript enum object. */
  enum(source: readonly unknown[] | Record<string, string | number>): EnumRule {
    return new EnumRule(source)
  },

  /** `File::default()` — a fluent uploaded-file rule. */
  file(): FileRule {
    return new FileRule('file')
  },

  /** `File::image()` — a fluent image-file rule. */
  imageFile(): FileRule {
    return new FileRule('image')
  },

  /** `Rule::dimensions()` — a fluent image-dimensions rule. */
  dimensions(): DimensionsRule {
    return new DimensionsRule()
  },
}
