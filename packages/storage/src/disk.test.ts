import { Readable } from 'node:stream'

import { describe, expect, it, vi } from 'vitest'

import {
  FileNotFoundError,
  MemoryDisk,
  normalizeKey,
  normalizeSegments,
  PathTraversalError,
} from './disk'
import { verifyTemporaryUrl } from './signed-url'

/** Drain a Readable into a single Buffer. */
async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream as AsyncIterable<string | Uint8Array>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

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

  it('json parses a JSON file and rejects missing/invalid ones', async () => {
    const disk = new MemoryDisk()
    await disk.put('config.json', '{"name":"plinth","count":2}')
    expect(await disk.json('config.json')).toEqual({ name: 'plinth', count: 2 })
    await expect(disk.json('missing.json')).rejects.toBeInstanceOf(FileNotFoundError)
    await disk.put('broken.json', '{nope')
    await expect(disk.json('broken.json')).rejects.toBeInstanceOf(SyntaxError)
  })

  it('put accepts a Buffer and preserves the bytes', async () => {
    const disk = new MemoryDisk()
    const bytes = Buffer.from([0, 1, 2, 255])
    await disk.put('raw.bin', bytes)
    expect(await collect(await disk.readStream('raw.bin'))).toEqual(bytes)
    expect(await disk.size('raw.bin')).toBe(4)
  })

  it('replace swaps a file contents in place', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.txt', 'old')
    expect(await disk.replace('a.txt', 'new')).toBe(true)
    expect(await disk.get('a.txt')).toBe('new')
    await disk.replace('fresh.txt', 'hi')
    expect(await disk.get('fresh.txt')).toBe('hi')
  })

  it('isFile and isDirectory distinguish entry kinds', async () => {
    const disk = new MemoryDisk()
    await disk.put('dir/a.txt', 'x')
    expect(await disk.isFile('dir/a.txt')).toBe(true)
    expect(await disk.isFile('dir')).toBe(false)
    expect(await disk.isDirectory('dir')).toBe(true)
    expect(await disk.isDirectory('')).toBe(true)
    expect(await disk.isDirectory('dir/a.txt')).toBe(false)
    expect(await disk.isFile('nope')).toBe(false)
  })
})

describe('MemoryDisk putFile/putFileAs', () => {
  it('putFileAs stores string and Buffer contents under the given name', async () => {
    const disk = new MemoryDisk()
    expect(await disk.putFileAs('uploads', 'hello', 'a.txt')).toBe('uploads/a.txt')
    expect(await disk.get('uploads/a.txt')).toBe('hello')
    expect(await disk.putFileAs('uploads', Buffer.from('bytes'), 'b.bin')).toBe('uploads/b.bin')
    expect(await disk.get('uploads/b.bin')).toBe('bytes')
  })

  it('putFile uses the uploaded file hashName when no name is given', async () => {
    const disk = new MemoryDisk()
    const upload = { hashName: () => 'abc123.png', buffer: () => Buffer.from('png-bytes') }
    expect(await disk.putFile('avatars', upload)).toBe('avatars/abc123.png')
    expect(await disk.get('avatars/abc123.png')).toBe('png-bytes')
  })

  it('putFile generates a random 40-hex name preserving the original extension', async () => {
    const disk = new MemoryDisk()
    const upload = { getClientOriginalName: () => 'photo.PNG', get: () => Buffer.from('img') }
    const stored = await disk.putFile('avatars', upload)
    expect(stored).toMatch(/^avatars\/[0-9a-f]{40}\.png$/)
    expect(await disk.get(stored)).toBe('img')
  })

  it('putFile names raw string content with a bare random 40-hex name', async () => {
    const disk = new MemoryDisk()
    const stored = await disk.putFile('blobs', 'raw')
    expect(stored).toMatch(/^blobs\/[0-9a-f]{40}$/)
    expect(await disk.get(stored)).toBe('raw')
  })

  it('putFile rejects an upload without a contents accessor', async () => {
    const disk = new MemoryDisk()
    await expect(disk.putFile('up', {}, 'a.txt')).rejects.toBeInstanceOf(TypeError)
  })
})

describe('MemoryDisk streams', () => {
  it('round-trips bytes through writeStream and readStream', async () => {
    const disk = new MemoryDisk()
    const bytes = Buffer.from([0, 1, 2, 3, 254, 255])
    await disk.writeStream('stream/data.bin', Readable.from([bytes]))
    expect(await collect(await disk.readStream('stream/data.bin'))).toEqual(bytes)
  })

  it('writeStream concatenates string and buffer chunks', async () => {
    const disk = new MemoryDisk()
    await disk.writeStream('log.txt', Readable.from(['hello ', Buffer.from('world')]))
    expect(await disk.get('log.txt')).toBe('hello world')
  })

  it('readStream rejects a missing file with FileNotFoundError', async () => {
    const disk = new MemoryDisk()
    await expect(disk.readStream('missing.bin')).rejects.toBeInstanceOf(FileNotFoundError)
  })
})

