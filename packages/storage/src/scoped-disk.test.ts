import { Readable } from 'node:stream'

import { describe, expect, it } from 'vitest'

import { MemoryDisk } from './disk'
import { FileNotFoundError, PathTraversalError } from './paths'
import { ScopedDisk } from './scoped-disk'

/** Build a parent {@link MemoryDisk} and a {@link ScopedDisk} rooted at `prefix` over it. */
function scoped(prefix = 'scope'): { parent: MemoryDisk; disk: ScopedDisk } {
  const parent = new MemoryDisk()
  return { parent, disk: new ScopedDisk(parent, prefix) }
}

describe('ScopedDisk', () => {
  it('writes beneath the prefix on the parent and reads back relatively', async () => {
    const { parent, disk } = scoped('tenant')
    expect(await disk.put('a.txt', 'x')).toBe(true)
    expect(await parent.get('tenant/a.txt')).toBe('x')
    expect(await disk.get('a.txt')).toBe('x')
  })

  it('nested paths resolve under the prefix', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.put('dir/sub/a.txt', 'x')
    expect(await parent.exists('tenant/dir/sub/a.txt')).toBe(true)
    expect(await disk.exists('dir/sub/a.txt')).toBe(true)
  })

  it('normalizes the prefix (slashes/dots) once', async () => {
    const parent = new MemoryDisk()
    const disk = new ScopedDisk(parent, '/a//b/./')
    await disk.put('c.txt', 'x')
    expect(await parent.get('a/b/c.txt')).toBe('x')
  })

  it('an empty prefix is a transparent pass-through', async () => {
    const parent = new MemoryDisk()
    const disk = new ScopedDisk(parent, '')
    await disk.put('a.txt', 'x')
    expect(await parent.get('a.txt')).toBe('x')
    expect(await disk.get('a.txt')).toBe('x')
  })

  it('exists and missing are scoped', async () => {
    const { parent, disk } = scoped('tenant')
    await parent.put('tenant/here.txt', 'x')
    await parent.put('elsewhere.txt', 'y')
    expect(await disk.exists('here.txt')).toBe(true)
    expect(await disk.missing('here.txt')).toBe(false)
    // A sibling subtree of the parent is invisible to the scope.
    expect(await disk.exists('elsewhere.txt')).toBe(false)
    expect(await disk.missing('elsewhere.txt')).toBe(true)
  })

  it('delete only touches the scoped path', async () => {
    const { parent, disk } = scoped('tenant')
    await parent.put('tenant/a.txt', 'x')
    await parent.put('other/a.txt', 'y')
    expect(await disk.delete('a.txt')).toBe(true)
    expect(await parent.exists('tenant/a.txt')).toBe(false)
    expect(await parent.exists('other/a.txt')).toBe(true)
  })

  it('copy and move stay within the scope', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.put('from.txt', 'data')
    expect(await disk.copy('from.txt', 'sub/copy.txt')).toBe(true)
    expect(await parent.get('tenant/sub/copy.txt')).toBe('data')
    expect(await disk.move('from.txt', 'moved.txt')).toBe(true)
    expect(await parent.get('tenant/moved.txt')).toBe('data')
    expect(await parent.exists('tenant/from.txt')).toBe(false)
  })

  it('size and lastModified delegate to the scoped path', async () => {
    const { disk } = scoped('tenant')
    await disk.put('a.txt', 'abc')
    expect(await disk.size('a.txt')).toBe(3)
    expect(await disk.lastModified('a.txt')).toBeGreaterThan(0)
  })

  it('append and prepend operate on the scoped path', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.append('log.txt', 'a')
    await disk.prepend('log.txt', 'b')
    expect(await disk.get('log.txt')).toBe('ba')
    expect(await parent.get('tenant/log.txt')).toBe('ba')
  })

  it('files lists scoped contents with keys relative to the scope', async () => {
    const { disk } = scoped('tenant')
    await disk.put('b.txt', '1')
    await disk.put('a.txt', '2')
    await disk.put('sub/c.txt', '3')
    expect(await disk.files()).toEqual(['a.txt', 'b.txt'])
    expect(await disk.files('sub')).toEqual(['sub/c.txt'])
  })

  it('allFiles lists every scoped file relative to the scope', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.put('a.txt', '1')
    await disk.put('dir/b.txt', '2')
    // A file outside the scope must not leak in.
    await parent.put('outside.txt', '3')
    expect(await disk.allFiles()).toEqual(['a.txt', 'dir/b.txt'])
  })

  it('directories lists scoped directories relative to the scope', async () => {
    const { disk } = scoped('tenant')
    await disk.put('alpha/x.txt', '1')
    await disk.put('beta/deep/y.txt', '2')
    expect(await disk.directories()).toEqual(['alpha', 'beta'])
    expect(await disk.directories('beta')).toEqual(['beta/deep'])
  })

  it('makeDirectory and deleteDirectory are scoped', async () => {
    const { parent, disk } = scoped('tenant')
    expect(await disk.makeDirectory('empty/nested')).toBe(true)
    expect(await parent.exists('tenant/empty/nested')).toBe(true)
    await disk.put('dir/a.txt', 'x')
    expect(await disk.deleteDirectory('dir')).toBe(true)
    expect(await parent.exists('tenant/dir')).toBe(false)
  })

  it('path resolves to the underlying parent location', () => {
    const { disk } = scoped('tenant')
    expect(disk.path('a/b.txt')).toBe('/tenant/a/b.txt')
  })

  it('rejects traversal that would escape the scope', async () => {
    const { disk } = scoped('tenant')
    await expect(disk.get('../escape.txt')).rejects.toBeInstanceOf(PathTraversalError)
    await expect(disk.put('a/../../escape.txt', 'x')).rejects.toBeInstanceOf(PathTraversalError)
    expect(() => disk.path('../escape')).toThrow(PathTraversalError)
  })

  it('interior .. that stays within the scope is allowed', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.put('a/b/c.txt', 'x')
    expect(await disk.get('a/b/../b/c.txt')).toBe('x')
    expect(await parent.get('tenant/a/b/c.txt')).toBe('x')
  })

  it('rejects a prefix that itself escapes the root', () => {
    const parent = new MemoryDisk()
    expect(() => new ScopedDisk(parent, '../up')).toThrow(PathTraversalError)
  })

  it('a missing scoped file rejects with FileNotFoundError', async () => {
    const { disk } = scoped('tenant')
    await expect(disk.get('nope.txt')).rejects.toBeInstanceOf(FileNotFoundError)
  })

  it('scope composes a further prefix', async () => {
    const { parent, disk } = scoped('tenant')
    const inner = disk.scope('uploads')
    await inner.put('a.txt', 'x')
    expect(await parent.get('tenant/uploads/a.txt')).toBe('x')
    expect(await inner.get('a.txt')).toBe('x')
    expect(await inner.files()).toEqual(['a.txt'])
  })

  it('a composed scope still rejects escaping its own root', async () => {
    const { disk } = scoped('tenant')
    const inner = disk.scope('uploads')
    await expect(inner.get('../../escape.txt')).rejects.toBeInstanceOf(PathTraversalError)
  })

  it('json, replace, isFile, and isDirectory delegate beneath the prefix', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.put('config.json', '{"on":true}')
    expect(await disk.json('config.json')).toEqual({ on: true })
    await disk.replace('config.json', '{"on":false}')
    expect(await parent.get('tenant/config.json')).toBe('{"on":false}')
    expect(await disk.isFile('config.json')).toBe(true)
    expect(await disk.isDirectory('')).toBe(true)
    expect(await parent.isDirectory('tenant')).toBe(true)
  })

  it('put options and visibility flow through to the parent', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.put('secret.txt', 'x', { visibility: 'private' })
    expect(await disk.getVisibility('secret.txt')).toBe('private')
    expect(await parent.getVisibility('tenant/secret.txt')).toBe('private')
    await disk.setVisibility('secret.txt', 'public')
    expect(await parent.getVisibility('tenant/secret.txt')).toBe('public')
  })

  it('putFile and putFileAs return paths relative to the scope', async () => {
    const { parent, disk } = scoped('tenant')
    expect(await disk.putFileAs('uploads', 'data', 'a.txt')).toBe('uploads/a.txt')
    expect(await parent.get('tenant/uploads/a.txt')).toBe('data')
    const upload = { hashName: () => 'h.png', buffer: () => Buffer.from('img') }
    expect(await disk.putFile('uploads', upload)).toBe('uploads/h.png')
  })

  it('glob matches keys relative to the scope root', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.put('a.txt', '1')
    await disk.put('docs/b.txt', '2')
    await parent.put('other/c.txt', '3')
    expect(await disk.glob('**/*.txt')).toEqual(['a.txt', 'docs/b.txt'])
    expect(await disk.glob('*.txt')).toEqual(['a.txt'])
  })

  it('checksum and mimeType delegate to the parent', async () => {
    const { disk } = scoped('tenant')
    await disk.put('a.txt', 'hello')
    expect(await disk.checksum('a.txt')).toBe('5d41402abc4b2a76b9719d911017c592')
    expect(await disk.mimeType('a.txt')).toBe('text/plain')
  })

  it('url and temporaryUrl include the scope prefix', () => {
    const parent = new MemoryDisk({ urlBase: '/storage' })
    const disk = new ScopedDisk(parent, 'tenant')
    expect(disk.url('a.png')).toBe('/storage/tenant/a.png')
    const url = disk.temporaryUrl('a.png', Date.now() + 60_000, { key: 'k' })
    expect(url.startsWith('/storage/tenant/a.png?expires=')).toBe(true)
  })

  it('streams delegate beneath the prefix', async () => {
    const { parent, disk } = scoped('tenant')
    await disk.writeStream('s.txt', Readable.from(['hi']))
    expect(await parent.get('tenant/s.txt')).toBe('hi')
    const chunks: Buffer[] = []
    for await (const chunk of (await disk.readStream('s.txt')) as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.from(chunk))
    }
    expect(Buffer.concat(chunks).toString('utf8')).toBe('hi')
  })
})
