/**
 * `MemoryDisk` — the in-memory `Illuminate\Filesystem` driver equivalent, plus the `./disk` public
 * entry point that re-exports the shared {@link Disk} contract and path primitives. Files live in a
 * `Map` keyed by normalized relative path; directories and modification times are tracked in
 * sibling maps so empty directories and `lastModified` work without a backing filesystem.
 */
import { FileNotFoundError, normalizeKey, PathTraversalError } from './paths'
import { ScopedDisk } from './scoped-disk'

import type { Disk } from './contract'

// Re-export the contract and shared path primitives so `./disk` stays their public entry point.
export type { Disk } from './contract'
export { FileNotFoundError, normalizeKey, normalizeSegments, PathTraversalError } from './paths'

/**
 * `MemoryDisk` — the in-memory `Illuminate\Filesystem` driver equivalent. Files live in a `Map`
 * keyed by normalized relative path; directories live in a separate `Set` so empty directories
 * (and the implicit parents of every file) are tracked explicitly. Purely in-process and
 * non-persistent, it is the deterministic workhorse for tests and ephemeral use.
 */
export class MemoryDisk implements Disk {
  /** Normalized file key -> contents. */
  private readonly fileMap = new Map<string, string>()
  /** Normalized file key -> last-modified Unix timestamp (ms), stamped on every write. */
  private readonly mtimeMap = new Map<string, number>()
  /** Normalized directory keys that exist (the root `''` is always implied). */
  private readonly dirSet = new Set<string>()

  /** Resolve+guard a path to its normalized key, throwing on traversal. */
  private key(path: string): string {
    const key = normalizeKey(path)
    if (key === null) throw new PathTraversalError(path)
    return key
  }

  /** Register `key`'s ancestor directories (e.g. `a/b/c` -> `a`, `a/b`). */
  private ensureParents(key: string): void {
    const parts = key.split('/')
    let prefix = ''
    for (let i = 0; i < parts.length - 1; i++) {
      prefix = prefix === '' ? parts[i]! : `${prefix}/${parts[i]!}`
      this.dirSet.add(prefix)
    }
  }

  /** {@inheritDoc Disk.get} */
  async get(path: string): Promise<string> {
    const key = this.key(path)
    const contents = this.fileMap.get(key)
    if (contents === undefined) throw new FileNotFoundError(path)
    return contents
  }

  /** {@inheritDoc Disk.put} */
  async put(path: string, contents: string): Promise<boolean> {
    const key = this.key(path)
    if (key === '') throw new FileNotFoundError(path)
    this.ensureParents(key)
    this.fileMap.set(key, contents)
    this.mtimeMap.set(key, Date.now())
    return true
  }

  /** {@inheritDoc Disk.exists} */
  async exists(path: string): Promise<boolean> {
    const key = this.key(path)
    if (key === '') return true
    return this.fileMap.has(key) || this.dirSet.has(key)
  }

  /** {@inheritDoc Disk.missing} */
  async missing(path: string): Promise<boolean> {
    return !(await this.exists(path))
  }

  /** {@inheritDoc Disk.delete} */
  async delete(path: string): Promise<boolean> {
    const key = this.key(path)
    this.mtimeMap.delete(key)
    return this.fileMap.delete(key)
  }

  /** {@inheritDoc Disk.copy} */
  async copy(from: string, to: string): Promise<boolean> {
    const contents = await this.get(from)
    return this.put(to, contents)
  }

  /** {@inheritDoc Disk.move} */
  async move(from: string, to: string): Promise<boolean> {
    const contents = await this.get(from)
    await this.put(to, contents)
    await this.delete(from)
    return true
  }

  /** {@inheritDoc Disk.size} */
  async size(path: string): Promise<number> {
    const contents = await this.get(path)
    return Buffer.byteLength(contents, 'utf8')
  }

  /** {@inheritDoc Disk.lastModified} */
  async lastModified(path: string): Promise<number> {
    const key = this.key(path)
    const mtime = this.mtimeMap.get(key)
    if (mtime === undefined) throw new FileNotFoundError(path)
    return mtime
  }

  /** {@inheritDoc Disk.append} */
  async append(path: string, data: string): Promise<boolean> {
    const key = this.key(path)
    const existing = this.fileMap.get(key) ?? ''
    return this.put(path, existing + data)
  }

  /** {@inheritDoc Disk.prepend} */
  async prepend(path: string, data: string): Promise<boolean> {
    const key = this.key(path)
    const existing = this.fileMap.get(key) ?? ''
    return this.put(path, data + existing)
  }

  /** {@inheritDoc Disk.files} */
  async files(dir = ''): Promise<string[]> {
    return this.listFiles(dir, false)
  }

  /** {@inheritDoc Disk.allFiles} */
  async allFiles(dir = ''): Promise<string[]> {
    return this.listFiles(dir, true)
  }

  /** {@inheritDoc Disk.directories} */
  async directories(dir = ''): Promise<string[]> {
    const prefix = this.key(dir)
    const base = prefix === '' ? '' : `${prefix}/`
    const depth = base === '' ? 0 : base.split('/').length - 1
    const out = new Set<string>()
    for (const candidate of this.dirSet) {
      if (base !== '' && !candidate.startsWith(base)) continue
      const segments = candidate.split('/')
      // A direct child directory has exactly one extra segment beyond the base.
      if (segments.length === depth + 1) out.add(candidate)
    }
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; spread already produces a fresh array
    return [...out].sort()
  }

  /** {@inheritDoc Disk.makeDirectory} */
  async makeDirectory(dir: string): Promise<boolean> {
    const key = this.key(dir)
    if (key === '') return true
    this.ensureParents(`${key}/x`)
    this.dirSet.add(key)
    return true
  }

  /** {@inheritDoc Disk.deleteDirectory} */
  async deleteDirectory(dir: string): Promise<boolean> {
    const key = this.key(dir)
    const prefix = key === '' ? '' : `${key}/`
    for (const fileKey of this.fileMap.keys()) {
      if (fileKey === key || fileKey.startsWith(prefix)) {
        this.fileMap.delete(fileKey)
        this.mtimeMap.delete(fileKey)
      }
    }
    for (const dirKey of this.dirSet) {
      if (dirKey === key || dirKey.startsWith(prefix)) this.dirSet.delete(dirKey)
    }
    return true
  }

  /** {@inheritDoc Disk.path} */
  path(p: string): string {
    const key = normalizeKey(p)
    if (key === null) throw new PathTraversalError(p)
    return `/${key}`
  }

  /** {@inheritDoc Disk.scope} */
  scope(prefix: string): Disk {
    return new ScopedDisk(this, prefix)
  }

  /** Shared lister for {@link MemoryDisk.files}/{@link MemoryDisk.allFiles}. */
  private listFiles(dir: string, recursive: boolean): string[] {
    const prefix = this.key(dir)
    const base = prefix === '' ? '' : `${prefix}/`
    const depth = base === '' ? 0 : base.split('/').length - 1
    const out: string[] = []
    for (const fileKey of this.fileMap.keys()) {
      if (base !== '' && !fileKey.startsWith(base)) continue
      if (!recursive && fileKey.split('/').length !== depth + 1) continue
      out.push(fileKey)
    }
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; `out` is a local array returned immediately
    return out.sort()
  }
}
