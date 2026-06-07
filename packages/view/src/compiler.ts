/**
 * The Blade-equivalent template compiler — the heart of `Illuminate\View`. {@link compile} turns a
 * template string into a render function: directives (`@if`/`@foreach`/…) become control flow,
 * `{{ }}` becomes HTML-escaped interpolation, `{!! !!}` raw interpolation, `{{-- --}}` comments are
 * stripped, `@section`/`@yield`/`@extends` drive layout inheritance, `@push`/`@prepend`/`@stack`
 * drive named stacks, and `@component`/`@slot` drive components with slots (all resolved by the
 * {@link import('./engine').ViewEngine}). Templates are *author* code (trusted), so they compile to
 * a function via the `Function` constructor with the view data in scope; only interpolated *data* is
 * escaped.
 */

/** Anything that can render itself as already-safe HTML (the Laravel `Htmlable` contract). */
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

/** Marks a string as already-safe HTML so `{{ }}` renders it raw (the Laravel `HtmlString`). */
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
 * Build a class string from conditional classes (the Laravel `@class`): plain strings are always
 * kept, `class => boolean` maps keep the class only when truthy. The result is HTML-escaped.
 */
export function classString(classes: ConditionalClasses): string {
  return escapeHtml(resolveTokens(classes).join(' '))
}

/**
 * Build a `style` value from conditional styles (the Laravel `@style`): plain strings are always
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

/** Whether `bag` looks like a Laravel `MessageBag` (carries `has`/`first` methods). */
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

/** The pure runtime helpers the compiled body calls for HTML-attribute and `@error` directives. */
export interface Runtime {
  class(classes: ConditionalClasses): string
  style(styles: ConditionalClasses): string
  attr(name: string, condition: unknown): string
  firstError(errors: unknown, field: string): string | undefined
}

/** The runtime helper bundle threaded into every compiled template. */
const runtime: Runtime = {
  class: classString,
  style: styleString,
  attr: booleanAttribute,
  firstError,
}

/** Matches a comment, `{!! !!}`, `{{ }}`, or an `@directive(args)` (one level of nested parens). */
const TOKEN =
  /\{\{--[\s\S]*?--\}\}|\{!!\s*([\s\S]*?)\s*!!\}|\{\{\s*([\s\S]*?)\s*\}\}|@(\w+)(?:[ \t]*\(((?:[^()]|\([^()]*\))*)\))?/g

/** Compile a `@foreach (items as item)` / `(items as key => value)` header to a JS loop. */
function emitForeach(args: string): string {
  const match = /^([\s\S]+?)\s+as\s+([\s\S]+)$/.exec(args.trim())
  if (match === null) throw new Error(`Malformed @foreach (${args}); expected "items as item".`)
  const collection = match[1]!
  const binding = match[2]!.trim()
  if (binding.includes('=>')) {
    const parts = binding.split('=>')
    const key = (parts[0] ?? '').trim()
    const value = (parts[1] ?? '').trim()
    return `for (const [${key}, ${value}] of Object.entries(${collection})) {\n`
  }
  return `for (const ${binding} of (${collection})) {\n`
}

/** Mutable compile-time state: a counter for the `@once` ids unique to this template. */
interface CompileContext {
  uid: number
  onceCount: number
}

/** Translate one `@directive` into JS source. */
function emitDirective(name: string, args: string, ctx: CompileContext): string {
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
      return `if (__empty(${args})) {\n`
    }
    case 'endempty': {
      return `}\n`
    }
    case 'foreach': {
      return emitForeach(args)
    }
    case 'endforeach': {
      return `}\n`
    }
    case 'for': {
      return `for (${args}) {\n`
    }
    case 'endfor': {
      return `}\n`
    }
    case 'while': {
      return `while (${args}) {\n`
    }
    case 'endwhile': {
      return `}\n`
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
      return `__stack.push({ name: ${args}, buf: '' });\n`
    }
    case 'endsection': {
      return `{ const __f = __stack.pop(); if (__f !== undefined) __sections[__f.name] = __f.buf; }\n`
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
    default: {
      throw new Error(`Unknown template directive: @${name}`)
    }
  }
}

/** A monotonic id per compiled template, so `@once` ids never collide across the render tree. */
let templateUid = 0
function nextTemplateUid(): number {
  return templateUid++
}

