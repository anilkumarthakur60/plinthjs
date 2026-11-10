/**
 * Translation loaders — the Laravel `Illuminate\Translation\LoaderInterface` / `FileLoader`
 * equivalent. A {@link Loader} is the seam the {@link Translator} consults on a cache-miss: given a
 * `locale`, a `group`, and an optional `namespace`, it returns the message bag for that slice (or
 * `undefined` when nothing is on disk). The {@link FileLoader} reads those slices from disk via
 * `node:fs`, mirroring Laravel's three file conventions:
 *
 * - **Grouped files** — `<dir>/<locale>/<group>.json` resolve under the default app namespace
 *   (`'*'`), so `auth.failed` reads `<dir>/en/auth.json` and walks to `failed`.
 * - **Namespaced (vendor) files** — `<path>/<locale>/<group>.json` for a registered namespace,
 *   resolving `package::group.key`.
 * - **JSON (string-key) files** — `<path>/<locale>.json`, a flat map whose keys are the source
 *   sentences. Loaded under the reserved group/namespace `'*'`.
 *
 * Reads are synchronous so the {@link Translator}'s `get`/`choice` stay synchronous; disk is only
 * touched on an explicit load (a cache-miss), never scanned eagerly.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { isPlainObject } from '@plinthjs/support'

import type { MessageBag } from './translator'

/** The reserved namespace and group Laravel uses for flat JSON (string-key) translation files. */
export const JSON_GROUP = '*'

/**
 * A translation loader — the seam the {@link Translator} consults on a cache-miss. Implementations
 * resolve a `locale`/`group`/`namespace` triple to a nested message bag, returning `undefined` when
 * the slice does not exist. The reserved group {@link JSON_GROUP} (`'*'`) requests the flat JSON
 * string-key bag for a locale.
 */
export interface Loader {
  /**
   * Load the messages for `locale` within `group`, optionally scoped to `namespace`. Returns a
   * nested bag (or, for the {@link JSON_GROUP} request, a flat string-key bag shaped as one), or
   * `undefined` when no such slice exists.
   */
  load(locale: string, group: string, namespace?: string): MessageBag | undefined
}

/** Options for a {@link FileLoader} — the base directory holding the app's grouped translations. */
export interface FileLoaderOptions {
  /**
   * The base directory holding the default-namespace grouped files (`<directory>/<locale>/…`) and,
   * unless overridden, the JSON files (`<directory>/<locale>.json`). Optional: a loader may be
   * constructed empty and fed solely via {@link FileLoader.addNamespace} / addJsonPath.
   */
  directory?: string
}

/**
 * A {@link Loader} backed by the filesystem — the Laravel `FileLoader` equivalent. Reads grouped
 * files from a base directory, namespaced files from per-namespace paths, and flat JSON files from
 * one or more JSON paths, all via synchronous `node:fs`.
 */
export class FileLoader implements Loader {
  private readonly directory: string | undefined
  private readonly namespaces = new Map<string, string>()
  private readonly jsonPaths: string[] = []

  /**
   * @param options The base `directory` for grouped/JSON files. May be omitted to build a loader
   *   driven entirely by {@link FileLoader.addNamespace} / {@link FileLoader.addJsonPath}.
   */
  constructor(options?: FileLoaderOptions) {
    this.directory = options?.directory
    if (this.directory !== undefined) this.jsonPaths.push(this.directory)
  }

  /**
   * Register a vendor `namespace` served from `directory` — the `FileLoader::addNamespace()`
   * equivalent. Files resolve as `<directory>/<locale>/<group>.json` for `namespace::group.key`.
   */
  addNamespace(namespace: string, directory: string): this {
    this.namespaces.set(namespace, directory)
    return this
  }

  /**
   * Register a `directory` holding flat JSON (string-key) files (`<directory>/<locale>.json`) — the
   * `FileLoader::addJsonPath()` equivalent. Multiple paths are consulted in registration order and
   * merged, with later paths overriding earlier ones for the same key.
   */
  addJsonPath(directory: string): this {
    this.jsonPaths.push(directory)
    return this
  }

  /**
   * Load the messages for `locale`/`group`/`namespace` from disk. The reserved group
   * {@link JSON_GROUP} loads the merged flat JSON bag; a `namespace` loads from its registered
   * path; otherwise the default-namespace grouped file under the base directory is read.
   */
  load(locale: string, group: string, namespace?: string): MessageBag | undefined {
    if (group === JSON_GROUP) return this.loadJson(locale)
    if (namespace !== undefined && namespace !== JSON_GROUP) {
      return this.loadNamespaced(locale, group, namespace)
    }
    if (this.directory === undefined) return undefined
    return readBag(path.join(this.directory, locale, `${group}.json`))
  }

  /** Read a namespaced group file (`<nsPath>/<locale>/<group>.json`) for a registered namespace. */
  private loadNamespaced(locale: string, group: string, namespace: string): MessageBag | undefined {
    const root = this.namespaces.get(namespace)
    if (root === undefined) return undefined
    return readBag(path.join(root, locale, `${group}.json`))
  }

  /** Merge every registered JSON path's `<path>/<locale>.json` into one flat string-key bag. */
  private loadJson(locale: string): MessageBag | undefined {
    let merged: MessageBag | undefined
    for (const root of this.jsonPaths) {
      const bag = readBag(path.join(root, `${locale}.json`))
      if (bag) merged = { ...merged, ...bag }
    }
    return merged
  }
}

/**
 * Read and parse a JSON translation file at `file`, returning its bag, or `undefined` when the file
 * is absent or does not parse to a plain object. Existence is checked first so a missing file is a
 * quiet cache-miss rather than a thrown error.
 */
function readBag(file: string): MessageBag | undefined {
  if (!existsSync(file)) return undefined
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  return isPlainObject(parsed) ? (parsed as MessageBag) : undefined
}
