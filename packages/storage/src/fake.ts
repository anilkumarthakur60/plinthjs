/**
 * Testing helpers — a {@link FakeDisk} that behaves exactly like a {@link MemoryDisk} but adds the
 * storage assertions tests reach for. The Laravel `Storage::fake()` equivalent: swap it in for a
 * real disk (or register it via `FilesystemManager.fake()`), exercise the code under test, then
 * assert with {@link FakeDisk.assertExists}/{@link FakeDisk.assertMissing}/
 * {@link FakeDisk.assertCount} — mirroring how `@plinthjs/mail`'s `FakeMailer` and the other Plinth
 * fakes pair a drop-in implementation with `assert*` methods.
 */
import { MemoryDisk } from './disk'

import type { MemoryDiskOptions } from './disk'

/**
 * `FakeDisk` — a {@link MemoryDisk} with assertions, the Laravel `Storage::fake()` disk
 * equivalent. All disk operations are inherited unchanged; the `assert*` methods throw descriptive
 * errors when an expectation fails (they are async because the {@link MemoryDisk} API is).
 */
export class FakeDisk extends MemoryDisk {
  /**
   * Assert that every given path exists on the disk — the Laravel `Storage::assertExists()`
   * equivalent. Throws listing the missing paths when any are absent.
   */
  async assertExists(path: string | string[]): Promise<void> {
    const paths = Array.isArray(path) ? path : [path]
    const absent: string[] = []
    for (const candidate of paths) {
      if (await this.missing(candidate)) absent.push(candidate)
    }
    if (absent.length > 0) {
      throw new Error(`Expected [${absent.join(', ')}] to exist on the disk, but it does not.`)
    }
  }

  /**
   * Assert that none of the given paths exist on the disk — the Laravel `Storage::assertMissing()`
   * equivalent. Throws listing the present paths when any exist.
   */
  async assertMissing(path: string | string[]): Promise<void> {
    const paths = Array.isArray(path) ? path : [path]
    const present: string[] = []
    for (const candidate of paths) {
      if (await this.exists(candidate)) present.push(candidate)
    }
    if (present.length > 0) {
      throw new Error(
        `Expected [${present.join(', ')}] to be missing from the disk, but it exists.`,
      )
    }
  }

  /**
   * Assert that `dir` holds exactly `count` files (direct children; pass `recursive` to count the
   * whole subtree) — the Laravel `Storage::assertCount()` equivalent.
   */
  async assertCount(dir: string, count: number, recursive = false): Promise<void> {
    const found = recursive ? await this.allFiles(dir) : await this.files(dir)
    if (found.length !== count) {
      const names = found.length > 0 ? ` Found: [${found.join(', ')}].` : ''
      throw new Error(
        `Expected [${dir === '' ? '/' : dir}] to contain ${String(count)} file(s), but it contains ${String(found.length)}.${names}`,
      )
    }
  }
}

/** Create a {@link FakeDisk} — the `Storage::fake()` convenience factory equivalent. */
export function fake(options: MemoryDiskOptions = {}): FakeDisk {
  return new FakeDisk(options)
}