/** Build the JS body that accumulates output (into `__out` or the current capture-frame buffer). */
function compileToBody(template: string): string {
  let body = 'let __out = "";\n'
  body += 'const __sections = Object.assign({}, __initialSections);\n'
  body += 'let __layout;\n'
  body += 'const __stack = [];\n'
  body += 'const __NUL = String.fromCharCode(0);\n'
  body += 'const __append = (__chunk) => {\n'
  body += '  if (__stack.length > 0) { __stack[__stack.length - 1].buf += __chunk; }\n'
  body += '  else { __out += __chunk; }\n'
  body += '};\n'
  body += 'const __yield = (__name, __def) => __sections[__name] ?? (__def ?? "");\n'
  body += 'const __push = (__name, __buf, __prepend) => {\n'
  body += '  const __cur = __stacks[__name] ?? "";\n'
  body += '  __stacks[__name] = __prepend ? (__buf + __cur) : (__cur + __buf);\n'
  body += '};\n'
  body += 'const __stackPlaceholder = (__name) => __NUL + "stack:" + __name + __NUL;\n'
  body +=
    'const __componentFrame = (__name, __props) => ({ name: __name, props: __props ?? {}, buf: "", slots: {} });\n'
  body +=
    'const __empty = (__v) => __v === null || __v === undefined || __v === false || __v === 0 || __v === "" || (Array.isArray(__v) && __v.length === 0) || (typeof __v === "object" && Object.keys(__v).length === 0);\n'

  const ctx: CompileContext = { uid: nextTemplateUid(), onceCount: 0 }
  // `@verbatim … @endverbatim` blocks emit their content literally; tokenize only the rest.
  for (const segment of splitVerbatim(template)) {
    if (segment.verbatim) {
      if (segment.text !== '') body += `__append(${JSON.stringify(segment.text)});\n`
    } else {
      body += compileSegment(segment.text, ctx)
    }
  }
  body += 'return { out: __out, sections: __sections, layout: __layout };\n'
  return body
}

/** One slice of a template: either a `@verbatim` block (emit literally) or normal source. */
interface Segment {
  text: string
  verbatim: boolean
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
      segments.push({ text: template.slice(lastIndex, match.index), verbatim: false })
    }
    segments.push({ text: match[1] ?? '', verbatim: true })
    lastIndex = match.index + match[0].length
    match = VERBATIM.exec(template)
  }
  if (lastIndex < template.length) {
    segments.push({ text: template.slice(lastIndex), verbatim: false })
  }
  return segments
}

/** Compile one non-verbatim source segment, tracking `@switch` so stray text is dropped (Blade). */
function compileSegment(template: string, ctx: CompileContext): string {
  let body = ''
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
    const directive = match[3]
    if (match[0].startsWith('{{--')) {
      // comment — emit nothing
    } else if (raw !== undefined) {
      if (raw.trim() !== '') append(`__append(${raw});\n`)
    } else if (escaped !== undefined) {
      if (escaped.trim() !== '') append(`__append(__escape(${escaped}));\n`)
    } else if (directive !== undefined) {
      body += emitSwitchAware(directive, match[4] ?? '', ctx, switchStack)
    }
    match = TOKEN.exec(template)
  }
  if (lastIndex < template.length) {
    append(`__append(${JSON.stringify(template.slice(lastIndex))});\n`)
  }
  return body
}

/** Emit a directive, handling the `@switch` family (which mutates the dead-region `switchStack`). */
function emitSwitchAware(
  name: string,
  args: string,
  ctx: CompileContext,
  switchStack: boolean[],
): string {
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
    case 'break': {
      return `break;\n`
    }
    case 'endswitch': {
      switchStack.pop()
      return `}\n`
    }
    default: {
      return emitDirective(name, args, ctx)
    }
  }
}

/**
 * Wrap data so `with()` resolves unknown identifiers to `undefined` (Blade-lenient) while letting
 * real globals (e.g. `Object`) and the `__`-prefixed runtime parameters resolve normally.
 */
function makeScope(data: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(data, {
    has(target, key): boolean {
      if (typeof key === 'string' && key.startsWith('__')) return false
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
export function resolveStacks(html: string, stacks: Record<string, string>): string {
  return html.replaceAll(STACK_PLACEHOLDER, (_match, name: string) => stacks[name] ?? '')
}

/** Compile a template into a layout-aware render function (used by the {@link ViewEngine}). */
export function compileLayout(source: string): LayoutTemplate {
  const body = `with (__data) {\n${compileToBody(source)}}`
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
): CompiledResult {
  return template(makeScope(data), escapeHtml, include, sections, stacks, component, runtime, once)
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
    )
    return resolveStacks(result.out, stacks)
  }
}
