/**
 * `ViewEngine` — the Laravel `Illuminate\View\Factory` equivalent. It holds named templates
 * (compiled once on registration), shared data available to every view, and resolves `@include`
 * against itself so partials see the parent's data plus any per-include extras.
 */
import { compile } from './compiler'

import type { CompiledTemplate, IncludeResolver } from './compiler'

export class ViewEngine {
  private readonly templates = new Map<string, CompiledTemplate>()
  private readonly shared: Record<string, unknown> = {}

  /** Register (and compile) a named template from its source. */
  register(name: string, source: string): this {
    this.templates.set(name, compile(source))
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

  /** Render a registered template with `data` overlaid on the shared data. */
  render(name: string, data: Record<string, unknown> = {}): string {
    const template = this.templates.get(name)
    if (template === undefined) throw new Error(`View [${name}] is not registered.`)
    return template({ ...this.shared, ...data }, this.include)
  }

  /** Resolve `@include` against this engine: parent data flows down, plus per-include extras. */
  private readonly include: IncludeResolver = (parentData, name, extra) =>
    this.render(name, { ...parentData, ...extra })
}

/** Compile and render a one-off template in a single call (no `@include` support). */
export function render(source: string, data: Record<string, unknown> = {}): string {
  return compile(source)(data)
}
