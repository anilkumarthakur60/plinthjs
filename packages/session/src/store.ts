/**
 * The session-store seam - the `SessionHandlerInterface` / the conventional API driver
 * contract. A {@link SessionStore} persists a session's serialized attribute bag keyed by its id,
 * exposed as an async API so file/database/Redis-backed handlers slot in without touching the
 * {@link Session} above. The first implementation is {@link ArraySessionStore}, the in-memory
 *; {@link FileSessionStore} is the
 *, persisting each bag as a JSON file.
 *
 * Time is injected: each store takes `{ now?: () => number }` returning epoch milliseconds, so
 * garbage collection of expired entries is deterministic in tests. The default reads the system
 * clock.
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** Epoch-millisecond clock - the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/** Options for an {@link ArraySessionStore} - injects the clock so garbage collection is testable. */
export interface ArraySessionStoreOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
}

/**
 * The session-handler contract - the `SessionHandlerInterface` equivalent. Each method is async so
 * a handler may be backed by I/O. The attribute bag is a plain JSON-serializable record; the store
 * persists it verbatim and is unaware of flash/CSRF conventions, which live in {@link Session}.
 */
export interface SessionStore {
  /** Read the attribute bag for `id`, or `null` when the session is missing or expired. */
  read(id: string): Promise<Record<string, unknown> | null>
  /** Persist the attribute bag for `id`, overwriting any prior data. */
  write(id: string, data: Record<string, unknown>): Promise<void>
  /** Remove the session for `id`. The `destroy` equivalent - used on invalidate/logout. */
  destroy(id: string): Promise<void>
  /** Prune sessions whose last write is older than `maxLifetimeSeconds`. The `gc` equivalent. */
  gc(maxLifetimeSeconds: number): Promise<void>
}

/**
 * A stored session: its attribute bag plus the epoch-ms instant it was last written. Shared as the
 * in-memory value of {@link ArraySessionStore} and the on-disk JSON envelope of
 * {@link FileSessionStore}.
 */
interface Entry {
  data: Record<string, unknown>
  /** Epoch-ms instant of the last write, used to age entries out in gc. */
  touchedAt: number
}

/**
 * `ArraySessionStore` - the in-memory. Holds
 * each session's bag in a `Map` with the timestamp of its last write taken from the injected clock;
 * {@link ArraySessionStore.gc} removes any entry untouched for longer than the supplied lifetime.
 * Purely in-process and non-persistent, it is the workhorse for tests and the array session driver.
 */
export class ArraySessionStore implements SessionStore {
  private readonly entries = new Map<string, Entry>()
  private readonly now: Clock

  /**
   * @param options Injects the clock; defaults to `Date.now` so production reads the wall clock
   *                while tests pass a controllable fake for deterministic garbage collection.
   */
  constructor(options: ArraySessionStoreOptions = {}) {
    this.now = options.now ?? Date.now
  }

  /** {@inheritDoc SessionStore.read} */
  async read(id: string): Promise<Record<string, unknown> | null> {
    const entry = this.entries.get(id)
    if (entry === undefined) return null
    // Return a shallow clone so the caller mutating its bag cannot mutate our stored copy.
    return { ...entry.data }
  }

  /** {@inheritDoc SessionStore.write} */
  async write(id: string, data: Record<string, unknown>): Promise<void> {
    this.entries.set(id, { data: { ...data }, touchedAt: this.now() })
  }

  /** {@inheritDoc SessionStore.destroy} */
  async destroy(id: string): Promise<void> {
    this.entries.delete(id)
  }

  /** {@inheritDoc SessionStore.gc} */
  async gc(maxLifetimeSeconds: number): Promise<void> {
    const cutoff = this.now() - maxLifetimeSeconds * 1000
    for (const [id, entry] of this.entries) {
      if (entry.touchedAt <= cutoff) this.entries.delete(id)
    }
  }
}

/** Options for a {@link FileSessionStore} - the directory, an injected clock, and the file suffix. */
export interface FileSessionStoreOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
  /** Extension appended to each session id to form its filename. Defaults to `.json`. */
  extension?: string
}

/**
 * `FileSessionStore`. Persists each
 * session's attribute bag as a JSON file `<dir>/<id><ext>` wrapping an
 * `{ touchedAt, data }` envelope, where `touchedAt` is the epoch-ms instant of the last write taken
 * from the injected clock so {@link FileSessionStore.gc} can age files out deterministically. The
 * directory is created lazily (recursive `mkdir`) on the first {@link FileSessionStore.write}.
 *
 * Session ids are sanitized via {@link sanitizeId} before they touch the filesystem: only
 * `[A-Za-z0-9_-]` survives, so a malicious id can neither contain a path separator nor `..` and is
 * therefore unable to escape the configured directory. Reads of a missing file or of malformed JSON
 * resolve to `null` rather than throwing, mirroring the array store's "absent -> null" contract.
 */
