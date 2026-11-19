/**
 * The template compiler - the heart of the view layer. {@link compile} turns a
 * template string into a render function: directives (`@if`/`@foreach`/…) become control flow,
 * `{{ }}` becomes HTML-escaped interpolation, `{!! !!}` raw interpolation, `{{-- --}}` comments are
 * stripped, `@section`/`@yield`/`@extends` drive layout inheritance, `@push`/`@prepend`/`@stack`
 * drive named stacks, and `@component`/`@slot` drive components with slots (all resolved by the
 * {@link import('./engine').ViewEngine}). Templates are *author* code (trusted), so they compile to
 * a function via the `Function` constructor with the view data in scope; only interpolated *data* is
 * escaped.
 *
 * Unknown `@word` sequences are left in the
 * output verbatim (so `test@example.com` is just text), `@@directive` compiles to a literal
 * `@directive`, and `@{{ … }}` / `@{!! … !!}` emit the braces untouched for client-side frameworks.
 */
import {
  defaultEnvironment,
  envMatches,
  gateAny,
  gateCheck,
  isLoop,
  jsEncode,
  jsonEncode,
  loopEntries,
  loopItems,
  LoopVariable,
  sessionGet,
} from './runtime'

/** Anything that can render itself as already-safe HTML. */
export interface Htmlable {
  toHtml(): string
}

/** Whether `value` carries a `toHtml()` and so should be emitted raw by `{{ }}` (e.g. `AttributeBag`). */
function isHtmlable(value: unknown): value is Htmlable {
  return (
    typeof value === 'object' &&
    value !== null &&
    'toHtml' in value &&
    typeof (value as Htmlable).toHtml === 'function'
  )
}

/** Marks a string as already-safe HTML so `{{ }}` renders it raw. */
export class HtmlString implements Htmlable {
  constructor(private readonly value: string) {}

  /** The raw HTML this wraps. */
  toHtml(): string {
    return this.value
  }

  /** Coerce to the raw HTML when concatenated. */
  toString(): string {
    return this.value
  }
}

/** A compiled template: render it with the view data (and, for `@include`, a resolver). */
export type CompiledTemplate = (data: Record<string, unknown>, include?: IncludeResolver) => string

/** Resolves `@include('name', extra)`: render `name` with the parent data merged with `extra`. */
export type IncludeResolver = (
  parentData: Record<string, unknown>,
  name: string,
  extra?: Record<string, unknown>,
) => string

/** Resolves `@component('name', props)`: render `name` isolated, with its default and named slots. */
export type ComponentResolver = (
  name: string,
  props: Record<string, unknown>,
  slot: string,
  slots: Record<string, string>,
) => string

/**
 * A compile-time custom directive: receives the raw expression
 * between the directive's parentheses (already trimmed, `''` when there are none) and returns
 * JavaScript statements spliced into the compiled template. The snippet runs with the view data in
 * scope and may call `__append(html)` to emit output and `__escape(value)` to HTML-escape it.
 */
export type DirectiveHandler = (expression: string) => string

/** A runtime predicate backing a `if`-style conditional family (see `ViewEngine.if`). */
export type ConditionPredicate = (...args: unknown[]) => boolean

/** Per-render context the engine threads into a compiled template (environment, lookups). */
export interface ViewContext {
  /** Whether a view is registered under `name` (drives `@includeIf`/`@includeFirst`). */
  exists(name: string): boolean
  /** The application environment `@env`/`@production` test against. */
  env: string
  /** The registered `if`-style condition predicates, by name. */
  conditions: Record<string, ConditionPredicate>
}

/** Compile-time extensions (custom directives and condition names) for {@link compileLayout}. */
export interface CompileOptions {
  directives?: ReadonlyMap<string, DirectiveHandler>
  conditions?: ReadonlySet<string>
}

/** The raw result of running a template: its output, the sections it captured, and a parent layout. */
export interface CompiledResult {
  out: string
  sections: Record<string, string>
  layout: string | undefined
}

/** A layout-aware compiled template; the {@link import('./engine').ViewEngine} resolves the seams. */
export type LayoutTemplate = (
  data: Record<string, unknown>,
  escape: typeof escapeHtml,
  include: IncludeResolver,
  initialSections: Record<string, string>,
  stacks: Record<string, string>,
  component: ComponentResolver,
  rt: Runtime,
  once: Set<string>,
  view: ViewContext,
) => CompiledResult

/** Stringify a value for interpolation without falling back to `[object Object]`. */
function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  if (isHtmlable(value)) return value.toHtml()
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString()
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for symbols/functions despite its string type
  return JSON.stringify(value) ?? ''
}

