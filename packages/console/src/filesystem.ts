/**
 * The generator filesystem seam — the slice of `Illuminate\Filesystem\Filesystem` that
 * {@link GeneratorCommand} needs. Generators check whether a target {@link Filesystem.exists} and
 * {@link Filesystem.write} the rendered stub. {@link NodeFilesystem} is the default, backed by
 * `node:fs`; {@link InMemoryFilesystem} captures writes in a `Map` so generation is testable without
 * touching disk.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * The filesystem operations a {@link GeneratorCommand} performs. Kept deliberately tiny so it is
 * trivial to fake in tests — the Laravel `Filesystem` contract narrowed to generation.
 */
export interface Filesystem {
  /** Whether a file already exists at `path`. The `File::exists()` equivalent. */
  exists(path: string): boolean
  /** Write `contents` to `path`, creating parent directories as needed. The `File::put()` equivalent. */
  write(path: string, contents: string): void
}

/**
 * `NodeFilesystem` — the default {@link Filesystem}, backed by `node:fs`. Writes create any missing
 * parent directories first, mirroring Laravel's `makeDirectory` step before `File::put`.
 */
export class NodeFilesystem implements Filesystem {
  /** Whether a file exists at `path` on the real filesystem. */
  exists(path: string): boolean {
    return existsSync(path)
  }

  /** Write `contents` to `path`, creating any missing parent directories first. */
  write(filePath: string, contents: string): void {
    mkdirSync(path.dirname(filePath), { recursive: true })
    writeFileSync(filePath, contents)
  }
}

/**
 * `InMemoryFilesystem` — a {@link Filesystem} that records every write in an internal `Map` instead
 * of touching disk. The test double used to assert on generated file paths and contents without I/O.
 */
export class InMemoryFilesystem implements Filesystem {
  /** Path → written contents for every file created so far. */
  private readonly files = new Map<string, string>()

  /**
   * @param seed Optional pre-existing files, so a test can simulate a target that already exists.
   */
  constructor(seed: Record<string, string> = {}) {
    for (const [path, contents] of Object.entries(seed)) {
      this.files.set(path, contents)
    }
  }

  /** Whether a file has been seeded or written at `path`. */
  exists(path: string): boolean {
    return this.files.has(path)
  }

  /** Record `contents` for `path` in memory. */
  write(path: string, contents: string): void {
    this.files.set(path, contents)
  }

  /** Read back the contents written to `path`, or `undefined` if nothing was written there. */
  get(path: string): string | undefined {
    return this.files.get(path)
  }

  /** Every written path, in insertion order — convenient for assertions. */
  paths(): string[] {
    return [...this.files.keys()]
  }
}
