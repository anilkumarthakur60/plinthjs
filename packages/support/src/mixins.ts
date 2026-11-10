/**
 * Trait-equivalent mixins: `Macroable`, `Conditionable`, `Tappable`.
 *
 * the reference framework uses PHP traits to share these behaviours; Plinth uses the TypeScript mixin pattern —
 * `class Foo extends Conditionable(Tappable(Macroable())) {}` — plus ready-made base classes for
 * the common single-trait case.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mixin constructors are intentionally untyped framework plumbing.
export type Constructor<T = object> = new (...args: any[]) => T

// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- intentional empty base constructor for mixins applied with no explicit base.
const EMPTY: Constructor = class {}

/** Instance members the {@link Tappable} mixin adds to its base. */
export interface TappableInstance {
  tap(callback: (self: this) => void): this
}

/**
 * Add `tap(callback)`: run a side effect with the instance, then return the instance.
 */
export function Tappable<TBase extends Constructor>(
  Base: TBase = EMPTY as TBase,
): TBase & Constructor<TappableInstance> {
  return class extends Base {
    tap(callback: (self: this) => void): this {
      callback(this)
      return this
    }
  }
}

/** Instance members the {@link Conditionable} mixin adds to its base. */
export interface ConditionableInstance {
  when<R>(
    condition: unknown,
    callback: (self: this, condition: unknown) => R,
    otherwise?: (self: this, condition: unknown) => R,
  ): this | R
  unless<R>(
    condition: unknown,
    callback: (self: this, condition: unknown) => R,
    otherwise?: (self: this, condition: unknown) => R,
  ): this | R
}

/**
 * Add fluent `when`/`unless`: conditionally run a callback, returning its result or `this`.
 */
export function Conditionable<TBase extends Constructor>(
  Base: TBase = EMPTY as TBase,
): TBase & Constructor<ConditionableInstance> {
  return class extends Base {
    when<R>(
      condition: unknown,
      callback: (self: this, condition: unknown) => R,
      otherwise?: (self: this, condition: unknown) => R,
    ): this | R {
      const resolved =
        typeof condition === 'function' ? (condition as (self: this) => unknown)(this) : condition
      if (resolved) return callback(this, resolved)
      if (otherwise) return otherwise(this, resolved)
      return this
    }

    unless<R>(
      condition: unknown,
      callback: (self: this, condition: unknown) => R,
      otherwise?: (self: this, condition: unknown) => R,
    ): this | R {
      const resolved =
        typeof condition === 'function' ? (condition as (self: this) => unknown)(this) : condition
      return this.when(!resolved, callback, otherwise)
    }
  }
}

/** A registered macro function (bound to the instance as `this` at call time). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- macros are dynamically typed by design.
export type Macro = (this: any, ...args: any[]) => any

/** Static members the {@link Macroable} mixin adds to its base constructor. */
export interface MacroableStatic {
  macro(name: string, fn: Macro): void
  hasMacro(name: string): boolean
  /** Install many macros at once from a plain object of functions. */
  mixin(macros: Record<string, Macro>): void
}

/**
 * Add runtime-extensible methods. `Subclass.macro('name', fn)` installs `fn` on the prototype so
 * every instance can call `instance.name(...)`. Users get types via declaration merging.
 */
export function Macroable<TBase extends Constructor>(
  Base: TBase = EMPTY as TBase,
): TBase & Constructor & MacroableStatic {
  return class extends Base {
    static macro(name: string, fn: Macro): void {
      ;(this.prototype as Record<string, unknown>)[name] = fn
    }

    static hasMacro(name: string): boolean {
      return typeof (this.prototype as Record<string, unknown>)[name] === 'function'
    }

    /** Install many macros at once from a plain object of functions. */
    static mixin(macros: Record<string, Macro>): void {
      for (const [name, fn] of Object.entries(macros)) {
        ;(this.prototype as Record<string, unknown>)[name] = fn
      }
    }
  }
}