describe('MemoryDisk visibility', () => {
  it('defaults to public and stores the flag set by setVisibility', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.txt', 'x')
    expect(await disk.getVisibility('a.txt')).toBe('public')
    await disk.setVisibility('a.txt', 'private')
    expect(await disk.getVisibility('a.txt')).toBe('private')
  })

  it('put applies a visibility option and copy carries it over', async () => {
    const disk = new MemoryDisk()
    await disk.put('locked.txt', 'x', { visibility: 'private' })
    expect(await disk.getVisibility('locked.txt')).toBe('private')
    await disk.copy('locked.txt', 'copy.txt')
    expect(await disk.getVisibility('copy.txt')).toBe('private')
  })

  it('tracks visibility on directories too', async () => {
    const disk = new MemoryDisk()
    await disk.makeDirectory('vault')
    await disk.setVisibility('vault', 'private')
    expect(await disk.getVisibility('vault')).toBe('private')
  })

  it('visibility calls on a missing path reject with FileNotFoundError', async () => {
    const disk = new MemoryDisk()
    await expect(disk.getVisibility('nope.txt')).rejects.toBeInstanceOf(FileNotFoundError)
    await expect(disk.setVisibility('nope.txt', 'public')).rejects.toBeInstanceOf(FileNotFoundError)
  })
})

describe('MemoryDisk checksum and mimeType', () => {
  it('checksum defaults to md5 and supports other node:crypto algorithms', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.txt', 'hello')
    expect(await disk.checksum('a.txt')).toBe('5d41402abc4b2a76b9719d911017c592')
    expect(await disk.checksum('a.txt', { algo: 'sha256' })).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    )
    await expect(disk.checksum('missing.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('mimeType maps known extensions and falls back to octet-stream', async () => {
    const disk = new MemoryDisk()
    await disk.put('a.json', '{}')
    await disk.put('clip.mp4', 'x')
    await disk.put('blob.weird', 'x')
    expect(await disk.mimeType('a.json')).toBe('application/json')
    expect(await disk.mimeType('clip.mp4')).toBe('video/mp4')
    expect(await disk.mimeType('blob.weird')).toBe('application/octet-stream')
    await expect(disk.mimeType('missing.png')).rejects.toBeInstanceOf(FileNotFoundError)
  })
})

describe('MemoryDisk urls', () => {
  it('url joins the configured urlBase with the normalized path', () => {
    const disk = new MemoryDisk({ urlBase: '/storage/' })
    expect(disk.url('avatars/a.png')).toBe('/storage/avatars/a.png')
    expect(disk.url('/avatars//b.png')).toBe('/storage/avatars/b.png')
  })

  it('url throws a clear error when urlBase is unconfigured', () => {
    const disk = new MemoryDisk()
    expect(() => disk.url('a.png')).toThrow(/urlBase/)
  })

  it('temporaryUrl round-trips, expires, and rejects tampering', () => {
    const disk = new MemoryDisk({ urlBase: '/storage' })
    const url = disk.temporaryUrl('a.png', Date.now() + 60_000, { key: 'secret' })
    expect(verifyTemporaryUrl(url, { key: 'secret' })).toBe(true)
    expect(verifyTemporaryUrl(url.replace('a.png', 'b.png'), { key: 'secret' })).toBe(false)
    const expired = disk.temporaryUrl('a.png', Date.now() - 1000, { key: 'secret' })
    expect(verifyTemporaryUrl(expired, { key: 'secret' })).toBe(false)
  })
})

/** A {@link MemoryDisk} pre-seeded with a small tree for the glob tests. */
async function seeded(): Promise<MemoryDisk> {
  const disk = new MemoryDisk()
  await disk.put('a.txt', '1')
  await disk.put('b.md', '2')
  await disk.put('docs/c.txt', '3')
  await disk.put('docs/deep/d.txt', '4')
  await disk.put('docs/deep/e.log', '5')
  return disk
}

describe('MemoryDisk glob', () => {
  it('* matches within a single segment only', async () => {
    const disk = await seeded()
    expect(await disk.glob('*.txt')).toEqual(['a.txt'])
    expect(await disk.glob('docs/*.txt')).toEqual(['docs/c.txt'])
  })

  it('** spans directories, including zero', async () => {
    const disk = await seeded()
    expect(await disk.glob('**/*.txt')).toEqual(['a.txt', 'docs/c.txt', 'docs/deep/d.txt'])
    expect(await disk.glob('docs/**')).toEqual(['docs/c.txt', 'docs/deep/d.txt', 'docs/deep/e.log'])
    expect(await disk.glob('docs/**/?.log')).toEqual(['docs/deep/e.log'])
  })

  it('? matches exactly one character and literals are escaped', async () => {
    const disk = await seeded()
    expect(await disk.glob('?.md')).toEqual(['b.md'])
    await disk.put('w(1).txt', 'x')
    expect(await disk.glob('w(?).txt')).toEqual(['w(1).txt'])
  })
})
