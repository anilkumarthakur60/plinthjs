/**
 * `LocalDisk` - the local-filesystem driver (the `local` driver), rooted at a base directory and implemented over `node:fs/promises`. Every public
 * path is confined under the root: a relative path is normalized and any `..` that would escape
 * the root is rejected with {@link PathTraversalError}, so a `Disk` consumer can never read or
 * write outside the configured directory.
 */
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import nodePath from 'node:path'
import { pipeline } from 'node:stream/promises'

import { matchGlob } from './glob'
import { DEFAULT_MIME_TYPE, lookupMimeType } from './mime'
import { FileNotFoundError, normalizeKey, normalizeSegments, PathTraversalError } from './paths'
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
import type { Stats } from 'node:fs'
import type { Readable } from 'node:stream'

/** Permission bits a {@link Visibility} maps to for files - the `local` driver's `0644`/`0600`. */
const FILE_MODES: Record<Visibility, number> = { public: 0o644, private: 0o600 }

/** Permission bits a {@link Visibility} maps to for directories - `0755`/`0700`. */
const DIRECTORY_MODES: Record<Visibility, number> = { public: 0o755, private: 0o700 }

/** Options for constructing a {@link LocalDisk} - the `config('filesystems.disks.local')` equivalent. */
export interface LocalDiskOptions {
  /** Absolute base directory every path is resolved under (the disk root). */
  root: string
  /** Base URL {@link LocalDisk.url} joins paths under (e.g. `/storage`). Unset disables `url()`. */
  urlBase?: string
  /** The disk's name, used in error messages. {@link FilesystemManager} fills it in when omitted. */
  name?: string
}

/**
 * A {@link Disk} backed by a real directory on the local filesystem.root}, traversal outside it is
 * rejected, and parent directories are created on write.
 */
export class LocalDisk implements Disk {
  private readonly root: string
  /** Base URL for {@link LocalDisk.url}, or `undefined` when URL generation is unconfigured. */
  private readonly urlBase: string | undefined
  /** The disk's name for error messages; set by the constructor option or the manager. */
  name: string | undefined

  constructor(options: LocalDiskOptions) {
    this.root = nodePath.resolve(options.root)
    this.urlBase = options.urlBase
    this.name = options.name
  }

  /** Resolve+guard a relative path to an absolute path confined under the root. */
  private resolvePath(p: string): string {
    const segments = normalizeSegments(p)
    if (segments === null) throw new PathTraversalError(p)
    const absolute = segments.length === 0 ? this.root : nodePath.join(this.root, ...segments)
    // Defence in depth: confirm the resolved path is the root or a descendant of it.
    if (absolute !== this.root) {
      const rel = nodePath.relative(this.root, absolute)
      if (rel.startsWith('..') || nodePath.isAbsolute(rel)) throw new PathTraversalError(p)
    }
    return absolute
  }

  /** `stat` a path, mapping `ENOENT` to {@link FileNotFoundError} for the caller's `path`. */
  private async statOrThrow(path: string): Promise<Stats> {
    try {
      return await stat(this.resolvePath(path))
    } catch (error) {
      if (isNotFound(error)) throw new FileNotFoundError(path)
      throw error
    }
  }

  /** {@inheritDoc Disk.get} */
  async get(path: string): Promise<string> {
    const absolute = this.resolvePath(path)
    try {
      return await readFile(absolute, 'utf8')
    } catch (error) {
      if (isNotFound(error)) throw new FileNotFoundError(path)
      throw error
    }
  }

  /** {@inheritDoc Disk.json} */
  async json<T = unknown>(path: string): Promise<T> {
    return JSON.parse(await this.get(path)) as T
  }

  /** {@inheritDoc Disk.put} */
  async put(path: string, contents: string | Buffer, options?: PutOptions): Promise<boolean> {
    const absolute = this.resolvePath(path)
    await mkdir(nodePath.dirname(absolute), { recursive: true })
    await writeFile(absolute, contents)
    if (options?.visibility) await chmod(absolute, FILE_MODES[options.visibility])
    return true
  }

  /** {@inheritDoc Disk.putFile} */
  async putFile(dir: string, file: PutableFile, name?: string): Promise<string> {
    return this.putFileAs(dir, file, name ?? storedFileName(file))
  }