/** HTML-escape a value for `{{ }}` interpolation (`null`/`undefined` render as empty). */
export function escapeHtml(value?: unknown): string {
  if (isHtmlable(value)) return value.toHtml()
  if (value === null || value === undefined) return ''
  return stringify(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** An `@class([...])`/`@style([...])` argument: bare strings, or `value => condition` maps. */
export type ConditionalClasses = readonly (string | Record<string, unknown>)[]

/** Collect the truthy keys from an `@class`/`@style` argument into an ordered list of tokens. */
function resolveTokens(classes: ConditionalClasses): string[] {
  const tokens: string[] = []
  for (const entry of classes) {
    if (typeof entry === 'string') {
      if (entry !== '') tokens.push(entry)
    } else {
      for (const [token, active] of Object.entries(entry)) if (active) tokens.push(token)
    }
  }
  return tokens
}

/**
 * Build a class string from conditional classes: plain strings are always
 * kept, `class => boolean` maps keep the class only when truthy. The result is HTML-escaped.
 */
export function classString(classes: ConditionalClasses): string {
  return escapeHtml(resolveTokens(classes).join(' '))
}

/**
 * Build a `style` value from conditional styles: plain strings are always
 * kept, `style => boolean` maps keep the style only when truthy. Declarations are `;`-joined and the
 * result is HTML-escaped.
 */
export function styleString(styles: ConditionalClasses): string {
  const declarations = resolveTokens(styles).map((style) =>
    style.endsWith(';') ? style : `${style};`,
  )
  return escapeHtml(declarations.join(' '))
}

/** Emit a boolean HTML attribute (e.g. `checked`) when `condition` is truthy, else nothing. */
export function booleanAttribute(name: string, condition: unknown): string {
  return condition ? name : ''
}

/** A `MessageBag`-like errors object exposing `has`/`first` (what `@error` consults). */
interface MessageBagLike {
  has(field: string): boolean
  first(field: string): string | undefined
}

/** Whether `bag` looks like a `MessageBag` (carries `has`/`first` methods). */
function isMessageBag(bag: unknown): bag is MessageBagLike {
  return (
    typeof bag === 'object' &&
    bag !== null &&
    'first' in bag &&
    typeof (bag as MessageBagLike).first === 'function'
  )
}

/**
 * Resolve the first validation message for `field` from an `errors` bag (what `@error` exposes as
 * `$message`). Supports a `MessageBag`-like object or a plain `{ field: string | string[] }` map;
 * returns `undefined` when there is no error for the field.
 */
export function firstError(errors: unknown, field: string): string | undefined {
  if (errors === null || errors === undefined) return undefined
  if (isMessageBag(errors)) return errors.has(field) ? errors.first(field) : undefined
  if (typeof errors === 'object') {
    const value = (errors as Record<string, unknown>)[field]
    if (value === undefined || value === null) return undefined
    if (Array.isArray(value)) return value.length > 0 ? stringify(value[0]) : undefined
    return stringify(value)
  }
  return undefined
}

/** The pure runtime helpers the compiled body calls (HTML attributes, loops, `@can`, `@json`, …). */
export interface Runtime {
  class(classes: ConditionalClasses): string
  style(styles: ConditionalClasses): string
  attr(name: string, condition: unknown): string
  firstError(errors: unknown, field: string): string | undefined
  loopItems(value: unknown): unknown[]
  loopEntries(value: unknown): [unknown, unknown][]
  loop(count: number, parent: LoopVariable | undefined): LoopVariable
  isLoop(value: unknown): value is LoopVariable
  gateCheck(gate: unknown, ...args: unknown[]): boolean
  gateAny(gate: unknown, abilities: unknown, ...args: unknown[]): boolean
  json(value: unknown, space?: number | string): string
  js(value: unknown): string
  sessionGet(source: unknown, key: string): unknown
  envMatches(current: string, target: unknown): boolean
}

/** The runtime helper bundle threaded into every compiled template. */
const runtime: Runtime = {
  class: classString,
  style: styleString,
  attr: booleanAttribute,
  firstError,
  loopItems,
  loopEntries,
  loop: (count, parent) => new LoopVariable(count, parent),
  isLoop,
  gateCheck,
  gateAny,
  json: jsonEncode,
  js: jsEncode,
  sessionGet,
  envMatches,
}

/**
 * Matches a comment, `{!! !!}`, `{{ }}`, an `@@directive` escape, an `@{{ }}`/`@{!! !!}` echo
 * escape, or an `@directive(args)` (one level of nested parens).
 */
const TOKEN =
  /\{\{--[\s\S]*?--\}\}|\{!!\s*([\s\S]*?)\s*!!\}|\{\{\s*([\s\S]*?)\s*\}\}|@@(\w+(?:[ \t]*\((?:[^()]|\([^()]*\))*\))?)|@(\{\{[\s\S]*?\}\}|\{!![\s\S]*?!!\})|@(\w+)(?:[ \t]*\(((?:[^()]|\([^()]*\))*)\))?/g

/** One open loop at compile time: its kind, the label `@break(n)` targets, and `@empty` state. */
interface LoopFrame {
  kind: 'foreach' | 'forelse' | 'for' | 'while'
  label: string
  emptySeen: boolean
}

/** Mutable compile-time state threaded through one {@link compileToBody} pass. */
interface CompileContext {
  /** A per-template id so `@once`/`@pushOnce` ids never collide across the render tree. */
  uid: number
  /** Counter for `@once`/`@pushOnce` ids unique to this template. */
  onceCount: number
  /** Counter for unique loop labels (`@break(2)`/`@continue(2)` compile to labeled jumps). */
  loopCount: number
  /** The stack of open loops (innermost last). */
  loops: LoopFrame[]
  /** Custom `directive`-style directives (checked before built-ins). */
  directives: ReadonlyMap<string, DirectiveHandler>
  /** Names registered through `if`-style conditions (`@name`/`@unlessname`/…). */
  conditions: ReadonlySet<string>
}

/** Open a loop frame and return the label the generated loop statement is tagged with. */
function pushLoop(ctx: CompileContext, kind: LoopFrame['kind']): string {
  const label = `__loop${ctx.loopCount++}`
  ctx.loops.push({ kind, label, emptySeen: false })
  return label
}

/** Close the innermost loop frame, validating that it matches the `@end…` directive. */
function popLoop(ctx: CompileContext, kind: LoopFrame['kind'], directive: string): LoopFrame {
  const frame = ctx.loops.pop()
  if (frame?.kind !== kind) {
    throw new Error(`@${directive} without a matching @${kind}.`)
  }
  return frame
}

/**
 * Compile a `@foreach`/`@forelse` header (`items as item` or `items as key => value`) to a JS
 * loop that exposes the `$loop` variable as `loop`.
 */
function emitLoopHeader(args: string, ctx: CompileContext, forelse: boolean): string {
  const directive = forelse ? 'forelse' : 'foreach'
  const match = /^([\s\S]+?)\s+as\s+([\s\S]+)$/.exec(args.trim())
  if (match === null)
    throw new Error(`Malformed @${directive} (${args}); expected "items as item".`)
  const collection = match[1]!
  const binding = match[2]!.trim()
  let items: string
  let target: string
  if (binding.includes('=>')) {
    const parts = binding.split('=>')
    const key = (parts[0] ?? '').trim()
    const value = (parts[1] ?? '').trim()
    items = `__rt.loopEntries(${collection})`
    target = `[${key}, ${value}]`
  } else {
    items = `__rt.loopItems(${collection})`
    target = binding
  }
  const label = pushLoop(ctx, directive)
  let code = `{ const __loopParent = __rt.isLoop(loop) ? loop : undefined; const __loopItems = ${items};`
  if (forelse) code += ' let __forelseEmpty = true;'
  code += ` { const loop = __rt.loop(__loopItems.length, __loopParent); ${label}: for (const ${target} of __loopItems) { loop.advance();`
  if (forelse) code += ' __forelseEmpty = false;'
  return `${code}\n`
}

/**
 * Compile `@break`/`@continue`, with the full matrix: bare,
 * `(condition)` guards the jump, and an integer literal `(n)` jumps `n` loop levels out (via the
 * labels loops are compiled with; values below 1 clamp to the innermost loop).
 */
function emitLoopJump(keyword: 'break' | 'continue', args: string, ctx: CompileContext): string {
  const trimmed = args.trim()
  if (trimmed === '') return `${keyword};\n`
  if (!/^-?\d+$/.test(trimmed)) return `if (${trimmed}) ${keyword};\n`
  const depth = Math.max(1, Number.parseInt(trimmed, 10))
  const frame = ctx.loops[Math.max(0, ctx.loops.length - depth)]
  if (frame === undefined) return `${keyword};\n`
  return `${keyword} ${frame.label};\n`
}

/** Splice `expression` after the `can` gate argument, handling the no-arguments form. */
function gateArguments(args: string): string {
  return args.trim() === '' ? '(can)' : `(can, ${args})`
}

/** Build a `__condition('name', …args)` call for a `if`-style conditional. */
function conditionCall(name: string, args: string): string {
  const tail = args.trim() === '' ? '' : `, ${args}`
  return `__condition(${JSON.stringify(name)}${tail})`
}

/** Open a `@pushOnce`/`@prependOnce` frame, deduped by the optional key (else a compile-time id). */
function emitOnceStack(args: string, ctx: CompileContext): string {
  const fallback = JSON.stringify(`${ctx.uid}:${ctx.onceCount++}`)
  return `{ const __sa = [${args}]; const __id = "push:" + String(__sa[1] ?? ${fallback}); const __skip = __once.has(__id); if (!__skip) __once.add(__id); __stack.push({ name: __sa[0], buf: "", skip: __skip }); }\n`
}

/** Translate one `@directive` into JS source; `undefined` means "not a directive, leave verbatim". */
function emitDirective(name: string, args: string, ctx: CompileContext): string | undefined {
  switch (name) {
    case 'if': {
      return `if (${args}) {\n`
    }
    case 'elseif': {
      return `} else if (${args}) {\n`
    }
    case 'else': {
      return `} else {\n`
    }
    case 'endif': {
      return `}\n`
    }
    case 'unless': {
      return `if (!(${args})) {\n`
    }
    case 'endunless': {
      return `}\n`
    }
    case 'isset': {
      return `if ((${args}) !== null && (${args}) !== undefined) {\n`
    }
    case 'endisset': {
      return `}\n`
    }
    case 'empty': {
      // With an expression this is the emptiness conditional; bare, it is the
      // `@forelse` "no items" branch.
      if (args.trim() !== '') return `if (__empty(${args})) {\n`
      const frame = ctx.loops.at(-1)
      if (frame?.kind !== 'forelse' || frame.emptySeen) {
        throw new Error('@empty without an expression must appear inside @forelse.')
      }
      frame.emptySeen = true
      return '} } if (__forelseEmpty) {\n'
    }
    case 'endempty': {
      return `}\n`
    }
    case 'foreach': {
      return emitLoopHeader(args, ctx, false)
    }
    case 'endforeach': {
      popLoop(ctx, 'foreach', 'endforeach')
      return '} } }\n'
    }
    case 'forelse': {
      return emitLoopHeader(args, ctx, true)
    }
    case 'endforelse': {
      const frame = popLoop(ctx, 'forelse', 'endforelse')
      return frame.emptySeen ? '} }\n' : '} } }\n'
    }
    case 'for': {
      const label = pushLoop(ctx, 'for')
      return `${label}: for (${args}) {\n`
    }
    case 'endfor': {
      popLoop(ctx, 'for', 'endfor')
      return `}\n`
    }
    case 'while': {
      const label = pushLoop(ctx, 'while')
      return `${label}: while (${args}) {\n`
    }
    case 'endwhile': {
      popLoop(ctx, 'while', 'endwhile')
      return `}\n`
    }
    case 'break': {
      return emitLoopJump('break', args, ctx)
    }
    case 'continue': {
      return emitLoopJump('continue', args, ctx)
    }
    case 'once': {
      const id = JSON.stringify(`${ctx.uid}:${ctx.onceCount++}`)
      return `if (!__once.has(${id})) { __once.add(${id});\n`
    }
    case 'endonce': {
      return `}\n`
    }
    case 'error': {
      return `{ const $message = __rt.firstError(typeof errors === 'undefined' ? undefined : errors, ${args}); if ($message !== undefined && $message !== null) {\n`
    }
    case 'enderror': {
      return `} }\n`
    }
    case 'session': {
      // `$value` mirrors the conventional `@session` block variable; `session` itself follows the
      // engine convention documented on `sessionGet` (function, Map/`get` object, or plain map).
      return `{ const $value = __rt.sessionGet(session, ${args}); if ($value !== undefined && $value !== null) {\n`
    }
    case 'endsession': {
      return `} }\n`
    }
    case 'auth': {
      // Keyed on the truthiness of the `user` view variable (guard arguments are ignored).
      return `if (user) {\n`
    }
    case 'elseauth': {
      return `} else if (user) {\n`
    }
    case 'guest': {
      return `if (!user) {\n`
    }
    case 'elseguest': {
      return `} else if (!user) {\n`
    }
    case 'endauth':
    case 'endguest': {
      return `}\n`
    }
    case 'can': {
      return `if (__rt.gateCheck${gateArguments(args)}) {\n`
    }
    case 'elsecan': {
      return `} else if (__rt.gateCheck${gateArguments(args)}) {\n`
    }
    case 'cannot': {
      return `if (!__rt.gateCheck${gateArguments(args)}) {\n`
    }
    case 'elsecannot': {
      return `} else if (!__rt.gateCheck${gateArguments(args)}) {\n`
    }
    case 'canany': {
      return `if (__rt.gateAny${gateArguments(args)}) {\n`
    }
    case 'elsecanany': {
      return `} else if (__rt.gateAny${gateArguments(args)}) {\n`
    }
    case 'endcan':
    case 'endcannot':
    case 'endcanany': {
      return `}\n`
    }
    case 'env': {
      return `if (__rt.envMatches(__view.env, ${args})) {\n`
    }
    case 'production': {
      return `if (__view.env === "production") {\n`
    }
    case 'endenv':
    case 'endproduction': {
      return `}\n`
    }
    case 'csrf': {
      return `__append(${JSON.stringify('<input type="hidden" name="_token" value="')} + __escape(csrf) + ${JSON.stringify('">')});\n`
    }
    case 'method': {
      return `__append(${JSON.stringify('<input type="hidden" name="_method" value="')} + __escape(${args}) + ${JSON.stringify('">')});\n`
    }
    case 'json': {
      return `__append(__rt.json(${args}));\n`
    }
    case 'js': {
      return `__append(__rt.js(${args}));\n`
    }
    case 'class': {
      return `__append(__rt.class(${args}));\n`
    }
    case 'style': {
      return `__append(__rt.style(${args}));\n`
    }
    case 'checked': {
      return `__append(__rt.attr('checked', ${args}));\n`
    }
    case 'selected': {
      return `__append(__rt.attr('selected', ${args}));\n`
    }
    case 'disabled': {
      return `__append(__rt.attr('disabled', ${args}));\n`
    }
    case 'readonly': {
      return `__append(__rt.attr('readonly', ${args}));\n`
    }
    case 'required': {
      return `__append(__rt.attr('required', ${args}));\n`
    }
    case 'section': {
      // `@section('name', value)` is the inline shorthand (value escaped,
      // `startSection` with content); `@section('name')` opens a capture frame.
      return `{ const __sa = [${args}]; if (__sa.length > 1) __endSection({ name: __sa[0], buf: __escape(__sa[1]) }); else __stack.push({ name: __sa[0], buf: "" }); }\n`
    }
    case 'endsection': {
      return `{ const __f = __stack.pop(); if (__f !== undefined) __endSection(__f); }\n`
    }
    case 'show': {
      return `{ const __f = __stack.pop(); if (__f !== undefined) { __endSection(__f); __append(__yield(__f.name)); } }\n`
    }
    case 'parent': {
      return `__append(__parentMark(__stack.length > 0 ? __stack[__stack.length - 1].name : ""));\n`
    }
    case 'hasSection': {
      return `if (__yield(${args}).trim() !== "") {\n`
    }
    case 'sectionMissing': {
      return `if (__yield(${args}).trim() === "") {\n`
    }
    case 'yield': {
      return `__append(__yield(${args}));\n`
    }
    case 'extends': {
      return `__layout = ${args};\n`
    }
    case 'push': {
      return `__stack.push({ name: ${args}, buf: '' });\n`
    }
    case 'endpush': {
      return `{ const __f = __stack.pop(); if (__f !== undefined) __push(__f.name, __f.buf, false); }\n`
    }
    case 'prepend': {
      return `__stack.push({ name: ${args}, buf: '' });\n`
    }
    case 'endprepend': {
      return `{ const __f = __stack.pop(); if (__f !== undefined) __push(__f.name, __f.buf, true); }\n`
    }
    case 'pushOnce':
    case 'prependOnce': {
      return emitOnceStack(args, ctx)
    }
    case 'endPushOnce': {
      return `{ const __f = __stack.pop(); if (__f !== undefined && __f.skip !== true) __push(__f.name, __f.buf, false); }\n`
    }
    case 'endPrependOnce': {
      return `{ const __f = __stack.pop(); if (__f !== undefined && __f.skip !== true) __push(__f.name, __f.buf, true); }\n`
    }
    case 'stack': {
      return `__append(__stackPlaceholder(${args}));\n`
    }
    case 'component': {
      return `__stack.push(__componentFrame(${args}));\n`
    }
    case 'slot': {
      return `__stack.push({ name: ${args}, buf: '' });\n`
    }
    case 'endslot': {
      return `{ const __f = __stack.pop(); if (__f !== undefined && __stack.length > 0) { const __p = __stack[__stack.length - 1]; if (__p.slots !== undefined) __p.slots[__f.name] = __f.buf; } }\n`
    }
    case 'endcomponent': {
      return `{ const __f = __stack.pop(); if (__f !== undefined) __append(__component(__f.name, __f.props, __f.buf, __f.slots)); }\n`
    }
    case 'include': {
      return `__append(__include(__data, ${args}));\n`
    }
    case 'includeIf': {
      return `{ const __ia = [${args}]; if (__view.exists(__ia[0])) __append(__include(__data, __ia[0], __ia[1])); }\n`
    }
    case 'includeWhen': {
      return `{ const __ia = [${args}]; if (__ia[0]) __append(__include(__data, __ia[1], __ia[2])); }\n`
    }
    case 'includeUnless': {
      return `{ const __ia = [${args}]; if (!__ia[0]) __append(__include(__data, __ia[1], __ia[2])); }\n`
    }
    case 'includeFirst': {
      return `{ const __ia = [${args}]; const __v = __ia[0].find((__n) => __view.exists(__n)); if (__v === undefined) throw new Error("None of the views in the @includeFirst directive exist."); __append(__include(__data, __v, __ia[1])); }\n`
    }
    case 'each': {
      return `{ const __ia = [${args}]; const __entries = __rt.loopEntries(__ia[1]); if (__entries.length === 0) { if (typeof __ia[3] === "string") __append(__ia[3].startsWith("raw|") ? __ia[3].slice(4) : __include(__data, __ia[3])); } else for (const [__k, __v] of __entries) __append(__include(__data, __ia[0], { [__ia[2]]: __v, key: __k })); }\n`
    }
    default: {
      return undefined
    }
  }
}

/** Compile a `if`-style conditional family (`@name`/`@unlessname`/`@elsename`/`@endname`). */
function emitCondition(name: string, args: string, ctx: CompileContext): string | undefined {
  if (ctx.conditions.has(name)) return `if (${conditionCall(name, args)}) {\n`
  if (name.startsWith('unless') && ctx.conditions.has(name.slice(6))) {
    return `if (!${conditionCall(name.slice(6), args)}) {\n`
  }
  if (name.startsWith('else') && ctx.conditions.has(name.slice(4))) {
    return `} else if (${conditionCall(name.slice(4), args)}) {\n`
  }
  if (name.startsWith('end') && ctx.conditions.has(name.slice(3))) return `}\n`
  return undefined
}

/** A monotonic id per compiled template, so `@once` ids never collide across the render tree. */
let templateUid = 0
function nextTemplateUid(): number {
  return templateUid++
}

/** Build the JS body that accumulates output (into `__out` or the current capture-frame buffer). */
function compileToBody(template: string, options: CompileOptions): string {
  let body = 'let __out = "";\n'
  body += 'const __sections = Object.assign({}, __initialSections);\n'
  body += 'let __layout;\n'
  body += 'const __stack = [];\n'
  body += 'const __NUL = String.fromCharCode(0);\n'
  body += 'const __append = (__chunk) => {\n'
  body += '  if (__stack.length > 0) { __stack[__stack.length - 1].buf += __chunk; }\n'
  body += '  else { __out += __chunk; }\n'
  body += '};\n'
  body += 'const __parentMark = (__name) => __NUL + "parent:" + __name + __NUL;\n'
  body += 'const __PARENT_RE = new RegExp(__NUL + "parent:[^" + __NUL + "]*" + __NUL, "g");\n'
  body +=
    'const __yield = (__name, __def) => String(__sections[__name] ?? __def ?? "").replace(__PARENT_RE, "");\n'
  body +=
    'const __endSection = (__f) => { const __cur = __sections[__f.name]; __sections[__f.name] = __cur === undefined ? __f.buf : __cur.split(__parentMark(__f.name)).join(__f.buf); };\n'
  body += 'const __push = (__name, __buf, __prepend) => {\n'
  body += '  const __cur = __stacks[__name] ?? "";\n'
  body += '  __stacks[__name] = __prepend ? (__buf + __cur) : (__cur + __buf);\n'
  body += '};\n'
  body += 'const __stackPlaceholder = (__name) => __NUL + "stack:" + __name + __NUL;\n'
  body +=
    'const __componentFrame = (__name, __props) => ({ name: __name, props: __props ?? {}, buf: "", slots: {} });\n'
  body +=
    'const __empty = (__v) => __v === null || __v === undefined || __v === false || __v === 0 || __v === "" || (Array.isArray(__v) && __v.length === 0) || (typeof __v === "object" && Object.keys(__v).length === 0);\n'
  body +=
    'const __condition = (__name, ...__args) => { const __fn = __view.conditions[__name]; return __fn === undefined ? false : Boolean(__fn(...__args)); };\n'

  const ctx: CompileContext = {
    uid: nextTemplateUid(),
    onceCount: 0,
    loopCount: 0,
    loops: [],
    directives: options.directives ?? new Map<string, DirectiveHandler>(),
    conditions: options.conditions ?? new Set<string>(),
  }
  // `@verbatim … @endverbatim` blocks emit their content literally; tokenize only the rest.
  for (const segment of splitVerbatim(template)) {
    if (segment.verbatim) {
      if (segment.text !== '') body += `__append(${JSON.stringify(segment.text)});\n`
    } else {
      body += compileSegment(
        segment.text,
        ctx,
        template.slice(0, segment.offset).split('\n').length - 1,
      )
    }
  }
  body += 'return { out: __out, sections: __sections, layout: __layout };\n'
  return body
}

/** One slice of a template: either a `@verbatim` block (emit literally) or normal source. */
interface Segment {
  text: string
  verbatim: boolean
  /** Character offset of the segment in the original template, for line numbers in errors. */
  offset: number
}

/** Block directives whose `@end<name>` must balance (inline forms such as `@section('a', 'b')` are excluded). */
const BALANCED_BLOCKS: ReadonlySet<string> = new Set([
  'if',
  'unless',
  'foreach',
  'forelse',
  'for',
  'while',
  'switch',
  'push',
  'prepend',
  'component',
  'auth',
  'guest',
  'env',
  'production',
  'can',
  'cannot',
])

/** 1-based line number of character `index` within `text`, offset by `base` earlier lines. */
function lineAt(text: string, index: number, base: number): number {
  let line = base + 1
  for (let i = 0; i < index; i++) if (text.codePointAt(i) === 10) line++
  return line
}

/** Matches a whole `@verbatim … @endverbatim` block (non-greedy, ignoring its inner content). */
const VERBATIM = /@verbatim([\s\S]*?)@endverbatim/g

/** Split a template into `@verbatim` blocks (emitted raw) and the normal source between them. */
function splitVerbatim(template: string): Segment[] {
  const segments: Segment[] = []
  let lastIndex = 0
  VERBATIM.lastIndex = 0
  let match: RegExpExecArray | null = VERBATIM.exec(template)
  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: template.slice(lastIndex, match.index),
        verbatim: false,
        offset: lastIndex,
      })
    }
    segments.push({ text: match[1] ?? '', verbatim: true, offset: match.index })
    lastIndex = match.index + match[0].length
    match = VERBATIM.exec(template)
  }
  if (lastIndex < template.length) {
    segments.push({ text: template.slice(lastIndex), verbatim: false, offset: lastIndex })
  }
  return segments
}

