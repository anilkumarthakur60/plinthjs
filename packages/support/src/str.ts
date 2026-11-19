/**
 * `Str` - string helpers, plus the fluent
 * {@link Stringable} returned by `Str.of()`.
 */

import {
  uuid as makeUuid,
  orderedUuid as makeOrderedUuid,
  ulid as makeUlid,
  isUuid as checkUuid,
  isUlid as checkUlid,
} from './unique-id'

/** Normalize a single needle or list of needles into a readonly list (avoids `Array.isArray` widening to `any[]`). */
function toNeedleList(needles: string | readonly string[]): readonly string[] {
  return typeof needles === 'string' ? [needles] : needles
}

/** Words whose plural equals the singular. */
const UNCOUNTABLE: ReadonlySet<string> = new Set([
  'sheep',
  'fish',
  'series',
  'species',
  'news',
  'data',
  'equipment',
  'information',
  'rice',
  'money',
])

/** Irregular singular to plural pairs (lowercase). */
const IRREGULAR_PLURALS: ReadonlyMap<string, string> = new Map([
  ['child', 'children'],
  ['person', 'people'],
  ['man', 'men'],
  ['woman', 'women'],
  ['tooth', 'teeth'],
  ['foot', 'feet'],
  ['mouse', 'mice'],
  ['goose', 'geese'],
  ['ox', 'oxen'],
])

const IRREGULAR_SINGULARS: ReadonlyMap<string, string> = new Map(
  [...IRREGULAR_PLURALS].map(([one, many]) => [many, one]),
)

/** Give `word` the same leading capitalisation as `like` (`Child` to `Children`). */
function matchCase(like: string, word: string): string {
  if (like === like.toUpperCase() && like.length > 1) return word.toUpperCase()
  const first = like.charAt(0)
  return first === first.toLowerCase() ? word : word.charAt(0).toUpperCase() + word.slice(1)
}

/** Core slug transform; `sep` is the already-resolved separator. */
function slugify(val: string, sep: string): string {
  return val
    .normalize('NFKD')
    .replaceAll(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, sep)
    .replaceAll(new RegExp(`^${sep}+|${sep}+$`, 'g'), '')
}