  /** {@inheritDoc Disk.putFileAs} */
  async putFileAs(dir: string, file: PutableFile, name: string): Promise<string> {
    const target = normalizeKey(`${dir}/${name}`)
    if (target === null) throw new PathTraversalError(`${dir}/${name}`)
    await this.put(target, fileContents(file))
    return target
  }

  /** {@inheritDoc Disk.readStream} */
  async readStream(path: string): Promise<Readable> {
    const stats = await this.statOrThrow(path)
    if (!stats.isFile()) throw new FileNotFoundError(path)
    return createReadStream(this.resolvePath(path))
  }

  /** {@inheritDoc Disk.writeStream} */
  async writeStream(path: string, stream: Readable): Promise<boolean> {
    const absolute = this.resolvePath(path)
    await mkdir(nodePath.dirname(absolute), { recursive: true })
    await pipeline(stream, createWriteStream(absolute))
    return true
  }

  /** {@inheritDoc Disk.getVisibility} */
  async getVisibility(path: string): Promise<Visibility> {
    const stats = await this.statOrThrow(path)
    // Public when "others" can read the entry - the bit both 0644 and 0755 set and 0600/0700 clear.
    return (stats.mode & 0o004) === 0 ? 'private' : 'public'
  }

  /** {@inheritDoc Disk.setVisibility} */
  async setVisibility(path: string, visibility: Visibility): Promise<boolean> {
    const stats = await this.statOrThrow(path)
    const mode = stats.isDirectory() ? DIRECTORY_MODES[visibility] : FILE_MODES[visibility]
    await chmod(this.resolvePath(path), mode)
    return true
  }

  /** {@inheritDoc Disk.checksum} */
  async checksum(path: string, options?: ChecksumOptions): Promise<string> {
    const absolute = this.resolvePath(path)
    let contents: Buffer
    try {
      contents = await readFile(absolute)
    } catch (error) {
      if (isNotFound(error)) throw new FileNotFoundError(path)
      throw error
    }
    return createHash(options?.algo ?? 'md5')
      .update(contents)
      .digest('hex')
  }

  /** {@inheritDoc Disk.mimeType} */
  async mimeType(path: string): Promise<string> {
    const stats = await this.statOrThrow(path)
    if (!stats.isFile()) throw new FileNotFoundError(path)
    return lookupMimeType(path) ?? DEFAULT_MIME_TYPE
  }

  /** {@inheritDoc Disk.url} */
  url(path: string): string {
    if (this.urlBase === undefined) {
      throw new Error(
        `Disk ${this.name === undefined ? '' : `[${this.name}] `}has no \`urlBase\` configured; pass one (e.g. "/storage") to generate URLs.`,
      )
    }
    const key = normalizeKey(path)
    if (key === null) throw new PathTraversalError(path)
    const base = this.urlBase.endsWith('/') ? this.urlBase.slice(0, -1) : this.urlBase
    return key === '' ? base : `${base}/${key}`
  }

  /** {@inheritDoc Disk.temporaryUrl} */
  temporaryUrl(path: string, expiresAt: Date | number, options: TemporaryUrlOptions): string {
    return createTemporaryUrl(this.url(path), expiresAt, options.key)
  }

  /** {@inheritDoc Disk.exists} */
  async exists(path: string): Promise<boolean> {
    const absolute = this.resolvePath(path)
    try {
      await stat(absolute)
      return true
    } catch (error) {
      if (isNotFound(error)) return false
      throw error
    }
  }

  /** {@inheritDoc Disk.missing} */
  async missing(path: string): Promise<boolean> {
    return !(await this.exists(path))
  }

  /** {@inheritDoc Disk.isFile} */
  async isFile(path: string): Promise<boolean> {
    try {
      const stats = await stat(this.resolvePath(path))
      return stats.isFile()
    } catch (error) {
      if (isNotFound(error)) return false
      throw error
    }
  }

  /** {@inheritDoc Disk.isDirectory} */
  async isDirectory(path: string): Promise<boolean> {
    try {
      const stats = await stat(this.resolvePath(path))
      return stats.isDirectory()
    } catch (error) {
      if (isNotFound(error)) return false
      throw error
    }
  }

  /** {@inheritDoc Disk.delete} */
  async delete(path: string): Promise<boolean> {
    const absolute = this.resolvePath(path)
    try {
      await rm(absolute, { force: false })
      return true
    } catch (error) {
      if (isNotFound(error)) return false
      throw error
    }
  }

