/**
 * The filesystem seam — the Laravel `Illuminate\Contracts\Filesystem\Filesystem` equivalent. A
 * {@link Disk} is a single named storage location (local directory, in-memory tree, and — later —
 * cloud buckets) exposed as a uniform async API so the layer above (`Storage::disk(...)`) never
 * cares which driver backs it. {@link import('./disk').MemoryDisk} is the fully deterministic
 * in-memory disk used by tests and ephemeral work; {@link import('./local-disk').LocalDisk} lives
 * alongside it over `node:fs`, and {@link import('./scoped-disk').ScopedDisk} re-roots any disk.
 *
 * Paths are POSIX-style and relative to the disk root. Implementations normalize them (collapsing
 * `.`/`..`, stripping leading slashes) and reject any traversal that would escape the root.
 */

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
  /**
   * Last-modified time of a file as a Unix timestamp in milliseconds. Rejects when the file is
   * missing. The `lastModified` equivalent (Laravel returns seconds; this keeps JS-native ms).
   */
  lastModified(path: string): Promise<number>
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
  /**
   * Return a {@link Disk} rooted at `prefix` within this disk: every path is transparently
   * resolved beneath `prefix`, and listings yield keys relative to it. The Laravel scoped-disk
   * (`scoped` driver / `Storage::build(['prefix' => ...])`) equivalent.
   */
  scope(prefix: string): Disk
}
