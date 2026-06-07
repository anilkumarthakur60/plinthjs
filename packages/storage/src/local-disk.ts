/**
 * `LocalDisk` — the local-filesystem `Illuminate\Filesystem\FilesystemAdapter` (the `local` driver)
 * equivalent, rooted at a base directory and implemented over `node:fs/promises`. Every public
 * path is confined under the root: a relative path is normalized and any `..` that would escape
 * the root is rejected with {@link PathTraversalError}, so a `Disk` consumer can never read or
 * write outside the configured directory.
 */
import {
  appendFile,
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

import { FileNotFoundError, normalizeSegments, PathTraversalError } from './paths'
import { ScopedDisk } from './scoped-disk'

import type { Disk } from './contract'

/** Options for constructing a {@link LocalDisk} — the `config('filesystems.disks.local')` equivalent. */
export interface LocalDiskOptions {
  /** Absolute base directory every path is resolved under (the disk root). */
  root: string
}

/**
 * A {@link Disk} backed by a real directory on the local filesystem. The Laravel `local` driver
 * equivalent: all paths resolve under {@link LocalDiskOptions.root}, traversal outside it is
 * rejected, and parent directories are created on write.
 */
export class LocalDisk implements Disk {
  private readonly root: string

  constructor(options: LocalDiskOptions) {
    this.root = nodePath.resolve(options.root)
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

  /** {@inheritDoc Disk.put} */
  async put(path: string, contents: string): Promise<boolean> {
    const absolute = this.resolvePath(path)
    await mkdir(nodePath.dirname(absolute), { recursive: true })
    await writeFile(absolute, contents, 'utf8')
    return true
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
    const absolute = this.resolvePath(path)
    try {
      const stats = await stat(absolute)
      return stats.size
    } catch (error) {
      if (isNotFound(error)) throw new FileNotFoundError(path)
      throw error
    }
  }

  /** {@inheritDoc Disk.lastModified} */
  async lastModified(path: string): Promise<number> {
    const absolute = this.resolvePath(path)
    try {
      const stats = await stat(absolute)
      return stats.mtimeMs
    } catch (error) {
      if (isNotFound(error)) throw new FileNotFoundError(path)
      throw error
    }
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