  /** {@inheritDoc Disk.copy} */
  async copy(from: string, to: string): Promise<boolean> {
    const source = this.resolvePath(from)
    const destination = this.resolvePath(to)
    try {
      await mkdir(nodePath.dirname(destination), { recursive: true })
      await copyFile(source, destination)
      return true
    } catch (error) {
      if (isNotFound(error)) throw new FileNotFoundError(from)
      throw error
    }
  }

  /** {@inheritDoc Disk.move} */
  async move(from: string, to: string): Promise<boolean> {
    const source = this.resolvePath(from)
    const destination = this.resolvePath(to)
    try {
      await mkdir(nodePath.dirname(destination), { recursive: true })
      await rename(source, destination)
      return true
    } catch (error) {
      if (isNotFound(error)) throw new FileNotFoundError(from)
      throw error
    }
  }

  /** {@inheritDoc Disk.size} */
  async size(path: string): Promise<number> {
    const stats = await this.statOrThrow(path)
    return stats.size
  }

  /** {@inheritDoc Disk.lastModified} */
  async lastModified(path: string): Promise<number> {
    const stats = await this.statOrThrow(path)
    return stats.mtimeMs
  }

  /** {@inheritDoc Disk.append} */
  async append(path: string, data: string): Promise<boolean> {
    const absolute = this.resolvePath(path)
    await mkdir(nodePath.dirname(absolute), { recursive: true })
    await appendFile(absolute, data, 'utf8')
    return true
  }

  /** {@inheritDoc Disk.prepend} */
  async prepend(path: string, data: string): Promise<boolean> {
    let existing = ''
    try {
      existing = await this.get(path)
    } catch (error) {
      if (!(error instanceof FileNotFoundError)) throw error
    }
    return this.put(path, data + existing)
  }

  /** {@inheritDoc Disk.replace} */
  async replace(path: string, contents: string | Buffer): Promise<boolean> {
    const absolute = this.resolvePath(path)
    await mkdir(nodePath.dirname(absolute), { recursive: true })
    // Write to a sibling temp file then rename over the target - atomic on POSIX filesystems.
    const temp = `${absolute}.${randomBytes(8).toString('hex')}.tmp`
    try {
      await writeFile(temp, contents)
      await rename(temp, absolute)
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
    return true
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
    const absolute = this.resolvePath(dir)
    const out: string[] = []
    for (const entry of await this.readEntries(absolute)) {
      if (entry.isDirectory()) out.push(this.relKey(dir, entry.name))
    }
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; `out` is a local array returned immediately
    return out.sort()
  }

  /** {@inheritDoc Disk.makeDirectory} */
  async makeDirectory(dir: string): Promise<boolean> {
    const absolute = this.resolvePath(dir)
    await mkdir(absolute, { recursive: true })
    return true
  }

  /** {@inheritDoc Disk.deleteDirectory} */
  async deleteDirectory(dir: string): Promise<boolean> {
    const absolute = this.resolvePath(dir)
    await rm(absolute, { recursive: true, force: true })
    return true
  }

  /** {@inheritDoc Disk.path} */
  path(p: string): string {
    return this.resolvePath(p)
  }

  /** {@inheritDoc Disk.scope} */
  scope(prefix: string): Disk {
    return new ScopedDisk(this, prefix)
  }

  /** Read a directory's entries, treating a missing directory as empty. */
  private async readEntries(absolute: string) {
    try {
      return await readdir(absolute, { withFileTypes: true })
    } catch (error) {
      if (isNotFound(error)) return []
      throw error
    }
  }

  /** Join a relative base dir and an entry/child path into a POSIX-style disk key. */
  private relKey(dir: string, child: string): string {
    const base = (normalizeSegments(dir) ?? []).join('/')
    return base === '' ? child : `${base}/${child}`
  }

  /** Shared recursive/non-recursive file lister returning POSIX-style relative keys. */
  private async listFiles(dir: string, recursive: boolean): Promise<string[]> {
    const absolute = this.resolvePath(dir)
    const out: string[] = []
    for (const entry of await this.readEntries(absolute)) {
      if (entry.isFile()) {
        out.push(this.relKey(dir, entry.name))
      } else if (recursive && entry.isDirectory()) {
        const childDir = this.relKey(dir, entry.name)
        out.push(...(await this.listFiles(childDir, true)))
      }
    }
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; `out` is a local array returned immediately
    return out.sort()
  }
}

/** Whether an unknown error is a `node:fs` "no such file or directory" (`ENOENT`). */
function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  )
}