/** Compile one non-verbatim source segment, tracking `@switch` so stray text is dropped. */
function compileSegment(template: string, ctx: CompileContext, lineBase = 0): string {
  let body = ''
  // Open block directives (name + position) so an unclosed one can be named in the error.
  const open: { name: string; index: number }[] = []
  let unknownEnd: string | undefined
  // Each entry tracks one open `@switch`: `true` until its first `@case`/`@default` is seen, so
  // text between `@switch(x)` and the first case (illegal in a JS `switch`) is discarded.
  const switchStack: boolean[] = []
  const inDeadSwitch = (): boolean => switchStack.at(-1) ?? false
  const append = (chunk: string): void => {
    if (!inDeadSwitch()) body += chunk
  }

  let lastIndex = 0
  TOKEN.lastIndex = 0
  let match: RegExpExecArray | null = TOKEN.exec(template)
  while (match !== null) {
    if (match.index > lastIndex) {
      append(`__append(${JSON.stringify(template.slice(lastIndex, match.index))});\n`)
    }
    lastIndex = match.index + match[0].length

    const raw = match[1]
    const escaped = match[2]
    const escapedDirective = match[3]
    const escapedEcho = match[4]
    const directive = match[5]
    if (match[0].startsWith('{{--')) {
      // comment - emit nothing
    } else if (raw !== undefined) {
      if (raw.trim() !== '') append(`__append(${raw});\n`)
    } else if (escaped !== undefined) {
      if (escaped.trim() !== '') append(`__append(__escape(${escaped}));\n`)
    } else if (escapedDirective !== undefined) {
      append(`__append(${JSON.stringify(`@${escapedDirective}`)});\n`)
    } else if (escapedEcho !== undefined) {
      append(`__append(${JSON.stringify(escapedEcho)});\n`)
    } else if (directive !== undefined) {
      const args = match[6] ?? ''
      const custom = ctx.directives.get(directive)
      if (custom === undefined) {
        if (BALANCED_BLOCKS.has(directive)) {
          open.push({ name: directive, index: match.index })
        } else if (directive.startsWith('end') && BALANCED_BLOCKS.has(directive.slice(3))) {
          for (let at = open.length - 1; at >= 0; at--) {
            if (open[at]!.name === directive.slice(3)) {
              open.splice(at, 1)
              break
            }
          }
        }
      }
      if (custom === undefined) {
        const code = emitSwitchAware(directive, args, ctx, switchStack)
        // Unknown directives stay in the output verbatim (so `test@example.com` is left alone).
        if (code === undefined) {
          if (directive.startsWith('end')) unknownEnd = directive
          append(`__append(${JSON.stringify(match[0])});\n`)
        } else body += code
      } else {
        body += `${custom(args.trim())}\n`
      }
    }
    match = TOKEN.exec(template)
  }
  if (lastIndex < template.length) {
    append(`__append(${JSON.stringify(template.slice(lastIndex))});\n`)
  }
  const unclosed = open.at(-1)
  if (unclosed !== undefined) {
    const hint =
      unknownEnd === undefined ? '' : ` (found unknown directive @${unknownEnd}, a typo?)`
    throw new Error(
      `Unclosed @${unclosed.name} directive started on line ${String(lineAt(template, unclosed.index, lineBase))}; expected @end${unclosed.name}${hint}.`,
    )
  }
  return body
}