function splitWords(val: string): string[] {
  return (
    val
      // split camelCase / PascalCase boundaries
      .replaceAll(/([a-z\d])([A-Z])/g, '$1 $2')
      .replaceAll(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      // treat separators as spaces
      .replaceAll(/[\s_-]+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean)
  )
}

export const Str = {
  /** Begin a fluent string chain. */
  of(val: string): Stringable {
    return new Stringable(val)
  },

  camel(val: string): string {
    const words = splitWords(val)
    return words.map((w, i) => (i === 0 ? w.toLowerCase() : Str.ucfirst(w.toLowerCase()))).join('')
  },

  studly(val: string): string {
    return splitWords(val)
      .map((w) => Str.ucfirst(w.toLowerCase()))
      .join('')
  },

  snake(val: string, delimiter?: string): string {
    return splitWords(val)
      .map((w) => w.toLowerCase())
      .join(delimiter ?? '_')
  },

  kebab(val: string): string {
    return Str.snake(val, '-')
  },

  title(val: string): string {
    return splitWords(val)
      .map((w) => Str.ucfirst(w.toLowerCase()))
      .join(' ')
  },

  headline(val: string): string {
    return Str.title(val)
  },

  ucfirst(val: string): string {
    return val.length > 0 ? val[0]!.toUpperCase() + val.slice(1) : val
  },

  lcfirst(val: string): string {
    return val.length > 0 ? val[0]!.toLowerCase() + val.slice(1) : val
  },

  upper(val: string): string {
    return val.toUpperCase()
  },

  lower(val: string): string {
    return val.toLowerCase()
  },

  /** A URL-friendly slug. Non-ASCII is stripped after a best-effort accent fold. */
  slug(val: string, separator?: string): string {
    return slugify(val, separator ?? '-')
  },

  /** Truncate to `limit` characters, appending `end` if truncated. */
  limit(val: string, limit?: number, end?: string): string {
    const max = limit ?? 100
    if (val.length <= max) return val
    return val.slice(0, max).trimEnd() + (end ?? '...')
  },

  /** Limit to a number of words. */
  words(val: string, words?: number, end?: string): string {
    const max = words ?? 100
    const parts = val.split(/\s+/)
    if (parts.length <= max) return val
    return parts.slice(0, max).join(' ') + (end ?? '...')
  },

  contains(haystack: string, needles: string | readonly string[]): boolean {
    return toNeedleList(needles).some((n) => n !== '' && haystack.includes(n))
  },

  containsAll(haystack: string, needles: readonly string[]): boolean {
    return needles.every((n) => haystack.includes(n))
  },

  startsWith(haystack: string, needles: string | readonly string[]): boolean {
    return toNeedleList(needles).some((n) => haystack.startsWith(n))
  },

  endsWith(haystack: string, needles: string | readonly string[]): boolean {
    return toNeedleList(needles).some((n) => haystack.endsWith(n))
  },

  /** Everything before the first occurrence of `search` (or the whole string if absent). */
  before(subject: string, search: string): string {
    if (search === '') return subject
    const i = subject.indexOf(search)
    return i === -1 ? subject : subject.slice(0, i)
  },

  /** Everything after the first occurrence of `search` (or the whole string if absent). */
  after(subject: string, search: string): string {
    if (search === '') return subject
    const i = subject.indexOf(search)
    return i === -1 ? subject : subject.slice(i + search.length)
  },

  beforeLast(subject: string, search: string): string {
    if (search === '') return subject
    const i = subject.lastIndexOf(search)
    return i === -1 ? subject : subject.slice(0, i)
  },

  afterLast(subject: string, search: string): string {
    if (search === '') return subject
    const i = subject.lastIndexOf(search)
    return i === -1 ? subject : subject.slice(i + search.length)
  },

  /** The substring between the first `from` and the last `to`. */
  between(subject: string, from: string, to: string): string {
    if (from === '' || to === '') return subject
    return Str.beforeLast(Str.after(subject, from), to)
  },

  /** Ensure the string begins with `prefix` exactly once. */
  start(subject: string, prefix: string): string {
    return prefix + subject.replace(new RegExp(`^(?:${escapeRegExp(prefix)})+`), '')
  },

  /** Ensure the string ends with `cap` exactly once. */
  finish(subject: string, cap: string): string {
    return subject.replace(new RegExp(`(?:${escapeRegExp(cap)})+$`), '') + cap
  },

  /** Replace the first occurrence of `search` with `replace`. */
  replaceFirst(search: string, replace: string, subject: string): string {
    if (search === '') return subject
    const i = subject.indexOf(search)
    return i === -1 ? subject : subject.slice(0, i) + replace + subject.slice(i + search.length)
  },

  /** Replace the last occurrence of `search` with `replace`. */
  replaceLast(search: string, replace: string, subject: string): string {
    if (search === '') return subject
    const i = subject.lastIndexOf(search)
    return i === -1 ? subject : subject.slice(0, i) + replace + subject.slice(i + search.length)
  },

  /** Mask a portion of the string with `char` (negative `index` counts from the end). */
  mask(subject: string, char: string, index: number, length?: number): string {
    if (char === '') return subject
    const start = index < 0 ? Math.max(subject.length + index, 0) : index
    const end = length === undefined ? subject.length : start + length
    const masked = char[0]!.repeat(Math.max(0, Math.min(end, subject.length) - start))
    return subject.slice(0, start) + masked + subject.slice(Math.min(end, subject.length))
  },

  padLeft(subject: string, length: number, pad?: string): string {
    return subject.padStart(length, pad ?? ' ')
  },

  padRight(subject: string, length: number, pad?: string): string {
    return subject.padEnd(length, pad ?? ' ')
  },

  /** A random alphanumeric string of the given length. Pass an `rng` for deterministic tests. */
  random(length?: number, rng: () => number = Math.random): string {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    let out = ''
    for (let i = 0; i < (length ?? 16); i++) {
      out += alphabet[Math.floor(rng() * alphabet.length)] ?? ''
    }
    return out
  },

  /**
   * English pluralization: irregular nouns (child/children, person/people, ...) and uncountable
   * words (sheep, news, data, ...) come from a table; everything else follows the common suffix
   * rules (not a full inflector). The first letter's case is preserved.
   */
  plural(val: string, count?: number): string {
    if (count === 1) return val
    const lower = val.toLowerCase()
    if (UNCOUNTABLE.has(lower)) return val
    const irregular = IRREGULAR_PLURALS.get(lower)
    if (irregular !== undefined) return matchCase(val, irregular)
    for (const [singularWord, pluralWord] of IRREGULAR_PLURALS) {
      // Compound words keep the irregular tail (grandchild -> grandchildren).
      if (
        lower.endsWith(singularWord) &&
        singularWord.length >= 4 &&
        lower.length > singularWord.length
      ) {
        return val.slice(0, val.length - singularWord.length) + pluralWord
      }
    }
    if (/(s|x|z|ch|sh)$/i.test(val)) return `${val}es`
    if (/[^aeiou]y$/i.test(val)) return `${val.slice(0, -1)}ies`
    return `${val}s`
  },

  /** English singularization: the inverse of {@link Str.plural}, using the same irregular table. */
  singular(val: string): string {
    const lower = val.toLowerCase()
    if (UNCOUNTABLE.has(lower)) return val
    const irregular = IRREGULAR_SINGULARS.get(lower)
    if (irregular !== undefined) return matchCase(val, irregular)
    for (const [pluralWord, singularWord] of IRREGULAR_SINGULARS) {
      if (
        lower.endsWith(pluralWord) &&
        pluralWord.length >= 5 &&
        lower.length > pluralWord.length
      ) {
        return val.slice(0, val.length - pluralWord.length) + singularWord
      }
    }
    if (/ies$/i.test(val)) return `${val.slice(0, -3)}y`
    if (/(ses|xes|zes|ches|shes)$/i.test(val)) return val.slice(0, -2)
    if (/s$/i.test(val) && !/ss$/i.test(val)) return val.slice(0, -1)
    return val
  },

  // --- identifiers (delegate to ./unique-id) ------------------------------------------------------

  /** A random RFC 4122 version 4 UUID. */
  uuid(): string {
    return makeUuid()
  },

  /** A time-ordered, lexically sortable UUID (v7). */
  orderedUuid(): string {
    return makeOrderedUuid()
  },

  /** A Crockford-Base32 ULID. */
  ulid(): string {
    return makeUlid()
  },

  /** True when `value` is a string in canonical UUID form. */
  isUuid(value: unknown): boolean {
    return checkUuid(value)
  },

  /** True when `value` is a string in canonical ULID form. */
  isUlid(value: unknown): boolean {
    return checkUlid(value)
  },

  // --- pattern matching ---------------------------------------------------------------------------

  /**
   * Match `value` against a wildcard `pattern` (or list - any match wins). `*` matches any run of
   * characters; literal parts are escaped and the whole pattern is anchored. An empty pattern only
   * matches the empty string.
   */
  is(pattern: string | readonly string[], value: string): boolean {
    return toNeedleList(pattern).some((p) => {
      if (p === '') return value === ''
      const regex = new RegExp(
        `^${p
          .split('*')
          .map((part) => escapeRegExp(part))
          .join('.*')}$`,
        's',
      )
      return regex.test(value)
    })
  },

  /** True when any of the given regexes matches `value`. */
  isMatch(pattern: RegExp | readonly RegExp[], value: string): boolean {
    const patterns = pattern instanceof RegExp ? [pattern] : pattern
    return patterns.some((p) => p.test(value))
  },

  /** First capture group (or the whole match if there is none); `''` when nothing matches. */
  match(pattern: RegExp, subject: string): string {
    const result = pattern.exec(subject)
    if (result === null) return ''
    return result[1] ?? result[0]
  },

  /** Every match's first capture group (or whole match); the regex is forced global. */
  matchAll(pattern: RegExp, subject: string): string[] {
    const regex = pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`)
    const out: string[] = []
    for (const result of subject.matchAll(regex)) out.push(result[1] ?? result[0])
    return out
  },

  // --- casing / formatting ------------------------------------------------------------------------

  /** Uppercase the first letter of each whitespace-delimited word; leave the rest untouched. */
  ucwords(value: string): string {
    return value.replaceAll(/(^|\s)(\S)/g, (_, lead: string, ch: string) => lead + ch.toUpperCase())
  },

  /** Collapse all runs of whitespace to a single space and trim. */
  squish(value: string): string {
    return value.replaceAll(/\s+/g, ' ').trim()
  },

  /** Reverse by code points so surrogate pairs survive. */
  reverse(value: string): string {
    // eslint-disable-next-line unicorn/no-array-reverse -- in-place reverse of a throwaway copy; toReversed() needs ES2023, above target lib.
    return toCodePoints(value).reverse().join('')
  },

  /** strtr-style replacement: each key replaced by its value. */
  swap(map: Record<string, string>, subject: string): string {
    // Single left-to-right scan: at each position pick the longest matching key, so a shorter key
    // can never clobber part of a longer one and already-substituted text is never re-scanned.
    const keys = Object.keys(map).filter((k) => k !== '')
    let result = ''
    let i = 0
    while (i < subject.length) {
      let matched = ''
      for (const key of keys) {
        if (key.length > matched.length && subject.startsWith(key, i)) matched = key
      }
      if (matched === '') {
        result += subject[i]!
        i += 1
      } else {
        result += map[matched]!
        i += matched.length
      }
    }
    return result
  },

  // --- substrings ---------------------------------------------------------------------------------

  /** Multibyte-safe substring: negative `start` counts from the end; negative `length` trims from the end. */
  substr(value: string, start: number, length?: number): string {
    const chars = toCodePoints(value)
    const from = start < 0 ? Math.max(chars.length + start, 0) : start
    let end: number
    if (length === undefined) end = chars.length
    else if (length < 0) end = chars.length + length
    else end = from + length
    return chars.slice(from, Math.max(end, from)).join('')
  },

  /** Number of non-overlapping occurrences of `needle` in `haystack` (`''` needle → 0). */
  substrCount(haystack: string, needle: string): number {
    if (needle === '') return 0
    let count = 0
    let i = haystack.indexOf(needle)
    while (i !== -1) {
      count += 1
      i = haystack.indexOf(needle, i + needle.length)
    }
    return count
  },

  /** Replace the slice `[offset, offset+length)` with `replace`; negative `offset` counts from end. */
  substrReplace(value: string, replace: string, offset: number, length?: number): string {
    const from = offset < 0 ? Math.max(value.length + offset, 0) : Math.min(offset, value.length)
    let end: number
    if (length === undefined) end = value.length
    else if (length < 0) end = value.length + length
    else end = from + length
    return value.slice(0, from) + replace + value.slice(Math.max(end, from))
  },

  /** First `limit` characters; negative `limit` takes the last `|limit|` characters. */
  take(value: string, limit: number): string {
    const chars = toCodePoints(value)
    return (limit < 0 ? chars.slice(limit) : chars.slice(0, limit)).join('')
  },

  /** Character at `index` (negative counts from the end); `''` when out of range. */
  charAt(value: string, index: number): string {
    const chars = toCodePoints(value)
    const i = index < 0 ? chars.length + index : index
    return chars[i] ?? ''
  },

  /** Index of `needle` from `offset`, or `false` if absent. */
  position(haystack: string, needle: string, offset?: number): number | false {
    const i = haystack.indexOf(needle, offset ?? 0)
    return i === -1 ? false : i
  },

  // --- words --------------------------------------------------------------------------------------

  /** Count of whitespace-delimited non-empty words. */
  wordCount(value: string): number {
    const trimmed = value.trim()
    return trimmed === '' ? 0 : trimmed.split(/\s+/).length
  },

  /** Wrap each line so segments don't exceed `characters`; only split long words if `cutLongWords`. */
  wordWrap(value: string, characters?: number, breakStr?: string, cutLongWords?: boolean): string {
    return value
      .split('\n')
      .map((line) => wrapLine(line, characters ?? 75, breakStr ?? '\n', cutLongWords ?? false))
      .join('\n')
  },

  /**
   * A window of up to `radius` characters around `phrase` (case-insensitive), with `omission`
   * prefixed/suffixed when truncated. Returns `null` when a non-empty `phrase` is not found; an
   * empty `phrase` anchors at the start.
   */
  excerpt(
    text: string,
    phrase?: string,
    options?: { radius?: number; omission?: string },
  ): string | null {
    const radius = options?.radius ?? 100
    const omission = options?.omission ?? '...'
    const search = phrase ?? ''
    const index = search === '' ? 0 : text.toLowerCase().indexOf(search.toLowerCase())
    if (index === -1) return null
    const start = Math.max(index - radius, 0)
    const end = Math.min(index + search.length + radius, text.length)
    const prefix = start > 0 ? omission : ''
    const suffix = end < text.length ? omission : ''
    return prefix + text.slice(start, end) + suffix
  },

  // --- replace family -----------------------------------------------------------------------------

  /**
   * Replace `search` with `replace` in `subject`. With list `search`, each entry is replaced
   * (pairwise against a `replace` list, or all with a single `replace` string). Case-insensitive
   * matching builds a `gi` regex from the escaped needle.
   */
  replace(
    search: string | readonly string[],
    replace: string | readonly string[],
    subject: string,
    caseSensitive?: boolean,
  ): string {
    const searches = toNeedleList(search)
    let result = subject
    for (const [i, needle] of searches.entries()) {
      if (needle === '') continue
      const value = typeof replace === 'string' ? replace : (replace[i] ?? '')
      result =
        caseSensitive === false
          ? result.replaceAll(new RegExp(escapeRegExp(needle), 'gi'), value)
          : result.replaceAll(needle, value)
    }
    return result
  },

  /** Replace successive occurrences of `search` with successive `replace` entries; extras kept. */
  replaceArray(search: string, replace: readonly string[], subject: string): string {
    if (search === '') return subject
    let result = ''
    let rest = subject
    let i = 0
    let at = rest.indexOf(search)
    while (at !== -1 && i < replace.length) {
      result += rest.slice(0, at) + replace[i]!
      rest = rest.slice(at + search.length)
      i += 1
      at = rest.indexOf(search)
    }
    return result + rest
  },

  /** Replace `search` with `replace` only when `subject` starts with it. */
  replaceStart(search: string, replace: string, subject: string): string {
    if (search === '') return subject
    return subject.startsWith(search) ? replace + subject.slice(search.length) : subject
  },

  /** Replace `search` with `replace` only when `subject` ends with it. */
  replaceEnd(search: string, replace: string, subject: string): string {
    if (search === '') return subject
    return subject.endsWith(search) ? subject.slice(0, -search.length) + replace : subject
  },

  /** Remove all occurrences of `search` (string or list); case-insensitive when asked. */
  remove(search: string | readonly string[], subject: string, caseSensitive?: boolean): string {
    return Str.replace(search, '', subject, caseSensitive)
  },

  // --- chop / wrap / trim / dedupe ----------------------------------------------------------------

  /** Strip the first matching prefix once. */
  chopStart(subject: string, needle: string | readonly string[]): string {
    for (const n of toNeedleList(needle)) {
      if (n !== '' && subject.startsWith(n)) return subject.slice(n.length)
    }
    return subject
  },

  /** Strip the first matching suffix once. */
  chopEnd(subject: string, needle: string | readonly string[]): string {
    for (const n of toNeedleList(needle)) {
      if (n !== '' && subject.endsWith(n)) return subject.slice(0, -n.length)
    }
    return subject
  },

  /** Surround `value` with `before` and `after` (defaults to `before`). */
  wrap(value: string, before: string, after?: string): string {
    return before + value + (after ?? before)
  },

  /** Strip a surrounding `before`/`after` pair (defaults `after` to `before`) when present. */
  unwrap(value: string, before: string, after?: string): string {
    const close = after ?? before
    let result = value
    if (before !== '' && result.startsWith(before)) result = result.slice(before.length)
    if (close !== '' && result.endsWith(close)) result = result.slice(0, -close.length)
    return result
  },

  /** Trim from both ends: standard trim with no `charlist`, else strip those characters. */
  trim(value: string, charlist?: string): string {
    if (charlist === undefined) return value.trim()
    const cls = charClass(charlist)
    return value.replaceAll(new RegExp(`^[${cls}]+|[${cls}]+$`, 'g'), '')
  },

  /** Left-trim: standard with no `charlist`, else strip those characters from the start. */
  ltrim(value: string, charlist?: string): string {
    if (charlist === undefined) return value.trimStart()
    // Anchored single match, so `.replace` (not `.replaceAll`, which would require a global regex).
    return value.replace(new RegExp(`^[${charClass(charlist)}]+`), '')
  },

  /** Right-trim: standard with no `charlist`, else strip those characters from the end. */
  rtrim(value: string, charlist?: string): string {
    if (charlist === undefined) return value.trimEnd()
    // Anchored single match, so `.replace` (not `.replaceAll`, which would require a global regex).
    return value.replace(new RegExp(`[${charClass(charlist)}]+$`), '')
  },

  /** Collapse runs of `character` (default a space) to a single occurrence. */
  deduplicate(value: string, character?: string): string {
    if (character === '') return value
    const pattern = new RegExp(`(?:${escapeRegExp(character ?? ' ')})+`, 'g')
    return value.replaceAll(pattern, character ?? ' ')
  },

  // --- predicates / conversions -------------------------------------------------------------------

  /** Inverse of {@link contains}. */
  doesntContain(haystack: string, needles: string | readonly string[]): boolean {
    return !Str.contains(haystack, needles)
  },

  /** True when every character is in the ASCII range (code point ≤ 0x7f). */
  isAscii(value: string): boolean {
    for (const ch of value) {
      if (ch.codePointAt(0)! > 0x7f) return false
    }
    return true
  },

  /** True when `value` is a string that parses as JSON. */
  isJson(value: unknown): boolean {
    if (typeof value !== 'string') return false
    try {
      JSON.parse(value)
      return true
    } catch {
      return false
    }
  },

  /** True when `value` parses as a URL whose protocol (sans `:`) is in `protocols` if given. */
  isUrl(value: unknown, protocols?: readonly string[]): boolean {
    if (typeof value !== 'string') return false
    let parsed: URL
    try {
      parsed = new URL(value)
    } catch {
      return false
    }
    if (protocols === undefined) return true
    return protocols.includes(parsed.protocol.replace(/:$/, ''))
  },

  /** Best-effort transliteration to ASCII: fold accents, then drop remaining non-ASCII. */
  ascii(value: string): string {
    const folded = value.normalize('NFKD').replaceAll(/[̀-ͯ]/g, '')
    let out = ''
    for (const ch of folded) {
      if (ch.codePointAt(0)! <= 0x7f) out += ch
    }
    return out
  },

  /** Base64-encode a UTF-8 string. */
  toBase64(value: string): string {
    return globalThis.Buffer.from(value, 'utf8').toString('base64')
  },

  /** Decode a base64 string back to UTF-8. */
  fromBase64(value: string): string {
    return globalThis.Buffer.from(value, 'base64').toString('utf8')
  },

  /** Keep only the digit characters. */
  numbers(value: string): string {
    return value.replaceAll(/\D+/g, '')
  },

  // --- pluralization ------------------------------------------------------------------------------

  /** Pluralize the trailing word of a studly/PascalCase string, preserving casing. */
  pluralStudly(value: string, count?: number): string {
    const match = /(.*?)([A-Z]?[a-z]+|[A-Z]+)$/.exec(value)
    if (match === null) return value
    const head = match[1] ?? ''
    const tail = match[2] ?? ''
    return head + Str.plural(tail, count)
  },
} as const

function escapeRegExp(val: string): string {
  return val.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

/** Split a string into an array of code points (so surrogate pairs stay intact). */
function toCodePoints(val: string): string[] {
  // String spread iterates by code point, which is exactly the surrogate-safe behaviour we want here.
  // eslint-disable-next-line @typescript-eslint/no-misused-spread -- intentional code-point iteration
  return [...val]
}

/** Build a (escaped) character-class body from each character of `charlist`, for trim regexes. */
function charClass(charlist: string): string {
  return Array.from(charlist, (ch) => escapeRegExp(ch)).join('')
}

/** Word-wrap a single line (no embedded newlines) used by {@link Str.wordWrap}. */
function wrapLine(line: string, width: number, brk: string, cut: boolean): string {
  const words = line.split(' ')
  let result = ''
  let current = ''
  for (const word of words) {
    let piece = word
    // Hard-break a word that is itself longer than the line width.
    while (cut && piece.length > width) {
      if (current !== '') {
        result += current + brk
        current = ''
      }
      result += piece.slice(0, width) + brk
      piece = piece.slice(width)
    }
    if (current === '') {
      current = piece
    } else if (current.length + 1 + piece.length > width) {
      result += current + brk
      current = piece
    } else {
      current += ` ${piece}`
    }
  }
  return result + current
}

/** Fluent string wrapper returned by {@link Str.of}. Each method returns a new `Stringable`. */
export class Stringable {
  constructor(private readonly val: string) {}

  toString(): string {
    return this.val
  }

  /** Unwrap to the raw string. */
  get value(): string {
    return this.val
  }

  private wrap(val: string): Stringable {
    return new Stringable(val)
  }

  camel(): Stringable {
    return this.wrap(Str.camel(this.val))
  }
  studly(): Stringable {
    return this.wrap(Str.studly(this.val))
  }
  snake(delimiter?: string): Stringable {
    return this.wrap(Str.snake(this.val, delimiter))
  }
  kebab(): Stringable {
    return this.wrap(Str.kebab(this.val))
  }
  title(): Stringable {
    return this.wrap(Str.title(this.val))
  }
  upper(): Stringable {
    return this.wrap(Str.upper(this.val))
  }
  lower(): Stringable {
    return this.wrap(Str.lower(this.val))
  }
  ucfirst(): Stringable {
    return this.wrap(Str.ucfirst(this.val))
  }
  slug(separator?: string): Stringable {
    return this.wrap(Str.slug(this.val, separator))
  }
  limit(limit?: number, end?: string): Stringable {
    return this.wrap(Str.limit(this.val, limit, end))
  }
  before(search: string): Stringable {
    return this.wrap(Str.before(this.val, search))
  }
  after(search: string): Stringable {
    return this.wrap(Str.after(this.val, search))
  }
  start(prefix: string): Stringable {
    return this.wrap(Str.start(this.val, prefix))
  }
  finish(cap: string): Stringable {
    return this.wrap(Str.finish(this.val, cap))
  }
  append(...parts: string[]): Stringable {
    return this.wrap(this.val + parts.join(''))
  }
  prepend(...parts: string[]): Stringable {
    return this.wrap(parts.join('') + this.val)
  }
  replace(search: string | RegExp, replace: string): Stringable {
    return this.wrap(this.val.replace(search, replace))
  }
  trim(chars?: string): Stringable {
    return this.wrap(
      chars
        ? this.val.replaceAll(new RegExp(`^[${chars}]+|[${chars}]+$`, 'g'), '')
        : this.val.trim(),
    )
  }
  contains(needles: string | readonly string[]): boolean {
    return Str.contains(this.val, needles)
  }
  isEmpty(): boolean {
    return this.val.length === 0
  }
  isNotEmpty(): boolean {
    return this.val.length > 0
  }
  /** Run a callback with this instance and return the result (Tappable-style escape hatch). */
  pipe<T>(fn: (s: Stringable) => T): T {
    return fn(this)
  }
  /** Conditionally apply a transform. */
  when(condition: unknown, then: (s: Stringable) => Stringable): Stringable {
    return condition ? then(this) : this
  }

  ucwords(): Stringable {
    return this.wrap(Str.ucwords(this.val))
  }
  squish(): Stringable {
    return this.wrap(Str.squish(this.val))
  }
  reverse(): Stringable {
    return this.wrap(Str.reverse(this.val))
  }
  substr(start: number, length?: number): Stringable {
    // eslint-disable-next-line unicorn/prefer-string-slice -- Str.substr is our conventional method, not String#substr.
    return this.wrap(Str.substr(this.val, start, length))
  }
  take(limit: number): Stringable {
    return this.wrap(Str.take(this.val, limit))
  }
  wrapWith(before: string, after?: string): Stringable {
    return this.wrap(Str.wrap(this.val, before, after))
  }
  unwrap(before: string, after?: string): Stringable {
    return this.wrap(Str.unwrap(this.val, before, after))
  }
  ltrim(charlist?: string): Stringable {
    return this.wrap(Str.ltrim(this.val, charlist))
  }
  rtrim(charlist?: string): Stringable {
    return this.wrap(Str.rtrim(this.val, charlist))
  }
  deduplicate(character?: string): Stringable {
    return this.wrap(Str.deduplicate(this.val, character))
  }
  replaceStart(search: string, replace: string): Stringable {
    return this.wrap(Str.replaceStart(search, replace, this.val))
  }
  replaceEnd(search: string, replace: string): Stringable {
    return this.wrap(Str.replaceEnd(search, replace, this.val))
  }
  swap(map: Record<string, string>): Stringable {
    return this.wrap(Str.swap(map, this.val))
  }
  ascii(): Stringable {
    return this.wrap(Str.ascii(this.val))
  }
  toBase64(): Stringable {
    return this.wrap(Str.toBase64(this.val))
  }
  fromBase64(): Stringable {
    return this.wrap(Str.fromBase64(this.val))
  }
  numbers(): Stringable {
    return this.wrap(Str.numbers(this.val))
  }
  isMatch(pattern: RegExp | readonly RegExp[]): boolean {
    return Str.isMatch(pattern, this.val)
  }
  isAscii(): boolean {
    return Str.isAscii(this.val)
  }
  isJson(): boolean {
    return Str.isJson(this.val)
  }
  isUrl(): boolean {
    return Str.isUrl(this.val)
  }
  wordCount(): number {
    return Str.wordCount(this.val)
  }
  substrCount(needle: string): number {
    return Str.substrCount(this.val, needle)
  }
  position(needle: string, offset?: number): number | false {
    return Str.position(this.val, needle, offset)
  }
  doesntContain(needles: string | readonly string[]): boolean {
    return Str.doesntContain(this.val, needles)
  }
}
