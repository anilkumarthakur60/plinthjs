/**
 * `ViewEngine` — the Laravel `Illuminate\View\Factory` equivalent. It holds named templates
 * (compiled once on registration), shared data available to every view, resolves `@include` against
 * itself, drives `@extends`/`@section`/`@yield` layout inheritance (a child is rendered to collect
 * its sections, then its parent layout is rendered with those sections in scope, recursing for
 * nested layouts), accumulates `@push`/`@prepend` content for `@stack` placeholders across the whole
 * render tree, and renders `@component`/`@slot` as isolated views fed their slots as raw HTML.
 */
import { AttributeBag } from './attributes'
import { compile, compileLayout, HtmlString, resolveStacks, runCompiled } from './compiler'

import type { ComponentResolver, IncludeResolver, LayoutTemplate } from './compiler'

export class ViewEngine {
  private readonly templates = new Map<string, LayoutTemplate>()
  private readonly shared: Record<string, unknown> = {}

  /** Register (and compile) a named template from its source. */
  register(name: string, source: string): this {
    this.templates.set(name, compileLayout(source))
    return this
  }

  /** Whether a template is registered under `name`. */
  has(name: string): boolean {
    return this.templates.has(name)
  }

  /** Share data with every rendered view (the Laravel `View::share`). */
  share(data: Record<string, unknown>): this {
    Object.assign(this.shared, data)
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
      const slotData: Record<string, unknown> = {
        slot: new HtmlString(slot),
        attributes: new AttributeBag(props),
      }
      for (const [key, value] of Object.entries(slots)) slotData[key] = new HtmlString(value)
      return this.renderInto(componentName, { ...props, ...slotData }, {}, stacks, once)
    }
    const result = runCompiled(
      template,
      { ...this.shared, ...data },
      include,
      sections,
      stacks,
      component,
      once,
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
