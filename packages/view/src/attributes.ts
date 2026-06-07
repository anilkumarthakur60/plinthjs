/**
 * `AttributeBag` — the component `$attributes` object (the Laravel
 * `Illuminate\View\ComponentAttributeBag`). A component receives every attribute the caller passed
 * but did not declare as a prop in this bag, then spreads/merges it onto its root element:
 * `<div {{ attributes.merge({ class: 'p-4' }) }}>`. It renders to a string of HTML-escaped
 * `key="value"` pairs; `merge` supplies defaults (appending `class`/`style`), and `class` folds a
 * conditional class set into the bag's `class`.
 */
import { classString, escapeHtml } from './compiler'

import type { ConditionalClasses } from './compiler'

/** A single attribute value: a string/number/boolean, or nullish to omit the attribute. */
export type AttributeValue = string | number | boolean | null | undefined

/** Join two class strings, dropping blanks and collapsing the separating space. */
function joinClasses(first: string, second: string): string {
  return [first, second].filter((part) => part !== '').join(' ')
}

/** Join two style strings, ensuring the first half ends in a separating `; `. */
function joinStyles(first: string, second: string): string {
  if (first === '') return second
  if (second === '') return first
  return `${first.endsWith(';') ? first : `${first};`} ${second}`
}

/** Coerce a stored attribute value to its string form (nullish becomes the empty string). */
function asText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString()
  }
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JSON.stringify returns undefined for symbols/functions despite its string type
  return JSON.stringify(value) ?? ''
}

export class AttributeBag {
  private readonly items: Record<string, unknown>

  constructor(attributes: Record<string, unknown> = {}) {
    this.items = { ...attributes }
  }

  /** Get a single attribute's value, or `fallback` when it is absent. */
  get(key: string, fallback?: unknown): unknown {
    return key in this.items ? this.items[key] : fallback
  }

  /** Whether an attribute is present in the bag. */
  has(key: string): boolean {
    return key in this.items
  }

  /** The raw attributes as a plain object (a copy). */
  all(): Record<string, unknown> {
    return { ...this.items }
  }

  /**
   * Merge `defaults` under the bag's own attributes (the Laravel `merge`): the caller's attributes
   * win, except `class`/`style`, where the default is *prepended* to the caller's value. Returns a
   * new bag, leaving this one untouched.
   */
  merge(defaults: Record<string, AttributeValue> = {}): AttributeBag {
    const merged: Record<string, unknown> = { ...defaults }
    for (const [key, value] of Object.entries(this.items)) {
      if (key === 'class') {
        merged[key] = joinClasses(asText(defaults[key]), asText(value))
      } else if (key === 'style') {
        merged[key] = joinStyles(asText(defaults[key]), asText(value))
      } else {
        merged[key] = value
      }
    }
    return new AttributeBag(merged)
  }

  /** Fold a conditional class set (see `@class`) into the bag's `class`. Returns a new bag. */
  class(classes: ConditionalClasses): AttributeBag {
    return this.merge({ class: classString(classes) })
  }

  /** A new bag containing only the given keys. */
  only(...keys: string[]): AttributeBag {
    const picked: Record<string, unknown> = {}
    for (const key of keys) if (key in this.items) picked[key] = this.items[key]
    return new AttributeBag(picked)
  }

  /** A new bag with the given keys removed. */
  except(...keys: string[]): AttributeBag {
    const remaining: Record<string, unknown> = {}
    const drop = new Set(keys)
    for (const [key, value] of Object.entries(this.items)) {
      if (!drop.has(key)) remaining[key] = value
    }
    return new AttributeBag(remaining)
  }

  /** Render the bag as HTML-escaped `key="value"` pairs (a leading space when non-empty). */
  toString(): string {
    const parts: string[] = []
    for (const [key, value] of Object.entries(this.items)) {
      if (value === null || value === undefined || value === false) continue
      if (value === true) {
        parts.push(escapeHtml(key))
      } else {
        parts.push(`${escapeHtml(key)}="${escapeHtml(value)}"`)
      }
    }
    return parts.length > 0 ? ` ${parts.join(' ')}` : ''
  }

  /** Coerce to safe HTML so `{{ attributes }}` emits the rendered pairs raw. */
  toHtml(): string {
    return this.toString()
  }
}