/** Emit a directive, handling the `@switch` family (which mutates the dead-region `switchStack`). */
function emitSwitchAware(
  name: string,
  args: string,
  ctx: CompileContext,
  switchStack: boolean[],
): string | undefined {
  switch (name) {
    case 'switch': {
      switchStack.push(true)
      return `switch (${args}) {\n`
    }
    case 'case': {
      if (switchStack.length > 0) switchStack[switchStack.length - 1] = false
      return `case ${args}:\n`
    }
    case 'default': {
      if (switchStack.length > 0) switchStack[switchStack.length - 1] = false
      return `default:\n`
    }
    case 'endswitch': {
      switchStack.pop()
      return `}\n`
    }
    default: {
      return emitDirective(name, args, ctx) ?? emitCondition(name, args, ctx)
    }
  }
}

/**
 * Wrap data so `with()` resolves unknown identifiers to `undefined` while letting
 * real globals (e.g. `Object`) and the `__`-prefixed runtime parameters resolve normally.
 */
function makeScope(data: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(data, {
    has(target, key): boolean {
      // `__` itself is the translation helper, so it stays reachable when shared; other
      // `__`-prefixed names are the compiled template's own runtime parameters.
      if (typeof key === 'string' && key.startsWith('__') && !(key === '__' && key in target)) {
        return false
      }
      return key in target || !(key in globalThis)
    },
    get(target, key): unknown {
      return target[key as string]
    },
  })
}

