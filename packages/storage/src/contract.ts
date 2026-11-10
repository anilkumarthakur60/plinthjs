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
import type { Readable } from 'node:stream'

/** File visibility — the Laravel `Illuminate\Contracts\Filesystem\Filesystem::VISIBILITY_*` pair. */
export type Visibility = 'public' | 'private'

/** Options accepted by {@link Disk.put} and the `putFile*` helpers — the `$options` array equivalent. */
export interface PutOptions {
  /** Visibility to apply to the written file. */
  visibility?: Visibility
}

/** Options for {@link Disk.checksum} — the Laravel `checksum($path, $options)` equivalent. */
export interface ChecksumOptions {
  /** A `node:crypto` digest algorithm name (e.g. `'md5'`, `'sha1'`, `'sha256'`). Default `'md5'`. */
  algo?: string
}

/** Options for {@link Disk.temporaryUrl} — the signing secret for the HMAC signature. */
export interface TemporaryUrlOptions {
  /** The shared secret used to sign (and later verify) the URL. */
  key: string
}

/**
 * The structural shape of an uploaded file a disk can store — matches `@plinthjs/http`'s
 * `UploadedFile` without importing it (every member is optional, so any richer upload object
 * satisfies it). `buffer()`/`get()` expose the raw bytes; `hashName()` supplies Laravel-style
 * unique naming; `getClientOriginalName()` contributes the extension for generated names.
 */
export interface UploadedFileLike {
  /** A unique storage filename preserving the original extension — `$file->hashName()`. */
  hashName?(): string
  /** The client-supplied original filename — `$file->getClientOriginalName()`. */
  getClientOriginalName?(): string
  /** The raw uploaded bytes. */
  buffer?(): Buffer
  /** The raw uploaded bytes — `$file->get()`. */
  get?(): Buffer
}

/** Anything {@link Disk.putFile}/{@link Disk.putFileAs} can persist. */
export type PutableFile = string | Buffer | UploadedFileLike

/**
 * The filesystem contract — the `Illuminate\Contracts\Filesystem\Filesystem` equivalent. Every
 * method is async so a driver may be backed by network or disk I/O. Paths are relative to the
 * disk's root; {@link Disk.path} resolves a relative path to its absolute/normalized form.
 */
export interface Disk {
  /** Read a file's contents as a UTF-8 string. Rejects when the file is missing. The `get` equivalent. */
  get(path: string): Promise<string>
  /**
   * Read and `JSON.parse` a file's contents. Rejects when the file is missing (matching
   * {@link Disk.get} semantics) or holds invalid JSON. The `json` equivalent.
   */
  json<T = unknown>(path: string): Promise<T>
  /**
   * Write `contents` to a file, creating parent directories as needed; `options.visibility`
   * applies {@link Disk.setVisibility} semantics to the written file. The `put` equivalent.
   */
  put(path: string, contents: string | Buffer, options?: PutOptions): Promise<boolean>
  /**
   * Store `file` in `dir` under `name` — or a generated unique name (the file's `hashName()`, else
   * a random 40-hex name) when omitted — returning the stored relative path. The `putFile`
   * equivalent.
   */
  putFile(dir: string, file: PutableFile, name?: string): Promise<string>
  /** Store `file` in `dir` under `name`, returning the stored relative path. The `putFileAs` equivalent. */
  putFileAs(dir: string, file: PutableFile, name: string): Promise<string>
  /** A {@link Readable} over a file's bytes. Rejects when the file is missing. The `readStream` equivalent. */
  readStream(path: string): Promise<Readable>
  /**
   * Write a {@link Readable}'s bytes to a file, resolving once fully flushed. The `writeStream`
   * equivalent.
   */
  writeStream(path: string, stream: Readable): Promise<boolean>
  /** The file's {@link Visibility}. Rejects when the path is missing. The `getVisibility` equivalent. */
  getVisibility(path: string): Promise<Visibility>
  /**
   * Set a path's {@link Visibility}. On a local disk this maps to permission bits (files
   * `0644`/`0600`, directories `0755`/`0700`). The `setVisibility` equivalent.
   */
  setVisibility(path: string, visibility: Visibility): Promise<boolean>
  /**
   * Hex digest of a file's bytes using `options.algo` (default `md5`) via `node:crypto`. Rejects
   * when the file is missing. The `checksum` equivalent.
   */
  checksum(path: string, options?: ChecksumOptions): Promise<string>
  /**
   * The file's MIME type, looked up from its extension (falling back to
   * `application/octet-stream`). Rejects when the file is missing. The `mimeType` equivalent.
   */
  mimeType(path: string): Promise<string>
  /**
   * The public URL for a file — the disk's configured `urlBase` joined with the path. Throws when
   * the disk has no `urlBase` configured. The `url` equivalent.
   */
  url(path: string): string
  /**
   * A signed, expiring URL for a file: {@link Disk.url} plus `expires` (ms timestamp) and
   * `signature` (HMAC-SHA256) query parameters, verifiable with
   * {@link import('./signed-url').verifyTemporaryUrl}. The `temporaryUrl` equivalent.
   */
  temporaryUrl(path: string, expiresAt: Date | number, options: TemporaryUrlOptions): string
  /** Whether a file or directory exists at `path`. The `exists` equivalent. */
  exists(path: string): Promise<boolean>
  /** Inverse of {@link Disk.exists}. The `missing` equivalent. */
  missing(path: string): Promise<boolean>
  /** Whether a *file* exists at `path`. The `isFile` equivalent. */
  isFile(path: string): Promise<boolean>
  /** Whether a *directory* exists at `path`. The `isDirectory` equivalent. */
  isDirectory(path: string): Promise<boolean>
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
  /**
   * Atomically replace a file's contents (write-to-temp + rename on a local disk) so readers never
   * observe a partial write. The `replace` equivalent.
   */
  replace(path: string, contents: string | Buffer): Promise<boolean>
  /** Relative paths of the files directly within `dir` (non-recursive). The `files` equivalent. */
  files(dir?: string): Promise<string[]>
  /** Relative paths of every file under `dir`, recursively. The `allFiles` equivalent. */
  allFiles(dir?: string): Promise<string[]>
  /**
   * Relative paths of every file matching the glob `pattern` (`*`, `**`, `?` — see
   * {@link import('./glob').globToRegExp}), sorted. The `glob` equivalent over relative keys.
   */
  glob(pattern: string): Promise<string[]>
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
