/**
 * Wildcard path expansion shared by the {@link Validator} and the rule registry — the
 * `Illuminate\Validation\ValidationData` equivalent. A rule path like `items.*.name` is expanded
 * against the actual data into the concrete element paths (`items.0.name`, `items.1.name`, …),
 * remembering which indices each `*` matched so dependent-rule parameters can be re-anchored to
 * the same array branch (Laravel's `replaceAsterisksInParameters`).
 */

import { dataGet } from '@plinthjs/support'

/** One concrete expansion of a wildcard pattern: the resolved path and the indices each `*` took. */
export interface WildcardExpansion {
  /** The concrete dot-path (`items.2.name`). */
  path: string
  /** The array index each `*` segment resolved to, in order (`[2]`). */
  indices: number[]
}

/**
 * Expand a wildcard rule path (`items.*.name`) into the concrete element paths present in `data`,
 * carrying the matched indices. A pattern without `*` yields itself with no indices.
 */
export function expandWildcards(data: unknown, pattern: string): WildcardExpansion[] {
  let expansions: WildcardExpansion[] = [{ path: '', indices: [] }]
  for (const segment of pattern.split('.')) {
    const next: WildcardExpansion[] = []
    for (const { path, indices } of expansions) {
      if (segment === '*') {
        const collection = path === '' ? data : dataGet(data, path)
        if (Array.isArray(collection)) {
          for (const [index] of collection.entries()) {
            next.push({
              path: path === '' ? String(index) : `${path}.${String(index)}`,
              indices: [...indices, index],
            })
          }
        }
      } else {
        next.push({ path: path === '' ? segment : `${path}.${segment}`, indices })
      }
    }
    expansions = next
  }
  return expansions
}

/**
 * Re-anchor a dependent-rule parameter into the wildcard branch being validated: each `*` segment
 * is replaced (in order) by the matched index — `items.*.price` with indices `[2]` becomes
 * `items.2.price`. Mirrors Laravel's `Validator::replaceAsterisksInParameters()`.
 */
export function substituteIndices(parameter: string, indices: number[]): string {
  if (indices.length === 0 || !parameter.includes('*')) return parameter
  let cursor = 0
  return parameter
    .split('.')
    .map((segment) => {
      if (segment === '*' && cursor < indices.length) {
        const index = indices[cursor]!
        cursor += 1
        return String(index)
      }
      return segment
    })
    .join('.')
}