const defaultInclude: IncludeResolver = (_parentData, name) => {
  throw new Error(
    `@include('${name}') requires a ViewEngine; render through ViewEngine, not compile().`,
  )
}

const defaultComponent: ComponentResolver = (name) => {
  throw new Error(
    `@component('${name}') requires a ViewEngine; render through ViewEngine, not compile().`,
  )
}

/** Replace `@stack` placeholders with their accumulated content (run after the whole tree renders). */
const NUL = String.fromCodePoint(0)
const STACK_PLACEHOLDER = new RegExp(String.raw`${NUL}stack:([\s\S]*?)${NUL}`, 'g')
const PARENT_PLACEHOLDER = new RegExp(`${NUL}parent:[^${NUL}]*${NUL}`, 'g')
export function resolveStacks(html: string, stacks: Record<string, string>): string {
  return html
    .replaceAll(STACK_PLACEHOLDER, (_match, name: string) => stacks[name] ?? '')
    .replaceAll(PARENT_PLACEHOLDER, '')
}

/** Compile a template into a layout-aware render function (used by the {@link ViewEngine}). */
export function compileLayout(source: string, options: CompileOptions = {}): LayoutTemplate {
  const body = `with (__data) {\n${compileToBody(source, options)}}`
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- templates are trusted author code compiled to a render function
  return new Function(
    '__data',
    '__escape',
    '__include',
    '__initialSections',
    '__stacks',
    '__component',
    '__rt',
    '__once',
    '__view',
    body,
  ) as unknown as LayoutTemplate
}

/** Run a compiled template with `data` wrapped in the lenient scope. */
export function runCompiled(
  template: LayoutTemplate,
  data: Record<string, unknown>,
  include: IncludeResolver,
  sections: Record<string, string>,
  stacks: Record<string, string>,
  component: ComponentResolver,
  once: Set<string>,
  view: ViewContext,
): CompiledResult {
  return template(
    makeScope(data),
    escapeHtml,
    include,
    sections,
    stacks,
    component,
    runtime,
    once,
    view,
  )
}

/** The {@link ViewContext} used outside a `ViewEngine`: nothing exists, default environment. */
function standaloneView(): ViewContext {
  return { exists: () => false, env: defaultEnvironment(), conditions: {} }
}

/** Compile a template into a render function (standalone; `@extends`/`@component` need a {@link ViewEngine}). */
export function compile(source: string): CompiledTemplate {
  const template = compileLayout(source)
  return (data, include) => {
    const stacks: Record<string, string> = {}
    const result = runCompiled(
      template,
      data,
      include ?? defaultInclude,
      {},
      stacks,
      defaultComponent,
      new Set<string>(),
      standaloneView(),
    )
    return resolveStacks(result.out, stacks)
  }
}
