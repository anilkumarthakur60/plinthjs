/**
 * `MemoryDisk` - the in-memory driver equivalent, plus the `./disk` public
 * entry point that re-exports the shared {@link Disk} contract and path primitives. Files live in a
 * `Map` keyed by normalized relative path; directories, modification times, and visibility flags
 * are tracked in sibling maps so empty directories, `lastModified`, and `getVisibility` work
 * without a backing filesystem.
 */
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'

import { matchGlob } from './glob'
import { DEFAULT_MIME_TYPE, lookupMimeType } from './mime'
import { FileNotFoundError, normalizeKey, PathTraversalError } from './paths'
import { ScopedDisk } from './scoped-disk'
import { createTemporaryUrl } from './signed-url'
import { fileContents, storedFileName } from './uploads'

import type {
  ChecksumOptions,
  Disk,
  PutableFile,
  PutOptions,
  TemporaryUrlOptions,
  Visibility,
} from './contract'

// Re-export the contract and shared path primitives so `./disk` stays their public entry point.
export type {
  ChecksumOptions,
  Disk,
  PutableFile,
  PutOptions,
  TemporaryUrlOptions,
  UploadedFileLike,
  Visibility,
} from './contract'
export { FileNotFoundError, normalizeKey, normalizeSegments, PathTraversalError } from './paths'

/** Options for constructing a {@link MemoryDisk} - the URL bits of a disk config equivalent. */
export interface MemoryDiskOptions {
  /** Base URL {@link MemoryDisk.url} joins paths under (e.g. `/storage`). Unset disables `url()`. */
  urlBase?: string
  /** The disk's name, used in error messages. {@link FilesystemManager} fills it in when omitted. */
  name?: string
}

/**
 * `MemoryDisk` - the in-memory driver equivalent. Files live in a `Map`
 * keyed by normalized relative path; directories live in a separate `Set` so empty directories
 * (and the implicit parents of every file) are tracked explicitly. Purely in-process and
 * non-persistent, it is the deterministic workhorse for tests and ephemeral use.
 */
export class MemoryDisk implements Disk {
  /** Normalized file key -> contents (raw bytes). */
  private readonly fileMap = new Map<string, Buffer>()
  /** Normalized file key -> last-modified Unix timestamp (ms), stamped on every write. */
  private readonly mtimeMap = new Map<string, number>()
  /** Normalized directory keys that exist (the root `''` is always implied). */
  private readonly dirSet = new Set<string>()
  /** Normalized key -> visibility flag. Unset keys default to `'public'`. */
  private readonly visibilityMap = new Map<string, Visibility>()
  /** Base URL for {@link MemoryDisk.url}, or `undefined` when URL generation is unconfigured. */
  private readonly urlBase: string | undefined
  /** The disk's name for error messages; set by the constructor option or the manager. */
  name: string | undefined

  constructor(options: MemoryDiskOptions = {}) {
    this.urlBase = options.urlBase
    this.name = options.name
  }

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

  /** Read a file's raw bytes by path, throwing {@link FileNotFoundError} when absent. */
  private readBuffer(path: string): Buffer {
    const contents = this.fileMap.get(this.key(path))
    if (contents === undefined) throw new FileNotFoundError(path)
    return contents
  }

  /** {@inheritDoc Disk.get} */
  async get(path: string): Promise<string> {
    return this.readBuffer(path).toString('utf8')
  }

  /** {@inheritDoc Disk.json} */
  async json<T = unknown>(path: string): Promise<T> {
    return JSON.parse(await this.get(path)) as T
  }

  /** {@inheritDoc Disk.put} */
  async put(path: string, contents: string | Buffer, options?: PutOptions): Promise<boolean> {
    const key = this.key(path)
    if (key === '') throw new FileNotFoundError(path)
    this.ensureParents(key)
    this.fileMap.set(key, typeof contents === 'string' ? Buffer.from(contents, 'utf8') : contents)
    this.mtimeMap.set(key, Date.now())
    if (options?.visibility) this.visibilityMap.set(key, options.visibility)
    return true
  }

  /** {@inheritDoc Disk.putFile} */
  async putFile(dir: string, file: PutableFile, name?: string): Promise<string> {
    return this.putFileAs(dir, file, name ?? storedFileName(file))
  }

  /** {@inheritDoc Disk.putFileAs} */
  async putFileAs(dir: string, file: PutableFile, name: string): Promise<string> {
    const target = this.key(`${dir}/${name}`)
    await this.put(target, fileContents(file))
    return target
  }

  /** {@inheritDoc Disk.readStream} */
  async readStream(path: string): Promise<Readable> {
    // Buffer-backed shim: a one-chunk Readable over a copy-free view of the stored bytes.
    return Readable.from([this.readBuffer(path)])
  }

