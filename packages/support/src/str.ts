/**
 * `Str` — string helpers, the Laravel `Illuminate\Support\Str` equivalent, plus the fluent
 * {@link Stringable} returned by `Str.of()`.
 */

/** Normalize a single needle or list of needles into a readonly list (avoids `Array.isArray` widening to `any[]`). */
function toNeedleList(needles: string | readonly string[]): readonly string[] {
  return typeof needles === 'string' ? [needles] : needles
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

  /** Naive English pluralization (handles the common rules; not a full inflector). */
  plural(val: string, count?: number): string {
    if (count === 1) return val
    if (/(s|x|z|ch|sh)$/i.test(val)) return `${val}es`
    if (/[^aeiou]y$/i.test(val)) return `${val.slice(0, -1)}ies`
    return `${val}s`
  },

  /** Naive English singularization (inverse of {@link plural}'s common cases). */
  singular(val: string): string {
    if (/ies$/i.test(val)) return `${val.slice(0, -3)}y`
    if (/(ses|xes|zes|ches|shes)$/i.test(val)) return val.slice(0, -2)
    if (/s$/i.test(val) && !/ss$/i.test(val)) return val.slice(0, -1)
    return val
  },
} as const

function escapeRegExp(val: string): string {
  return val.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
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
}
