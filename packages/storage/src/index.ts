/**
 * @plinthjs/storage — the Laravel `Illuminate\Filesystem` equivalent.
 *
 * A swappable {@link Disk} contract with two drivers: the fully deterministic in-memory
 * {@link MemoryDisk} (for tests and ephemeral use) and {@link LocalDisk} over `node:fs`, rooted at
 * a base directory with path-traversal confinement. {@link FilesystemManager} resolves named disks
 * with a configurable default — the `Storage::disk(...)` facade equivalent.
 */
import { MemoryDisk } from './disk'
import { FilesystemManager } from './manager'

/** The Plinth version this build of `storage` ships with. */
export const VERSION = '0.1.0'

/**
 * Convenience: a {@link FilesystemManager} whose default disk is a fresh {@link MemoryDisk}. The
 * Laravel `Storage::fake()` quick-start equivalent for tests and scratch work.
 */
export function memoryFilesystem(): FilesystemManager {
  return new FilesystemManager({ default: 'memory', disks: { memory: new MemoryDisk() } })
}

export {
  type ChecksumOptions,
  type Disk,
  FileNotFoundError,
  MemoryDisk,
  type MemoryDiskOptions,
  normalizeKey,
  normalizeSegments,
  PathTraversalError,
  type PutableFile,
  type PutOptions,
  type TemporaryUrlOptions,
  type UploadedFileLike,
  type Visibility,
} from './disk'
export { fake, FakeDisk } from './fake'
export { globToRegExp } from './glob'
export { LocalDisk, type LocalDiskOptions } from './local-disk'
export { createFilesystemManager, FilesystemManager, type FilesystemManagerConfig } from './manager'
export { ScopedDisk } from './scoped-disk'
export {
  createTemporaryUrl,
  type TemporaryUrlParts,
  verifyTemporaryUrl,
  type VerifyTemporaryUrlOptions,
} from './signed-url'