  /** {@inheritDoc Disk.writeStream} */
  async writeStream(path: string, stream: Readable): Promise<boolean> {
    const chunks: Buffer[] = []
    for await (const chunk of stream as AsyncIterable<string | Uint8Array>) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk))
    }
    return this.put(path, Buffer.concat(chunks))
  }

  /** {@inheritDoc Disk.getVisibility} */
  async getVisibility(path: string): Promise<Visibility> {
    const key = this.key(path)
    if (!this.fileMap.has(key) && !this.dirSet.has(key) && key !== '') {
      throw new FileNotFoundError(path)
    }
    return this.visibilityMap.get(key) ?? 'public'
  }

  /** {@inheritDoc Disk.setVisibility} */
  async setVisibility(path: string, visibility: Visibility): Promise<boolean> {
    const key = this.key(path)
    if (!this.fileMap.has(key) && !this.dirSet.has(key) && key !== '') {
      throw new FileNotFoundError(path)
    }
    this.visibilityMap.set(key, visibility)
    return true
  }

  /** {@inheritDoc Disk.checksum} */
  async checksum(path: string, options?: ChecksumOptions): Promise<string> {
    return createHash(options?.algo ?? 'md5')
      .update(this.readBuffer(path))
      .digest('hex')
  }

  /** {@inheritDoc Disk.mimeType} */
  async mimeType(path: string): Promise<string> {
    this.readBuffer(path) // Throws FileNotFoundError when the file is absent.
    return lookupMimeType(path) ?? DEFAULT_MIME_TYPE
  }

  /** {@inheritDoc Disk.url} */
  url(path: string): string {
    if (this.urlBase === undefined) {
      throw new Error(
        `Disk ${this.name === undefined ? '' : `[${this.name}] `}has no \`urlBase\` configured; pass one (e.g. "/storage") to generate URLs.`,
      )
    }
    const key = this.key(path)
    const base = this.urlBase.endsWith('/') ? this.urlBase.slice(0, -1) : this.urlBase
    return key === '' ? base : `${base}/${key}`
  }

  /** {@inheritDoc Disk.temporaryUrl} */
  temporaryUrl(path: string, expiresAt: Date | number, options: TemporaryUrlOptions): string {
    return createTemporaryUrl(this.url(path), expiresAt, options.key)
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

  /** {@inheritDoc Disk.isFile} */
  async isFile(path: string): Promise<boolean> {
    return this.fileMap.has(this.key(path))
  }

  /** {@inheritDoc Disk.isDirectory} */
  async isDirectory(path: string): Promise<boolean> {
    const key = this.key(path)
    return key === '' || this.dirSet.has(key)
  }

  /** {@inheritDoc Disk.delete} */
  async delete(path: string): Promise<boolean> {
    const key = this.key(path)
    this.mtimeMap.delete(key)
    this.visibilityMap.delete(key)
    return this.fileMap.delete(key)
  }

  /** {@inheritDoc Disk.copy} */
  async copy(from: string, to: string): Promise<boolean> {
    const contents = this.readBuffer(from)
    const visibility = this.visibilityMap.get(this.key(from))
    return this.put(to, contents, visibility ? { visibility } : undefined)
  }

  /** {@inheritDoc Disk.move} */
  async move(from: string, to: string): Promise<boolean> {
    await this.copy(from, to)
    await this.delete(from)
    return true
  }

  /** {@inheritDoc Disk.size} */
  async size(path: string): Promise<number> {
    return this.readBuffer(path).byteLength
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
    const existing = this.fileMap.get(this.key(path)) ?? Buffer.alloc(0)
    return this.put(path, Buffer.concat([existing, Buffer.from(data, 'utf8')]))
  }

  /** {@inheritDoc Disk.prepend} */
  async prepend(path: string, data: string): Promise<boolean> {
    const existing = this.fileMap.get(this.key(path)) ?? Buffer.alloc(0)
    return this.put(path, Buffer.concat([Buffer.from(data, 'utf8'), existing]))
  }

  /** {@inheritDoc Disk.replace} */
  async replace(path: string, contents: string | Buffer): Promise<boolean> {
    // A Map write is already atomic in-process; plain put matches the local disk's tmp+rename.
    return this.put(path, contents)
  }

  /** {@inheritDoc Disk.files} */
  async files(dir = ''): Promise<string[]> {
    return this.listFiles(dir, false)
  }

  /** {@inheritDoc Disk.allFiles} */
  async allFiles(dir = ''): Promise<string[]> {
    return this.listFiles(dir, true)
  }

  /** {@inheritDoc Disk.glob} */
  async glob(pattern: string): Promise<string[]> {
    return matchGlob(await this.allFiles(), pattern)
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
        this.visibilityMap.delete(fileKey)
      }
    }
    for (const dirKey of this.dirSet) {
      if (dirKey === key || dirKey.startsWith(prefix)) {
        this.dirSet.delete(dirKey)
        this.visibilityMap.delete(dirKey)
      }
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
