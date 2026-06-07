/**
 * `ScopedDisk` — the Laravel scoped-disk (`scoped` driver / `Storage::build(['prefix' => ...])`)
 * equivalent. It wraps any {@link Disk} and transparently re-roots it beneath a fixed prefix: every
 * path a caller supplies is resolved under the prefix before delegating, and every key a listing
 * returns is reported relative to the prefix. Traversal is double-guarded — a `..` that would climb
 * above the scope is rejected with {@link PathTraversalError}, so a scoped disk can never reach a
 * sibling subtree of its parent.
 */
import { normalizeSegments, PathTraversalError } from './paths'

import type { Disk } from './contract'

/**
 * A {@link Disk} rooted at a sub-path of another disk. Obtain one via {@link Disk.scope}; the
 * wrapped disk does the real I/O while this layer rewrites paths in and listing keys out.
 */
export class ScopedDisk implements Disk {
  private readonly parent: Disk
  /** Normalized prefix key (no leading/trailing slash); `''` makes the scope a pass-through. */
  private readonly prefix: string

  constructor(parent: Disk, prefix: string) {
    const segments = normalizeSegments(prefix)
    if (segments === null) throw new PathTraversalError(prefix)
    this.parent = parent
    this.prefix = segments.join('/')
  }

  /** Resolve a caller path to the parent's key, rejecting any `..` that escapes the scope. */
  private resolve(path: string): string {
    const segments = normalizeSegments(path)
    if (segments === null) throw new PathTraversalError(path)
    const joined = segments.join('/')
    if (this.prefix === '') return joined
    return joined === '' ? this.prefix : `${this.prefix}/${joined}`
  }

  /** Strip the scope prefix from a parent key so listings read relative to the scope root. */
  private strip(key: string): string {
    if (this.prefix === '') return key
    const lead = `${this.prefix}/`
    return key.startsWith(lead) ? key.slice(lead.length) : key
  }

  /** {@inheritDoc Disk.get} */
  async get(path: string): Promise<string> {
    return this.parent.get(this.resolve(path))
  }

  /** {@inheritDoc Disk.put} */
  async put(path: string, contents: string): Promise<boolean> {
    return this.parent.put(this.resolve(path), contents)
  }

  /** {@inheritDoc Disk.exists} */
  async exists(path: string): Promise<boolean> {
    return this.parent.exists(this.resolve(path))
  }

  /** {@inheritDoc Disk.missing} */
  async missing(path: string): Promise<boolean> {
    return this.parent.missing(this.resolve(path))
  }

  /** {@inheritDoc Disk.delete} */
  async delete(path: string): Promise<boolean> {
    return this.parent.delete(this.resolve(path))
  }

  /** {@inheritDoc Disk.copy} */
  async copy(from: string, to: string): Promise<boolean> {
    return this.parent.copy(this.resolve(from), this.resolve(to))
  }

  /** {@inheritDoc Disk.move} */
  async move(from: string, to: string): Promise<boolean> {
    return this.parent.move(this.resolve(from), this.resolve(to))
  }

  /** {@inheritDoc Disk.size} */
  async size(path: string): Promise<number> {
    return this.parent.size(this.resolve(path))
  }

  /** {@inheritDoc Disk.lastModified} */
  async lastModified(path: string): Promise<number> {
    return this.parent.lastModified(this.resolve(path))
  }

  /** {@inheritDoc Disk.append} */
  async append(path: string, data: string): Promise<boolean> {
    return this.parent.append(this.resolve(path), data)
  }

  /** {@inheritDoc Disk.prepend} */
  async prepend(path: string, data: string): Promise<boolean> {
    return this.parent.prepend(this.resolve(path), data)
  }

  /** {@inheritDoc Disk.files} */
  async files(dir = ''): Promise<string[]> {
    const keys = await this.parent.files(this.resolve(dir))
    return keys.map((key) => this.strip(key))
  }

  /** {@inheritDoc Disk.allFiles} */
  async allFiles(dir = ''): Promise<string[]> {
    const keys = await this.parent.allFiles(this.resolve(dir))
    return keys.map((key) => this.strip(key))
  }

  /** {@inheritDoc Disk.directories} */
  async directories(dir = ''): Promise<string[]> {
    const keys = await this.parent.directories(this.resolve(dir))
    return keys.map((key) => this.strip(key))
  }

  /** {@inheritDoc Disk.makeDirectory} */
  async makeDirectory(dir: string): Promise<boolean> {
    return this.parent.makeDirectory(this.resolve(dir))
  }

  /** {@inheritDoc Disk.deleteDirectory} */
  async deleteDirectory(dir: string): Promise<boolean> {
    return this.parent.deleteDirectory(this.resolve(dir))
  }

  /** {@inheritDoc Disk.path} — resolves to the underlying parent disk's location, like Laravel. */
  path(p: string): string {
    return this.parent.path(this.resolve(p))
  }

  /** {@inheritDoc Disk.scope} — composes another prefix onto this scope. */
  scope(prefix: string): Disk {
    return new ScopedDisk(this, prefix)
  }
}
