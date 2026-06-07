/**
 * Filesystem contract — the Laravel `Illuminate\Contracts\Filesystem\Filesystem` equivalent. A
 * {@link Disk} is a single named storage location (local directory, in-memory tree, cloud bucket)
 * exposed as a uniform async API, so the layer above never cares which driver backs it. This is the
 * common read/write/exists/delete/list subset; concrete disks may offer more. Paths are POSIX-style
 * and relative to the disk root.
 */

/**
 * The core filesystem surface — the common subset of `Illuminate\Contracts\Filesystem\Filesystem`.
 * Every method is async so a driver may be backed by network or disk I/O.
 */
export interface Disk {
  /** Read a file's contents as a UTF-8 string. Rejects when the file is missing. The `get` equivalent. */
  get(path: string): Promise<string>
  /** Write `contents` to a file, creating parent directories as needed. The `put` equivalent. */
  put(path: string, contents: string): Promise<boolean>
  /** Whether a file or directory exists at `path`. The `exists` equivalent. */
  exists(path: string): Promise<boolean>
  /** Remove a file, returning `true` when it existed. The `delete` equivalent. */
  delete(path: string): Promise<boolean>
  /** Relative paths of the files directly within `dir` (non-recursive). The `files` equivalent. */
  files(dir?: string): Promise<string[]>
}
