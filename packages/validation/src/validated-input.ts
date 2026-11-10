/**
 * `ValidatedInput` — the `Illuminate\Support\ValidatedInput` equivalent returned by
 * `Validator.safe()`. Wraps the validated data and offers `all()`/`only()`/`except()`/`merge()`
 * with dot-path support. Implemented locally (not imported from `@plinthjs/support`) to keep the
 * validation package decoupled.
 */

import { dataGet } from '@plinthjs/support'

export class ValidatedInput {
  constructor(private readonly data: Record<string, unknown>) {}

  /** Every validated value — `$validated->all()`. */
  all(): Record<string, unknown> {
    return { ...this.data }
  }

  /** Only the given (dot-path) keys — `$validated->only('name', 'profile.age')`. */
  only(...keys: (string | readonly string[])[]): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const key of keys.flat()) {
      const sentinel = Symbol('missing')
      const value = dataGet(this.data, key, () => sentinel)
      if (value !== sentinel) {
        setPath(out, key, value)
      }
    }
    return out
  }

  /** Everything except the given (dot-path) keys — `$validated->except('password')`. */
  except(...keys: (string | readonly string[])[]): Record<string, unknown> {
    const out = structuredClone(this.data)
    for (const key of keys.flat()) {
      unsetPath(out, key)
    }
    return out
  }

  /** The validated data merged with `items` (items win) — `$validated->merge([...])`. */
  merge(items: Record<string, unknown>): Record<string, unknown> {
    return { ...this.data, ...items }
  }
}

/** Set a value at a dot-path, building intermediate objects/arrays as needed. */
function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.')
  let node: Record<string, unknown> | unknown[] = target
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!
    const childIsIndex = /^\d+$/.test(parts[i + 1]!)
    let child = readNode(node, key)
    if (childIsIndex ? !Array.isArray(child) : !isObjectNode(child)) {
      child = childIsIndex ? [] : {}
      writeNode(node, key, child)
    }
    node = child as Record<string, unknown> | unknown[]
  }
  writeNode(node, parts.at(-1)!, value)
}

/** Delete the value at a dot-path, leaving the rest of the tree intact. */
function unsetPath(target: Record<string, unknown>, path: string): void {
  const parts = path.split('.')
  let node: unknown = target
  for (let i = 0; i < parts.length - 1; i++) {
    if (!isObjectNode(node) && !Array.isArray(node)) return
    node = readNode(node, parts[i]!)
  }
  const last = parts.at(-1)!
  if (Array.isArray(node)) {
    node.splice(Number(last), 1)
  } else if (isObjectNode(node)) {
    // Dynamic delete is the point here: pruning a dot-path key from a plain record.
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete node[last]
  }
}

/** Read a child of an object/array node by string key (numeric index for arrays). */
function readNode(node: Record<string, unknown> | unknown[], key: string): unknown {
  return Array.isArray(node) ? node[Number(key)] : node[key]
}

/** Write a child of an object/array node by string key (numeric index for arrays). */
function writeNode(node: Record<string, unknown> | unknown[], key: string, value: unknown): void {
  if (Array.isArray(node)) node[Number(key)] = value
  else node[key] = value
}

/** Whether a value is a plain (non-array) object node. */
function isObjectNode(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
