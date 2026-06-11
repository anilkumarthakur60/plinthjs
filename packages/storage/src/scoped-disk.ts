/**
 * `ScopedDisk` — the Laravel scoped-disk (`scoped` driver / `Storage::build(['prefix' => ...])`)
 * equivalent. It wraps any {@link Disk} and transparently re-roots it beneath a fixed prefix: every
 * path a caller supplies is resolved under the prefix before delegating, and every key a listing
 * returns is reported relative to the prefix. Traversal is double-guarded — a `..` that would climb
 * above the scope is rejected with {@link PathTraversalError}, so a scoped disk can never reach a
 * sibling subtree of its parent.
 */
import { matchGlob } from './glob'
import { normalizeSegments, PathTraversalError } from './paths'

import type {
  ChecksumOptions,
  Disk,
  PutableFile,
  PutOptions,
  TemporaryUrlOptions,
  Visibility,
} from './contract'
import type { Readable } from 'node:stream'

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

  /** {@inheritDoc Disk.json} */
  async json<T = unknown>(path: string): Promise<T> {
    return this.parent.json<T>(this.resolve(path))
  }

  /** {@inheritDoc Disk.put} */
  async put(path: string, contents: string | Buffer, options?: PutOptions): Promise<boolean> {
    return this.parent.put(this.resolve(path), contents, options)
  }

  /** {@inheritDoc Disk.putFile} */
  async putFile(dir: string, file: PutableFile, name?: string): Promise<string> {
    const stored = await this.parent.putFile(this.resolve(dir), file, name)
    return this.strip(stored)
  }

  /** {@inheritDoc Disk.putFileAs} */
  async putFileAs(dir: string, file: PutableFile, name: string): Promise<string> {
    const stored = await this.parent.putFileAs(this.resolve(dir), file, name)
    return this.strip(stored)
  }

  /** {@inheritDoc Disk.readStream} */
  async readStream(path: string): Promise<Readable> {
    return this.parent.readStream(this.resolve(path))
  }

  /** {@inheritDoc Disk.writeStream} */
  async writeStream(path: string, stream: Readable): Promise<boolean> {
    return this.parent.writeStream(this.resolve(path), stream)
  }

  /** {@inheritDoc Disk.getVisibility} */
  async getVisibility(path: string): Promise<Visibility> {
    return this.parent.getVisibility(this.resolve(path))
  }

  /** {@inheritDoc Disk.setVisibility} */
  async setVisibility(path: string, visibility: Visibility): Promise<boolean> {
    return this.parent.setVisibility(this.resolve(path), visibility)
  }

  /** {@inheritDoc Disk.checksum} */
  async checksum(path: string, options?: ChecksumOptions): Promise<string> {
    return this.parent.checksum(this.resolve(path), options)
  }

  /** {@inheritDoc Disk.mimeType} */
  async mimeType(path: string): Promise<string> {
    return this.parent.mimeType(this.resolve(path))
  }

  /** {@inheritDoc Disk.url} */
  url(path: string): string {
    return this.parent.url(this.resolve(path))
  }

  /** {@inheritDoc Disk.temporaryUrl} */
  temporaryUrl(path: string, expiresAt: Date | number, options: TemporaryUrlOptions): string {
    return this.parent.temporaryUrl(this.resolve(path), expiresAt, options)
  }

  /** {@inheritDoc Disk.exists} */
  async exists(path: string): Promise<boolean> {
    return this.parent.exists(this.resolve(path))
  }

  /** {@inheritDoc Disk.missing} */
  async missing(path: string): Promise<boolean> {
    return this.parent.missing(this.resolve(path))
  }

  /** {@inheritDoc Disk.isFile} */
  async isFile(path: string): Promise<boolean> {
    return this.parent.isFile(this.resolve(path))
  }

  /** {@inheritDoc Disk.isDirectory} */
  async isDirectory(path: string): Promise<boolean> {
    return this.parent.isDirectory(this.resolve(path))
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

  /** {@inheritDoc Disk.replace} */
  async replace(path: string, contents: string | Buffer): Promise<boolean> {
    return this.parent.replace(this.resolve(path), contents)
  }

  /** {@inheritDoc Disk.glob} — patterns match against keys relative to the scope root. */
  async glob(pattern: string): Promise<string[]> {
    return matchGlob(await this.allFiles(), pattern)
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
