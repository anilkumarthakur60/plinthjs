/**
 * Shared path primitives for the storage drivers — the disk-root boundary guard and POSIX-style
 * key normalization that {@link import('./disk').MemoryDisk}, {@link import('./local-disk').LocalDisk},
 * and {@link import('./scoped-disk').ScopedDisk} all route their inputs through. Kept in a
 * dependency-free leaf module so every driver can share them without forming an import cycle.
 *
 * Paths are POSIX-style and relative to the disk root. Normalization collapses `.`/`..`, strips
 * empty/leading segments, and rejects any traversal that would escape the root.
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
 * Normalize a POSIX-style relative path: split on `/`, resolve `.`/`..`, and drop empty segments.
 * A `..` that pops above the root yields `null`, signalling traversal that escapes the disk — the
 * shared guard both {@link import('./disk').MemoryDisk} and `LocalDisk` route their inputs through.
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
