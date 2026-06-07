import { describe, expect, it, vi } from 'vitest'

import {
  FileNotFoundError,
  MemoryDisk,
  normalizeKey,
  normalizeSegments,
  PathTraversalError,
} from './disk'

describe('normalizeSegments', () => {
  it('splits a plain path into segments', () => {
    expect(normalizeSegments('a/b/c')).toEqual(['a', 'b', 'c'])
  })

  it('collapses empty segments and leading slashes', () => {
    expect(normalizeSegments('/a//b/')).toEqual(['a', 'b'])
  })

  it('drops single-dot segments', () => {
    expect(normalizeSegments('a/./b')).toEqual(['a', 'b'])
  })

  it('resolves double-dot segments within the path', () => {
    expect(normalizeSegments('a/b/../c')).toEqual(['a', 'c'])
  })

  it('returns null when a double-dot escapes the root', () => {
    expect(normalizeSegments('../etc/passwd')).toBeNull()
    expect(normalizeSegments('a/../../b')).toBeNull()
  })

  it('treats backslashes as separators too', () => {
    expect(normalizeSegments(String.raw`a\b\c`)).toEqual(['a', 'b', 'c'])
  })

  it('normalizes the empty/root path to no segments', () => {
    expect(normalizeSegments('')).toEqual([])
    expect(normalizeSegments('/')).toEqual([])
  })
})

describe('normalizeKey', () => {
  it('joins segments with a forward slash', () => {
    expect(normalizeKey('/a//b/../c')).toBe('a/c')
  })

  it('returns null on traversal', () => {
    expect(normalizeKey('../x')).toBeNull()
  })
})

