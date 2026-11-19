/**
 * `ViewEngine`. It holds named templates
 * (compiled once on registration), shared data available to every view, resolves `@include` against
 * itself, drives `@extends`/`@section`/`@yield` layout inheritance (a child is rendered to collect
 * its sections, then its parent layout is rendered with those sections in scope, recursing for
 * nested layouts), accumulates `@push`/`@prepend` content for `@stack` placeholders across the whole
 * render tree, and renders `@component`/`@slot` as isolated views fed their slots as raw HTML.
 *
 * Instead of a framework container, the engine uses view-data conventions instead:
 * - `@auth`/`@guest` test the truthiness of the `user` view variable (guard arguments are ignored);
 * - `@can`/`@cannot`/`@canany` call a `can(ability, ...args)` function from the view data when one
 *   is present (its boolean result decides the block) and deny everything otherwise;
 * - `@csrf` reads the `csrf` view variable for the token value;
 * - `@session('key')` reads from the `session` view value - a `session(key)` function, a `Map` (or
 *   any object with `get`), or a plain object of flashed data - and exposes the value as `$value`;
 * - `@env`/`@production` test the engine's configured environment
 *   ({@link ViewEngineOptions.env}, default `process.env['APP_ENV'] ?? 'production'`).
 *
 * The extension points are {@link ViewEngine.directive} and
 * {@link ViewEngine.if}; register them *before* the templates that use them, since
 * templates compile at registration.
 */
import { AttributeBag } from './attributes'
import { compile, compileLayout, HtmlString, resolveStacks, runCompiled } from './compiler'
import { defaultEnvironment } from './runtime'

import type {
  ComponentResolver,
  ConditionPredicate,
  DirectiveHandler,
  IncludeResolver,
  LayoutTemplate,
  ViewContext,
} from './compiler'

/** Construction options for a {@link ViewEngine}. */
export interface ViewEngineOptions {
  /** The application environment `@env`/`@production` gate on (default `process.env['APP_ENV'] ?? 'production'`). */
  env?: string
}

export class ViewEngine {
  private readonly templates = new Map<string, LayoutTemplate>()
  private readonly shared: Record<string, unknown> = {}
  private readonly customDirectives = new Map<string, DirectiveHandler>()
  private readonly conditions: Record<string, ConditionPredicate> = {}
  private readonly env: string
  private readonly declaredProps = new Map<string, ReadonlySet<string>>()

  constructor(options: ViewEngineOptions = {}) {
    this.env = options.env ?? defaultEnvironment()
  }

  /** Register (and compile) a named template from its source. */
  register(name: string, source: string): this {
    this.templates.set(
      name,
      compileLayout(source, {
        directives: this.customDirectives,
        conditions: new Set(Object.keys(this.conditions)),
      }),
    )
    return this
  }

  /**
   * Declare the props a component consumes itself. They are still plain variables in the component,
   * but are left out of its `attributes` bag, so only the extra attributes a caller passed render
   * into the markup. Without a declaration every prop is in the bag.
   */
  props(component: string, names: readonly string[]): this {
    this.declaredProps.set(component, new Set(names))
    return this
  }

  /** Whether a template is registered under `name`. */
  has(name: string): boolean {
    return this.templates.has(name)
  }

  /** Share data with every rendered view. */
  share(data: Record<string, unknown>): this {
    Object.assign(this.shared, data)
    return this
  }

  /**
   * Register a compile-time custom directive. The handler
   * receives the raw expression between the directive's parentheses (trimmed; `''` when absent)
   * and returns JavaScript statements spliced into the compiled template - call `__append(html)`
   * to emit output and `__escape(value)` to HTML-escape it. Custom directives take precedence
   * over built-ins and over the unknown-`@word` passthrough; register them before the templates
   * that use them.
   */
  directive(name: string, handler: DirectiveHandler): this {
    if (!/^\w+$/.test(name)) {
      throw new Error(`The directive name [${name}] is not valid.`)
    }
    this.customDirectives.set(name, handler)
    return this
  }

  /**
   * Register a `if`-style conditional: `views.if('disk', (value) => …)` enables the
   * `@disk(…)` / `@unlessdisk(…)` / `@elsedisk(…)` / `@else` / `@enddisk` family, with the
   * directive arguments passed to the predicate at render time. Register conditions before the
   * templates that use them.
   */
  if(name: string, predicate: ConditionPredicate): this {
    if (!/^\w+$/.test(name)) {
      throw new Error(`The condition name [${name}] is not valid.`)
    }
    this.conditions[name] = predicate
    return this
  }

  /** Render a registered template with `data`, resolving any `@extends` layout and `@stack`s. */
  render(name: string, data: Record<string, unknown> = {}): string {
    const stacks: Record<string, string> = {}
    const out = this.renderInto(name, data, {}, stacks, new Set())
    return resolveStacks(out, stacks)
  }

  /** Render `name`, seeding `@yield` with `sections`; if it `@extends`, render the parent in turn. */
  private renderInto(
    name: string,
    data: Record<string, unknown>,
    sections: Record<string, string>,
    stacks: Record<string, string>,
    once: Set<string>,
  ): string {
    const template = this.templates.get(name)
    if (template === undefined) throw new Error(`View [${name}] is not registered.`)
    const include: IncludeResolver = (parentData, includeName, extra) =>
      this.renderInto(includeName, { ...parentData, ...extra }, {}, stacks, once)
    const component: ComponentResolver = (componentName, props, slot, slots) => {
      const declared = this.declaredProps.get(componentName)
      const undeclared =
        declared === undefined
          ? props
          : Object.fromEntries(Object.entries(props).filter(([key]) => !declared.has(key)))
      const slotData: Record<string, unknown> = {
        slot: new HtmlString(slot),
        attributes: new AttributeBag(undeclared),
      }
      for (const [key, value] of Object.entries(slots)) slotData[key] = new HtmlString(value)
      return this.renderInto(componentName, { ...props, ...slotData }, {}, stacks, once)
    }
    const view: ViewContext = {
      exists: (templateName) => this.templates.has(templateName),
      env: this.env,
      conditions: this.conditions,
    }
    const result = runCompiled(
      template,
      { ...this.shared, ...data },
      include,
      sections,
      stacks,
      component,
      once,
      view,
    )
    if (result.layout !== undefined) {
      return this.renderInto(result.layout, data, result.sections, stacks, once)
    }
    return result.out
  }
}

/** Compile and render a one-off template in a single call (no `@include`/`@extends`/`@component`). */
export function render(source: string, data: Record<string, unknown> = {}): string {
  return compile(source)(data)
}
