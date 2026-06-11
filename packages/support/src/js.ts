/**
 * `Js` — convert data to an HTML-safe JavaScript expression, mirroring Laravel's
 * `Illuminate\Support\Js`. The HTML-significant characters (`<`, `>`, `&`, `"`, `'`) are emitted
 * as `\uXXXX` escapes (PHP's `JSON_HEX_*` flags), so the result is safe to embed in `<script>`
 * blocks and HTML attributes; strings become single-quoted literals and objects/arrays become
 * `JSON.parse('...')` expressions, exactly like Laravel. `undefined` is encoded as `null`.
 */

/** A literal backslash, kept out of string-escape syntax entirely. */
const BACKSLASH = String.fromCodePoint(92)

/** Build a JavaScript `\uXXXX` escape sequence for the given hex code. */
function unicodeEscape(hex: string): string {
  return `${BACKSLASH}u${hex}`
}

/**
 * The `JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_AMP | JSON_HEX_QUOT` substitutions: in-string
 * quotes (JSON's backslash-quote form), `<`, `>`, `&`, `'`, plus the two JS line separators
 * (U+2028/U+2029), each replaced by its `\uXXXX` escape.
 */
const ESCAPES: readonly [search: string, replacement: string][] = [
  [`${BACKSLASH}"`, unicodeEscape('0022')],
  ['<', unicodeEscape('003C')],
  ['>', unicodeEscape('003E')],
  ['&', unicodeEscape('0026')],
  ["'", unicodeEscape('0027')],
  [String.fromCodePoint(8232), unicodeEscape('2028')],
  [String.fromCodePoint(8233), unicodeEscape('2029')],
]

/** Apply the HTML-safe escapes to a JSON text. */
function escapeSequences(json: string): string {
  let out = json
  for (const [search, replacement] of ESCAPES) {
    out = out.replaceAll(search, replacement)
  }
  return out
}

/** JSON-encode `data` with the HTML-safe escapes; `undefined` (top-level or nested) becomes `null`. */
function encode(data: unknown): string {
  const json = JSON.stringify(data ?? null, (_key, val: unknown) => val ?? null)
  return escapeSequences(json)
}

/** Wrap an encoded JSON document in a `JSON.parse('...')` expression when needed. */
function convertJsonToJavaScriptExpression(json: string): string {
  if (json === '[]' || json === '{}') return json

  if (json.startsWith('"') || json.startsWith('{') || json.startsWith('[')) {
    const literal = escapeSequences(JSON.stringify(json)).slice(1, -1)
    return `JSON.parse('${literal}')`
  }

  return json
}

export class Js {
  /** The JavaScript expression. */
  private readonly js: string

  private constructor(js: string) {
    this.js = js
  }

  /** Create a new HTML-safe JavaScript expression from the given data (Laravel's `Js::from`). */
  static from(data?: unknown): Js {
    if (data instanceof Js) return new Js(data.toString())

    const json = encode(data)

    const expression =
      typeof data === 'string' ? `'${json.slice(1, -1)}'` : convertJsonToJavaScriptExpression(json)

    return new Js(expression)
  }

  /** The expression, ready for interpolation into HTML. */
  get html(): string {
    return this.js
  }

  /** Alias of {@link html} (Laravel's `Htmlable::toHtml`). */
  toHtml(): string {
    return this.js
  }

  /** The string representation of the expression. */
  toString(): string {
    return this.js
  }
}