describe('MemoryDisk', () => {
  it('puts and gets a file', async () => {
    const disk = new MemoryDisk()
    expect(await disk.put('a.txt', 'hello')).toBe(true)
    expect(await disk.get('a.txt')).toBe('hello')
  })

  it('normalizes paths so equivalent forms hit the same file', async () => {
    const disk = new MemoryDisk()
    await disk.put('/dir//a.txt', 'x')
    expect(await disk.get('dir/a.txt')).toBe('x')
  })

  it('get rejects a missing file with FileNotFoundError', async () => {
    const disk = new MemoryDisk()
    await expect(disk.get('nope.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('exists reports files and missing reports their absence', async () => {
    const disk = new MemoryDisk()
    expect(await disk.exists('a.txt')).toBe(false)
    expect(await disk.missing('a.txt')).toBe(true)
    await disk.put('a.txt', 'x')
    expect(await disk.exists('a.txt')).toBe(true)
    expect(await disk.missing('a.txt')).toBe(false)
  })

  it('exists is true for the implicit root', async () => {
    const disk = new MemoryDisk()
    expect(await disk.exists('')).toBe(true)
    expect(await disk.exists('/')).toBe(true)
  })

  it('exists reports implicit parent directories of a file', async () => {
    const disk = new MemoryDisk()
    await disk.put('a/b/c.txt', 'x')
    expect(await disk.exists('a')).toBe(true)
    expect(await disk.exists('a/b')).toBe(true)
  })

  it('delete removes a file and reports whether it existed', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.txt', 'x')
    expect(await disk.delete('a.txt')).toBe(true)
    expect(await disk.exists('a.txt')).toBe(false)
    expect(await disk.delete('a.txt')).toBe(false)
  })

  it('copies a file leaving the source intact', async () => {
    const disk = new MemoryDisk()
    await disk.put('from.txt', 'data')
    expect(await disk.copy('from.txt', 'nested/to.txt')).toBe(true)
    expect(await disk.get('nested/to.txt')).toBe('data')
    expect(await disk.get('from.txt')).toBe('data')
  })

  it('copy rejects when the source is missing', async () => {
    const disk = new MemoryDisk()
    await expect(disk.copy('missing.txt', 'x.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('moves a file, removing the source', async () => {
    const disk = new MemoryDisk()
    await disk.put('from.txt', 'data')
    expect(await disk.move('from.txt', 'to.txt')).toBe(true)
    expect(await disk.get('to.txt')).toBe('data')
    expect(await disk.exists('from.txt')).toBe(false)
  })

  it('size returns the byte length (utf8)', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.txt', 'abc')
    expect(await disk.size('a.txt')).toBe(3)
    await disk.put('u.txt', 'é') // 2 bytes in utf8
    expect(await disk.size('u.txt')).toBe(2)
  })

  it('size rejects a missing file', async () => {
    const disk = new MemoryDisk()
    await expect(disk.size('missing.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('lastModified returns a millisecond timestamp stamped on write', async () => {
    const disk = new MemoryDisk()
    const before = Date.now()
    await disk.put('a.txt', 'x')
    const mtime = await disk.lastModified('a.txt')
    expect(mtime).toBeGreaterThanOrEqual(before)
    expect(mtime).toBeLessThanOrEqual(Date.now())
  })

  it('lastModified is refreshed by a subsequent write', async () => {
    vi.useFakeTimers()
    try {
      const disk = new MemoryDisk()
      vi.setSystemTime(new Date(1000))
      await disk.put('a.txt', 'one')
      expect(await disk.lastModified('a.txt')).toBe(1000)
      vi.setSystemTime(new Date(5000))
      await disk.append('a.txt', 'two')
      expect(await disk.lastModified('a.txt')).toBe(5000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lastModified rejects a missing file', async () => {
    const disk = new MemoryDisk()
    await expect(disk.lastModified('missing.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('lastModified rejects after the file is deleted', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.txt', 'x')
    await disk.delete('a.txt')
    await expect(disk.lastModified('a.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('append creates the file when absent and concatenates afterwards', async () => {
    const disk = new MemoryDisk()
    expect(await disk.append('log.txt', 'a')).toBe(true)
    await disk.append('log.txt', 'b')
    expect(await disk.get('log.txt')).toBe('ab')
  })

  it('prepend creates the file when absent and prepends afterwards', async () => {
    const disk = new MemoryDisk()
    await disk.put('log.txt', 'b')
    await disk.prepend('log.txt', 'a')
    expect(await disk.get('log.txt')).toBe('ab')
  })

  it('prepend on an absent file just writes the data', async () => {
    const disk = new MemoryDisk()
    await disk.prepend('new.txt', 'head')
    expect(await disk.get('new.txt')).toBe('head')
  })

  it('files lists only direct children, sorted', async () => {
    const disk = new MemoryDisk()
    await disk.put('b.txt', '1')
    await disk.put('a.txt', '2')
    await disk.put('sub/c.txt', '3')
    expect(await disk.files()).toEqual(['a.txt', 'b.txt'])
  })

  it('files within a subdirectory lists only that level', async () => {
    const disk = new MemoryDisk()
    await disk.put('dir/a.txt', '1')
    await disk.put('dir/sub/b.txt', '2')
    expect(await disk.files('dir')).toEqual(['dir/a.txt'])
  })

  it('allFiles lists every file recursively, sorted', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.txt', '1')
    await disk.put('dir/b.txt', '2')
    await disk.put('dir/sub/c.txt', '3')
    expect(await disk.allFiles()).toEqual(['a.txt', 'dir/b.txt', 'dir/sub/c.txt'])
  })

  it('allFiles scoped to a subdirectory recurses under it only', async () => {
    const disk = new MemoryDisk()
    await disk.put('top.txt', '0')
    await disk.put('dir/b.txt', '1')
    await disk.put('dir/sub/c.txt', '2')
    expect(await disk.allFiles('dir')).toEqual(['dir/b.txt', 'dir/sub/c.txt'])
  })

  it('directories lists direct child directories, sorted', async () => {
    const disk = new MemoryDisk()
    await disk.put('alpha/x.txt', '1')
    await disk.put('beta/y.txt', '2')
    await disk.put('beta/deep/z.txt', '3')
    expect(await disk.directories()).toEqual(['alpha', 'beta'])
    expect(await disk.directories('beta')).toEqual(['beta/deep'])
  })

  it('makeDirectory creates an empty directory that exists and lists', async () => {
    const disk = new MemoryDisk()
    expect(await disk.makeDirectory('empty/nested')).toBe(true)
    expect(await disk.exists('empty/nested')).toBe(true)
    expect(await disk.directories()).toEqual(['empty'])
    expect(await disk.directories('empty')).toEqual(['empty/nested'])
    expect(await disk.files('empty/nested')).toEqual([])
  })

  it('deleteDirectory removes the directory and everything beneath it', async () => {
    const disk = new MemoryDisk()
    await disk.put('keep.txt', '0')
    await disk.put('dir/a.txt', '1')
    await disk.put('dir/sub/b.txt', '2')
    await disk.makeDirectory('dir/empty')
    expect(await disk.deleteDirectory('dir')).toBe(true)
    expect(await disk.exists('dir')).toBe(false)
    expect(await disk.exists('dir/sub')).toBe(false)
    expect(await disk.allFiles()).toEqual(['keep.txt'])
  })

  it('path returns an absolute-style normalized location', async () => {
    const disk = new MemoryDisk()
    expect(disk.path('/a//b/../c')).toBe('/a/c')
  })

  it('rejects path traversal on read', async () => {
    const disk = new MemoryDisk()
    await expect(disk.get('../escape.txt')).rejects.toBeInstanceOf(PathTraversalError)
  })

  it('rejects path traversal on write', async () => {
    const disk = new MemoryDisk()
    await expect(disk.put('a/../../escape.txt', 'x')).rejects.toBeInstanceOf(PathTraversalError)
  })

  it('rejects path traversal on path()', () => {
    const disk = new MemoryDisk()
    expect(() => disk.path('../escape')).toThrow(PathTraversalError)
  })

  it('scope returns a Disk rooted at the prefix', async () => {
    const disk = new MemoryDisk()
    const scoped = disk.scope('tenant-1')
    await scoped.put('a.txt', 'x')
    // The write landed beneath the prefix on the parent disk.
    expect(await disk.get('tenant-1/a.txt')).toBe('x')
    // And the scoped disk reads it back by the relative key.
    expect(await scoped.get('a.txt')).toBe('x')
  })
})
