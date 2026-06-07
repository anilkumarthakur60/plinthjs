/**
 * The Blade-equivalent template compiler — the heart of `Illuminate\View`. {@link compile} turns a
 * template string into a render function: directives (`@if`/`@foreach`/…) become control flow,
 * `{{ }}` becomes HTML-escaped interpolation, `{!! !!}` raw interpolation, and `{{-- --}}` comments
 * are stripped. Templates are *author* code (trusted), so they compile to a function via the
 * `Function` constructor with the view data in scope; only the interpolated *data* is escaped.
 */

/** A compiled template: render it with the view data (and, for `@include`, a resolver). */
export type CompiledTemplate = (data: Record<string, unknown>, include?: IncludeResolver) => string

/** Resolves `@include('name', extra)`: render `name` with the parent data merged with `extra`. */
export type IncludeResolver = (
  parentData: Record<string, unknown>,
  name: string,
  extra?: Record<string, unknown>,
) => string

/** Stringify a value for interpolation without falling back to `[object Object]`. */
function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString()
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for symbols/functions despite its string type
  return JSON.stringify(value) ?? ''
}

/** HTML-escape a value for `{{ }}` interpolation (`null`/`undefined` render as empty). */
export function escapeHtml(value?: unknown): string {
  if (value === null || value === undefined) return ''
  return stringify(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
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

/** Translate one `@directive` into JS source. */
function emitDirective(name: string, args = ''): string {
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
    case 'include': {
      return `__out += __include(__data, ${args});\n`
    }
    default: {
      throw new Error(`Unknown template directive: @${name}`)
    }
  }
}

/** Build the JS body that accumulates `__out` from the template. */
function compileToBody(template: string): string {
  let body = 'let __out = "";\n'
  let lastIndex = 0
  TOKEN.lastIndex = 0
  let match: RegExpExecArray | null = TOKEN.exec(template)
  while (match !== null) {
    if (match.index > lastIndex) {
      body += `__out += ${JSON.stringify(template.slice(lastIndex, match.index))};\n`
    }
    lastIndex = match.index + match[0].length

    const raw = match[1]
    const escaped = match[2]
    const directive = match[3]
    if (match[0].startsWith('{{--')) {
      // comment — emit nothing
    } else if (raw !== undefined) {
      if (raw.trim() !== '') body += `__out += (${raw});\n`
    } else if (escaped !== undefined) {
      if (escaped.trim() !== '') body += `__out += __escape(${escaped});\n`
    } else if (directive !== undefined) {
      body += emitDirective(directive, match[4])
    }
    match = TOKEN.exec(template)
  }
  if (lastIndex < template.length) {
    body += `__out += ${JSON.stringify(template.slice(lastIndex))};\n`
  }
  body += 'return __out;\n'
  return body
}

const defaultInclude: IncludeResolver = (_parentData, name) => {
  throw new Error(
    `@include('${name}') requires a ViewEngine; render through ViewEngine, not compile().`,
  )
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

/** Compile a template string into a render function. */
export function compile(source: string): CompiledTemplate {
  const body = `with (__data) {\n${compileToBody(source)}}`
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- templates are trusted author code compiled to a render function
  const render = new Function('__data', '__escape', '__include', body) as unknown as (
    data: Record<string, unknown>,
    escape: typeof escapeHtml,
    include: IncludeResolver,
  ) => string
  return (data, include) => render(makeScope(data), escapeHtml, include ?? defaultInclude)
}