export class FileSessionStore implements SessionStore {
  private readonly directory: string
  private readonly now: Clock
  private readonly extension: string
  /** Tracks whether the directory has been created yet, so `mkdir` runs at most once. */
  private ensured = false

  /**
   * @param directory Where session files live; created recursively on first write.
   * @param options   Injects the clock (defaults to `Date.now`) and the file extension
   *                  (defaults to `.json`) so garbage collection stays deterministic in tests.
   */
  constructor(directory: string, options: FileSessionStoreOptions = {}) {
    this.directory = directory
    this.now = options.now ?? Date.now
    this.extension = options.extension ?? '.json'
  }

  /** {@inheritDoc SessionStore.read} */
  async read(id: string): Promise<Record<string, unknown> | null> {
    let raw: string
    try {
      raw = await readFile(this.pathFor(id), 'utf8')
    } catch (error) {
      if (isEnoent(error)) return null
      throw error
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      // Corrupt/partially written file - treat as a missing session rather than throwing.
      return null
    }
    if (!isEnvelope(parsed)) return null
    return { ...parsed.data }
  }

  /** {@inheritDoc SessionStore.write} */
  async write(id: string, data: Record<string, unknown>): Promise<void> {
    await this.ensureDirectory()
    const envelope: Entry = { data: { ...data }, touchedAt: this.now() }
    // Write a sibling temp file and rename it over the session: rename is atomic on one filesystem,
    // so a concurrent request's read() sees the old or the new bag, never a truncated file (which
    // it would treat as a missing session, logging the visitor out).
    const target = this.pathFor(id)
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, JSON.stringify(envelope), 'utf8')
      await rename(temp, target)
    } catch (error) {
      await unlink(temp).catch(ignoreError)
      throw error
    }
  }

  /** {@inheritDoc SessionStore.destroy} */
  async destroy(id: string): Promise<void> {
    try {
      await unlink(this.pathFor(id))
    } catch (error) {
      if (!isEnoent(error)) throw error
    }
  }

  /** {@inheritDoc SessionStore.gc} */
  async gc(maxLifetimeSeconds: number): Promise<void> {
    const cutoff = this.now() - maxLifetimeSeconds * 1000
    let files: string[]
    try {
      files = await readdir(this.directory)
    } catch (error) {
      // No directory yet means nothing to prune.
      if (isEnoent(error)) return
      throw error
    }
    for (const file of files) {
      if (!file.endsWith(this.extension)) continue
      const filePath = path.join(this.directory, file)
      let touchedAt: number | null
      try {
        const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'))
        touchedAt = isEnvelope(parsed) ? parsed.touchedAt : null
      } catch {
        // Vanished mid-scan or unreadable/corrupt - skip it.
        continue
      }
      if (touchedAt !== null && touchedAt <= cutoff) {
        try {
          await unlink(filePath)
        } catch (error) {
          // Lost a race with another collector/destroy; ignore the now-absent file.
          if (!isEnoent(error)) throw error
        }
      }
    }
  }

  /** Absolute path of the file backing `id`, with the id sanitized so it cannot escape the dir. */
  private pathFor(id: string): string {
    return path.join(this.directory, `${sanitizeId(id)}${this.extension}`)
  }

  /** Create the session directory once (recursive, idempotent) before the first write. */
  private async ensureDirectory(): Promise<void> {
    if (this.ensured) return
    await mkdir(this.directory, { recursive: true })
    this.ensured = true
  }
}

/**
 * Strip everything but `[A-Za-z0-9_-]` from a session id so it is safe as a filename: path
 * separators (`/`, `\`) and `.` are removed, which neutralizes traversal sequences like `..` and
 * keeps the resulting file inside the store's directory. Manager-minted ids (hex) are unaffected.
 */
function sanitizeId(id: string): string {
  return id.replaceAll(/[^A-Za-z0-9_-]/g, '')
}

/** Whether a caught error is a Node `ENOENT` (missing file/dir), which callers treat as "absent". */
function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/** Narrow parsed JSON to a well-formed {@link Entry} envelope (`{ touchedAt: number, data: {} }`). */
function isEnvelope(value: unknown): value is Entry {
  if (typeof value !== 'object' || value === null) return false
  const envelope = value as Record<string, unknown>
  return (
    typeof envelope['touchedAt'] === 'number' &&
    typeof envelope['data'] === 'object' &&
    envelope['data'] !== null
  )
}

/** Swallow a best-effort cleanup failure. */
function ignoreError(): void {
  // nothing to do
}
