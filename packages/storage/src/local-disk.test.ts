import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'
import { Readable } from 'node:stream'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FileNotFoundError, PathTraversalError } from './disk'
import { LocalDisk } from './local-disk'
import { verifyTemporaryUrl } from './signed-url'

/** Drain a Readable into a single Buffer. */
async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream as AsyncIterable<string | Uint8Array>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

let root: string
let disk: LocalDisk

beforeEach(async () => {
  // A unique temp directory per test under the OS temp dir - local only, never the network.
  root = await mkdtemp(nodePath.join(tmpdir(), 'plinth-storage-'))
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

  it('json parses a JSON file', async () => {
    await disk.put('config.json', '{"name":"plinth","count":2}')
    expect(await disk.json('config.json')).toEqual({ name: 'plinth', count: 2 })
  })

  it('json rejects a missing file with FileNotFoundError', async () => {
    await expect(disk.json('missing.json')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('json rejects invalid JSON', async () => {
    await disk.put('broken.json', '{nope')
    await expect(disk.json('broken.json')).rejects.toBeInstanceOf(SyntaxError)
  })

  it('put accepts a Buffer and preserves the bytes', async () => {
    const bytes = Buffer.from([0, 1, 2, 255])
    await disk.put('bin/raw.bin', bytes)
    expect(await collect(await disk.readStream('bin/raw.bin'))).toEqual(bytes)
  })

  it('replace atomically swaps contents and leaves no temp files', async () => {
    await disk.put('a.txt', 'old')
    expect(await disk.replace('a.txt', 'new')).toBe(true)
    expect(await disk.get('a.txt')).toBe('new')
    const entries = await readdir(root)
    expect(entries.filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('replace creates the file (and parents) when absent', async () => {
    await disk.replace('deep/fresh.txt', 'hi')
    expect(await disk.get('deep/fresh.txt')).toBe('hi')
  })

  it('isFile and isDirectory distinguish entry kinds', async () => {
    await disk.put('dir/a.txt', 'x')
    expect(await disk.isFile('dir/a.txt')).toBe(true)
    expect(await disk.isFile('dir')).toBe(false)
    expect(await disk.isDirectory('dir')).toBe(true)
    expect(await disk.isDirectory('dir/a.txt')).toBe(false)
    expect(await disk.isFile('nope')).toBe(false)
    expect(await disk.isDirectory('nope')).toBe(false)
  })
})

describe('LocalDisk putFile/putFileAs', () => {
  it('putFileAs stores string and Buffer contents under the given name', async () => {
    expect(await disk.putFileAs('uploads', 'hello', 'a.txt')).toBe('uploads/a.txt')
    expect(await disk.get('uploads/a.txt')).toBe('hello')
    expect(await disk.putFileAs('uploads', Buffer.from('bytes'), 'b.bin')).toBe('uploads/b.bin')
    expect(await disk.get('uploads/b.bin')).toBe('bytes')
  })

  it('putFile uses the uploaded file hashName when no name is given', async () => {
    const upload = {
      hashName: () => 'abc123.png',
      buffer: () => Buffer.from('png-bytes'),
    }
    expect(await disk.putFile('avatars', upload)).toBe('avatars/abc123.png')
    expect(await disk.get('avatars/abc123.png')).toBe('png-bytes')
  })

  it('putFile generates a random 40-hex name preserving the original extension', async () => {
    const upload = {
      getClientOriginalName: () => 'photo.PNG',
      get: () => Buffer.from('img'),
    }
    const stored = await disk.putFile('avatars', upload)
    expect(stored).toMatch(/^avatars\/[0-9a-f]{40}\.png$/)
    expect(await disk.get(stored)).toBe('img')
  })

  it('putFile names raw Buffer content with a bare random 40-hex name', async () => {
    const stored = await disk.putFile('blobs', Buffer.from('raw'))
    expect(stored).toMatch(/^blobs\/[0-9a-f]{40}$/)
    expect(await disk.get(stored)).toBe('raw')
  })

  it('putFile honours an explicit name over hashName', async () => {
    const upload = { hashName: () => 'ignored.png', buffer: () => Buffer.from('x') }
    expect(await disk.putFile('up', upload, 'chosen.png')).toBe('up/chosen.png')
  })

  it('putFile rejects an upload without a contents accessor', async () => {
    await expect(disk.putFile('up', {}, 'a.txt')).rejects.toBeInstanceOf(TypeError)
  })
})

describe('LocalDisk streams', () => {
  it('round-trips bytes through writeStream and readStream', async () => {
    const bytes = Buffer.from([0, 1, 2, 3, 254, 255])
    await disk.writeStream('stream/data.bin', Readable.from([bytes]))
    expect(await collect(await disk.readStream('stream/data.bin'))).toEqual(bytes)
  })

  it('writeStream concatenates multiple chunks and creates parents', async () => {
    await disk.writeStream('deep/log.txt', Readable.from(['hello ', 'world']))
    expect(await disk.get('deep/log.txt')).toBe('hello world')
  })

  it('readStream rejects a missing file with FileNotFoundError', async () => {
    await expect(disk.readStream('missing.bin')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('readStream rejects a directory path', async () => {
    await disk.makeDirectory('dir')
    await expect(disk.readStream('dir')).rejects.toBeInstanceOf(FileNotFoundError)
  })
})

describe('LocalDisk visibility', () => {
  it('setVisibility private/public maps to permission bits on files', async () => {
    await disk.put('secret.txt', 'x')
    await disk.setVisibility('secret.txt', 'private')
    // chmod ignores the umask; still, assert only the bits visibility owns.
    let stats = await stat(disk.path('secret.txt'))
    expect(stats.mode & 0o077).toBe(0)
    expect(await disk.getVisibility('secret.txt')).toBe('private')

    await disk.setVisibility('secret.txt', 'public')
    stats = await stat(disk.path('secret.txt'))
    expect(stats.mode & 0o044).toBe(0o044)
    expect(await disk.getVisibility('secret.txt')).toBe('public')
  })

  it('setVisibility uses directory modes for directories', async () => {
    await disk.makeDirectory('vault')
    await disk.setVisibility('vault', 'private')
    let stats = await stat(disk.path('vault'))
    expect(stats.mode & 0o077).toBe(0)
    expect(await disk.getVisibility('vault')).toBe('private')

    await disk.setVisibility('vault', 'public')
    stats = await stat(disk.path('vault'))
    expect(stats.mode & 0o055).toBe(0o055)
    expect(await disk.getVisibility('vault')).toBe('public')
  })

  it('put applies a visibility option to the written file', async () => {
    await disk.put('locked.txt', 'x', { visibility: 'private' })
    expect(await disk.getVisibility('locked.txt')).toBe('private')
    await disk.put('open.txt', 'x', { visibility: 'public' })
    expect(await disk.getVisibility('open.txt')).toBe('public')
  })

  it('visibility calls on a missing path reject with FileNotFoundError', async () => {
    await expect(disk.getVisibility('nope.txt')).rejects.toBeInstanceOf(FileNotFoundError)
    await expect(disk.setVisibility('nope.txt', 'public')).rejects.toBeInstanceOf(FileNotFoundError)
  })
})

describe('LocalDisk checksum and mimeType', () => {
  it('checksum defaults to md5 and supports other node:crypto algorithms', async () => {
    await disk.put('a.txt', 'hello')
    expect(await disk.checksum('a.txt')).toBe('5d41402abc4b2a76b9719d911017c592')
    expect(await disk.checksum('a.txt', { algo: 'sha256' })).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    )
  })

  it('checksum rejects a missing file', async () => {
    await expect(disk.checksum('missing.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('mimeType maps known extensions and falls back to octet-stream', async () => {
    await disk.put('img/a.PNG', 'x')
    await disk.put('notes.md', 'x')
    await disk.put('blob.weird', 'x')
    expect(await disk.mimeType('img/a.PNG')).toBe('image/png')
    expect(await disk.mimeType('notes.md')).toBe('text/markdown')
    expect(await disk.mimeType('blob.weird')).toBe('application/octet-stream')
  })

  it('mimeType rejects a missing file', async () => {
    await expect(disk.mimeType('missing.png')).rejects.toBeInstanceOf(FileNotFoundError)
  })
})

describe('LocalDisk urls', () => {
  it('url joins the configured urlBase with the normalized path', () => {
    const publicDisk = new LocalDisk({ root, urlBase: '/storage/' })
    expect(publicDisk.url('avatars/a.png')).toBe('/storage/avatars/a.png')
    expect(publicDisk.url('/avatars//b.png')).toBe('/storage/avatars/b.png')
  })

  it('url throws a clear error when urlBase is unconfigured', () => {
    expect(() => disk.url('a.png')).toThrow(/urlBase/)
  })

  it('temporaryUrl round-trips through verifyTemporaryUrl', () => {
    const publicDisk = new LocalDisk({ root, urlBase: '/storage' })
    const url = publicDisk.temporaryUrl('a.png', Date.now() + 60_000, { key: 'secret' })
    expect(url).toMatch(/^\/storage\/a\.png\?expires=\d+&signature=[0-9a-f]{64}$/)
    expect(verifyTemporaryUrl(url, { key: 'secret' })).toBe(true)
  })

  it('temporaryUrl signed under an absolute base verifies by pathname', () => {
    const cdnDisk = new LocalDisk({ root, urlBase: 'https://cdn.test/storage' })
    const url = cdnDisk.temporaryUrl('a.png', Date.now() + 60_000, { key: 'secret' })
    expect(url.startsWith('https://cdn.test/storage/a.png?')).toBe(true)
    expect(verifyTemporaryUrl(url, { key: 'secret' })).toBe(true)
  })

  it('expired and tampered temporary urls fail verification', () => {
    const publicDisk = new LocalDisk({ root, urlBase: '/storage' })
    const expired = publicDisk.temporaryUrl('a.png', Date.now() - 1000, { key: 'secret' })
    expect(verifyTemporaryUrl(expired, { key: 'secret' })).toBe(false)

    const url = publicDisk.temporaryUrl('a.png', Date.now() + 60_000, { key: 'secret' })
    expect(verifyTemporaryUrl(url.replace('a.png', 'b.png'), { key: 'secret' })).toBe(false)
    expect(verifyTemporaryUrl(url, { key: 'other-key' })).toBe(false)
  })
})

describe('LocalDisk glob', () => {
  beforeEach(async () => {
    await disk.put('a.txt', '1')
    await disk.put('b.md', '2')
    await disk.put('docs/c.txt', '3')
    await disk.put('docs/deep/d.txt', '4')
    await disk.put('docs/deep/e.log', '5')
  })

  it('* matches within a single segment only', async () => {
    expect(await disk.glob('*.txt')).toEqual(['a.txt'])
    expect(await disk.glob('docs/*.txt')).toEqual(['docs/c.txt'])
  })

  it('** spans directories, including zero', async () => {
    expect(await disk.glob('**/*.txt')).toEqual(['a.txt', 'docs/c.txt', 'docs/deep/d.txt'])
    expect(await disk.glob('docs/**')).toEqual(['docs/c.txt', 'docs/deep/d.txt', 'docs/deep/e.log'])
  })

  it('? matches exactly one character', async () => {
    expect(await disk.glob('?.txt')).toEqual(['a.txt'])
    expect(await disk.glob('??.txt')).toEqual([])
  })

  it('literal patterns escape regex specials', async () => {
    await disk.put('weird(1).txt', 'x')
    expect(await disk.glob('weird(1).txt')).toEqual(['weird(1).txt'])
    expect(await disk.glob('weird(?).txt')).toEqual(['weird(1).txt'])
  })
})
