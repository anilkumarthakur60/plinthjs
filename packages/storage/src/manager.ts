/**
 * `FilesystemManager` — resolves and caches named {@link Disk}s with a configurable default. The
 * Laravel `Illuminate\Filesystem\FilesystemManager` equivalent: `Storage::disk('local')`, a default
 * disk for `Storage::put(...)`, and {@link FilesystemManager.addDisk} for registering driver
 * instances. Unlike the database manager, disks are supplied as ready instances (the storage
 * drivers are cheap to construct), so there is no lazy config-driven build step.
 */
import { FakeDisk } from './fake'

import type { Disk } from './disk'

/** The default disk name used when none is configured — Laravel's `'local'` default equivalent. */
const DEFAULT_DISK_NAME = 'local'

/** Options for constructing a {@link FilesystemManager} — the `filesystems.php` config equivalent. */
export interface FilesystemManagerConfig {
  /** Name of the disk used when {@link FilesystemManager.disk} is called without one. */
  default?: string
  /** The named disks, keyed by name. */
  disks?: Record<string, Disk>
}

/**
 * Manages a registry of named {@link Disk}s. The Laravel `Illuminate\Filesystem\FilesystemManager`
 * equivalent — `disk(name?)` resolves a disk (the default when omitted), and `addDisk` registers
 * new ones at runtime.
 */
export class FilesystemManager {
  private readonly disks = new Map<string, Disk>()
  private defaultName: string

  constructor(config: FilesystemManagerConfig = {}) {
    this.defaultName = config.default ?? DEFAULT_DISK_NAME
    if (config.disks) {
      for (const [name, disk] of Object.entries(config.disks)) {
        this.disks.set(name, disk)
      }
    }
  }

  /**
   * Resolve a {@link Disk} by name, falling back to the default when `name` is omitted. The Laravel
   * `Storage::disk($name)` equivalent.
   *
   * @throws if no disk is registered under `name`.
   */
  disk(name?: string): Disk {
    const resolved = name ?? this.defaultName
    const disk = this.disks.get(resolved)
    if (!disk) {
      throw new Error(
        `Filesystem disk [${resolved}] is not configured. Known disks: ${this.diskNames()}.`,
      )
    }
    return disk
  }

  /** Register a {@link Disk} under `name`. The Laravel `FilesystemManager::set`/`extend` equivalent. */
  addDisk(name: string, disk: Disk): this {
    this.disks.set(name, disk)
    return this
  }

  /**
   * Replace the named disk (the default when omitted) with a fresh {@link FakeDisk} and return it
   * — the Laravel `Storage::fake($disk)` equivalent. Subsequent `disk(name)` calls resolve the
   * fake, and its `assert*` helpers verify what the code under test stored.
   */
  fake(name?: string): FakeDisk {
    const resolved = name ?? this.defaultName
    const disk = new FakeDisk()
    this.disks.set(resolved, disk)
    return disk
  }

  /** Set the default disk name. The Laravel `Storage::setDefaultDriver` equivalent. */
  setDefault(name: string): this {
    this.defaultName = name
    return this
  }

  /** Get the default disk name. The Laravel `Storage::getDefaultDriver` equivalent. */
  getDefaultName(): string {
    return this.defaultName
  }

  /** Comma-separated list of known disk names, for error messages. */
  private diskNames(): string {
    const names = [...this.disks.keys()]
    return names.length > 0 ? names.join(', ') : '(none)'
  }
}

/**
 * Convenience factory for a {@link FilesystemManager}. The Laravel service-container binding
 * (`$app->singleton('filesystem', ...)`) equivalent for ad-hoc use.
 */
export function createFilesystemManager(config: FilesystemManagerConfig = {}): FilesystemManager {
  return new FilesystemManager(config)
}
