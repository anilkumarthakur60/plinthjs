/**
 * The filesystem seam — the Laravel `Illuminate\Contracts\Filesystem\Filesystem` equivalent. A
 * `Disk` is a single named storage location (local directory, in-memory tree, and — later — cloud
 * buckets) exposed as a uniform async API so the layer above (`Storage::disk(...)`) never cares
 * which driver backs it. The first implementation here is {@link MemoryDisk}, the fully
 * deterministic in-memory disk used by tests and ephemeral work; {@link import('./local-disk').LocalDisk}
 * lives alongside it over `node:fs`.
 *
 * Paths are POSIX-style and relative to the disk root. Implementations normalize them (collapsing
 * `.`/`..`, stripping leading slashes) and reject any traversal that would escape the root.
 */

/** A path that escaped the disk root via `..` — the Laravel filesystem boundary guard equivalent. */
export class PathTraversalError extends Error {
  constructor(path: string) {
    super(`Path [${path}] escapes the disk root and was rejected.`)
    this.name = 'PathTraversalError'
  }
}

/** Raised when a read targets a path that holds no file. The `FileNotFoundException` equivalent. */
export class FileNotFoundError extends Error {
  constructor(path: string) {
    super(`File [${path}] does not exist on this disk.`)
    this.name = 'FileNotFoundError'
  }
}

/**
 * The filesystem contract — the `Illuminate\Contracts\Filesystem\Filesystem` equivalent. Every
 * method is async so a driver may be backed by network or disk I/O. Paths are relative to the
 * disk's root; {@link Disk.path} resolves a relative path to its absolute/normalized form.
 */
export interface Disk {
  /** Read a file's contents as a UTF-8 string. Rejects when the file is missing. The `get` equivalent. */
  get(path: string): Promise<string>
  /** Write `contents` to a file, creating parent directories as needed. The `put` equivalent. */
  put(path: string, contents: string): Promise<boolean>
  /** Whether a file or directory exists at `path`. The `exists` equivalent. */
  exists(path: string): Promise<boolean>
  /** Inverse of {@link Disk.exists}. The `missing` equivalent. */
  missing(path: string): Promise<boolean>
  /** Remove a file, returning `true` when it existed. The `delete` equivalent. */
  delete(path: string): Promise<boolean>
  /** Copy a file from `from` to `to`, overwriting the destination. The `copy` equivalent. */
  copy(from: string, to: string): Promise<boolean>
  /** Move/rename a file from `from` to `to`, overwriting the destination. The `move` equivalent. */
  move(from: string, to: string): Promise<boolean>
  /** Byte length of a file's contents. Rejects when the file is missing. The `size` equivalent. */
  size(path: string): Promise<number>
  /** Append `data` to a file, creating it (and parents) when absent. The `append` equivalent. */
  append(path: string, data: string): Promise<boolean>
  /** Prepend `data` to a file, creating it (and parents) when absent. The `prepend` equivalent. */
  prepend(path: string, data: string): Promise<boolean>
  /** Relative paths of the files directly within `dir` (non-recursive). The `files` equivalent. */
  files(dir?: string): Promise<string[]>
  /** Relative paths of every file under `dir`, recursively. The `allFiles` equivalent. */
  allFiles(dir?: string): Promise<string[]>
  /** Relative paths of the directories directly within `dir`. The `directories` equivalent. */
  directories(dir?: string): Promise<string[]>
  /** Create a directory (and any missing parents). The `makeDirectory` equivalent. */
  makeDirectory(dir: string): Promise<boolean>
  /** Recursively remove a directory and everything under it. The `deleteDirectory` equivalent. */
  deleteDirectory(dir: string): Promise<boolean>
  /** Resolve a relative path to its absolute/normalized location. The `path` equivalent. */
  path(p: string): string
}

/**
 * Normalize a POSIX-style relative path: split on `/`, resolve `.`/`..`, and drop empty segments.
 * A `..` that pops above the root yields `null`, signalling traversal that escapes the disk — the
 * shared guard both {@link MemoryDisk} and `LocalDisk` route their inputs through.
 */
export function normalizeSegments(path: string): string[] | null {
  const out: string[] = []
  for (const segment of path.split(/[/\\]+/)) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (out.length === 0) return null
      out.pop()
      continue
    }
    out.push(segment)
  }
  return out
}

/** Normalize to a `/`-joined relative key, or `null` when the path escapes the root. */
export function normalizeKey(path: string): string | null {
  const segments = normalizeSegments(path)
  return segments === null ? null : segments.join('/')
}

/**
 * `MemoryDisk` — the in-memory `Illuminate\Filesystem` driver equivalent. Files live in a `Map`
 * keyed by normalized relative path; directories live in a separate `Set` so empty directories
 * (and the implicit parents of every file) are tracked explicitly. Purely in-process and
 * non-persistent, it is the deterministic workhorse for tests and ephemeral use.
 */
export class MemoryDisk implements Disk {
  /** Normalized file key -> contents. */
  private readonly fileMap = new Map<string, string>()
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
      if (fileKey === key || fileKey.startsWith(prefix)) this.fileMap.delete(fileKey)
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
