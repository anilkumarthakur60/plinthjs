import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FileNotFoundError, PathTraversalError } from './disk'
import { LocalDisk } from './local-disk'

let root: string
let disk: LocalDisk

beforeEach(async () => {
  // A unique temp directory per test under the OS temp dir — local only, never the network.
  root = await mkdtemp(nodePath.join(tmpdir(), 'mason-storage-'))
  disk = new LocalDisk({ root })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('LocalDisk', () => {
  it('puts and gets a file', async () => {
    expect(await disk.put('a.txt', 'hello')).toBe(true)
    expect(await disk.get('a.txt')).toBe('hello')
  })

  it('put creates missing parent directories', async () => {
    await disk.put('deep/nested/a.txt', 'x')
    expect(await disk.get('deep/nested/a.txt')).toBe('x')
  })

  it('get rejects a missing file with FileNotFoundError', async () => {
    await expect(disk.get('missing.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('exists and missing reflect file presence', async () => {
    expect(await disk.exists('a.txt')).toBe(false)
    expect(await disk.missing('a.txt')).toBe(true)
    await disk.put('a.txt', 'x')
    expect(await disk.exists('a.txt')).toBe(true)
    expect(await disk.missing('a.txt')).toBe(false)
  })

  it('exists reports directories too', async () => {
    await disk.makeDirectory('sub')
    expect(await disk.exists('sub')).toBe(true)
  })

  it('delete removes a file and reports prior existence', async () => {
    await disk.put('a.txt', 'x')
    expect(await disk.delete('a.txt')).toBe(true)
    expect(await disk.exists('a.txt')).toBe(false)
    expect(await disk.delete('a.txt')).toBe(false)
  })

  it('copies a file leaving the source intact', async () => {
    await disk.put('from.txt', 'data')
    expect(await disk.copy('from.txt', 'sub/to.txt')).toBe(true)
    expect(await disk.get('sub/to.txt')).toBe('data')
    expect(await disk.get('from.txt')).toBe('data')
  })

  it('copy rejects a missing source', async () => {
    await expect(disk.copy('nope.txt', 'to.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('moves a file, removing the source', async () => {
    await disk.put('from.txt', 'data')
    expect(await disk.move('from.txt', 'sub/to.txt')).toBe(true)
    expect(await disk.get('sub/to.txt')).toBe('data')
    expect(await disk.exists('from.txt')).toBe(false)
  })

  it('move rejects a missing source', async () => {
    await expect(disk.move('nope.txt', 'to.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('size returns the byte length', async () => {
    await disk.put('a.txt', 'abc')
    expect(await disk.size('a.txt')).toBe(3)
  })

  it('size rejects a missing file', async () => {
    await expect(disk.size('missing.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('lastModified returns the file mtime in milliseconds', async () => {
    const before = Date.now()
    await disk.put('a.txt', 'x')
    const mtime = await disk.lastModified('a.txt')
    // Filesystem mtime resolution is coarse; allow a small slack window either side.
    expect(mtime).toBeGreaterThanOrEqual(before - 2000)
    expect(mtime).toBeLessThanOrEqual(Date.now() + 2000)
  })

  it('lastModified rejects a missing file', async () => {
    await expect(disk.lastModified('missing.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('append creates then concatenates', async () => {
    await disk.append('log.txt', 'a')
    await disk.append('log.txt', 'b')
    expect(await disk.get('log.txt')).toBe('ab')
  })

  it('prepend creates then prepends', async () => {
    await disk.put('log.txt', 'b')
    await disk.prepend('log.txt', 'a')
    expect(await disk.get('log.txt')).toBe('ab')
  })

  it('prepend on a missing file just writes the data', async () => {
    await disk.prepend('new.txt', 'head')
    expect(await disk.get('new.txt')).toBe('head')
  })

  it('files lists only direct children, sorted', async () => {
    await disk.put('b.txt', '1')
    await disk.put('a.txt', '2')
    await disk.put('sub/c.txt', '3')
    expect(await disk.files()).toEqual(['a.txt', 'b.txt'])
  })

  it('files scoped to a subdirectory', async () => {
    await disk.put('dir/a.txt', '1')
    await disk.put('dir/sub/b.txt', '2')
    expect(await disk.files('dir')).toEqual(['dir/a.txt'])
  })

  it('allFiles lists every file recursively, sorted', async () => {
    await disk.put('a.txt', '1')
    await disk.put('dir/b.txt', '2')
    await disk.put('dir/sub/c.txt', '3')
    expect(await disk.allFiles()).toEqual(['a.txt', 'dir/b.txt', 'dir/sub/c.txt'])
  })

  it('directories lists direct child directories, sorted', async () => {
    await disk.makeDirectory('alpha')
    await disk.makeDirectory('beta/deep')
    await disk.put('alpha/x.txt', '1')
    expect(await disk.directories()).toEqual(['alpha', 'beta'])
    expect(await disk.directories('beta')).toEqual(['beta/deep'])
  })

  it('makeDirectory creates an empty directory recursively', async () => {
    expect(await disk.makeDirectory('empty/nested')).toBe(true)
    expect(await disk.exists('empty/nested')).toBe(true)
    expect(await disk.files('empty/nested')).toEqual([])
  })

  it('deleteDirectory removes a directory and its contents', async () => {
    await disk.put('keep.txt', '0')
    await disk.put('dir/a.txt', '1')
    await disk.put('dir/sub/b.txt', '2')
    expect(await disk.deleteDirectory('dir')).toBe(true)
    expect(await disk.exists('dir')).toBe(false)
    expect(await disk.allFiles()).toEqual(['keep.txt'])
  })

  it('files on a missing directory returns an empty list', async () => {
    expect(await disk.files('does/not/exist')).toEqual([])
    expect(await disk.directories('does/not/exist')).toEqual([])
  })

  it('path resolves under the root', async () => {
    expect(disk.path('a/b.txt')).toBe(nodePath.join(root, 'a', 'b.txt'))
    expect(disk.path('')).toBe(root)
  })

  it('scope returns a disk rooted at a sub-path on the real filesystem', async () => {
    const scoped = disk.scope('uploads')
    await scoped.put('a.txt', 'x')
    expect(await disk.get('uploads/a.txt')).toBe('x')
    expect(await scoped.get('a.txt')).toBe('x')
    expect(scoped.path('a.txt')).toBe(nodePath.join(root, 'uploads', 'a.txt'))
  })

  it('confines reads inside the root (rejects traversal)', async () => {
    await expect(disk.get('../escape.txt')).rejects.toBeInstanceOf(PathTraversalError)
  })

  it('confines writes inside the root (rejects traversal)', async () => {
    await expect(disk.put('../../escape.txt', 'x')).rejects.toBeInstanceOf(PathTraversalError)
  })

  it('rejects traversal that dips out and back via ..', async () => {
    await expect(disk.put('a/../../escape.txt', 'x')).rejects.toBeInstanceOf(PathTraversalError)
  })

  it('rejects traversal on path()', () => {
    expect(() => disk.path('../escape')).toThrow(PathTraversalError)
  })

  it('allows interior .. that stays within the root', async () => {
    await disk.put('a/b/c.txt', 'x')
    expect(await disk.get('a/b/../b/c.txt')).toBe('x')
  })
})
