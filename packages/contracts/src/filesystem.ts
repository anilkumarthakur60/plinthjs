/**
 * Filesystem contract. A
 * {@link Disk} is a single named storage location (local directory, in-memory tree, cloud bucket)
 * exposed as a uniform async API, so the layer above never cares which driver backs it. This is the
 * common read/write/exists/delete/list subset; concrete disks may offer more. Paths are POSIX-style
 * and relative to the disk root.
 */

/**
 * The core filesystem surface - the common subset of what filesystems share.
 * Every method is async so a driver may be backed by network or disk I/O.
 */
export interface Disk {
  /** Read a file's contents as a UTF-8 string. Rejects when the file is missing. */
  get(path: string): Promise<string>
  /** Write `contents` to a file, creating parent directories as needed. */
  put(path: string, contents: string): Promise<boolean>
  /** Whether a file or directory exists at `path`. */
  exists(path: string): Promise<boolean>
  /** Remove a file, returning `true` when it existed. */
  delete(path: string): Promise<boolean>
  /** Relative paths of the files directly within `dir` (non-recursive). */
  files(dir?: string): Promise<string[]>
}
