import { describe, expect, it } from 'vitest'

import { MemoryDisk } from './disk'
import { FakeDisk } from './fake'
import { createFilesystemManager, FilesystemManager } from './manager'

describe('FilesystemManager', () => {
  it('resolves the default disk when no name is given', () => {
    const local = new MemoryDisk()
    const manager = new FilesystemManager({ default: 'local', disks: { local } })
    expect(manager.getDefaultName()).toBe('local')
    expect(manager.disk()).toBe(local)
    expect(manager.disk()).toBe(manager.disk('local'))
  })

  it('falls back to a "local" default name when none is configured', () => {
    const manager = new FilesystemManager({ disks: { local: new MemoryDisk() } })
    expect(manager.getDefaultName()).toBe('local')
    expect(manager.disk()).toBeDefined()
  })

  it('resolves named disks distinctly', () => {
    const a = new MemoryDisk()
    const b = new MemoryDisk()
    const manager = new FilesystemManager({ default: 'a', disks: { a, b } })
    expect(manager.disk('a')).toBe(a)
    expect(manager.disk('b')).toBe(b)
    expect(manager.disk('a')).not.toBe(manager.disk('b'))
  })

  it('isolates separate disks', async () => {
    const a = new MemoryDisk()
    const b = new MemoryDisk()
    const manager = new FilesystemManager({ default: 'a', disks: { a, b } })
    await manager.disk('a').put('only-on-a.txt', 'x')
    expect(await manager.disk('a').exists('only-on-a.txt')).toBe(true)
    expect(await manager.disk('b').exists('only-on-a.txt')).toBe(false)
  })

  it('addDisk registers a disk resolvable later and returns this', () => {
    const manager = new FilesystemManager()
    const late = new MemoryDisk()
    expect(manager.addDisk('late', late)).toBe(manager)
    expect(manager.disk('late')).toBe(late)
  })

  it('setDefault changes which disk resolves by default and returns this', () => {
    const a = new MemoryDisk()
    const b = new MemoryDisk()
    const manager = new FilesystemManager({ default: 'a', disks: { a, b } })
    expect(manager.setDefault('b')).toBe(manager)
    expect(manager.getDefaultName()).toBe('b')
    expect(manager.disk()).toBe(b)
  })

  it('throws a clear error for an unknown disk name', () => {
    const manager = new FilesystemManager({ disks: { a: new MemoryDisk() } })
    expect(() => manager.disk('missing')).toThrow(/\[missing\] is not configured/)
  })

  it('lists known disks in the error message', () => {
    const manager = new FilesystemManager({ disks: { a: new MemoryDisk(), b: new MemoryDisk() } })
    expect(() => manager.disk('missing')).toThrow(/Known disks: a, b/)
  })

  it('reports (none) when no disks are registered', () => {
    const manager = new FilesystemManager()
    expect(() => manager.disk('missing')).toThrow(/Known disks: \(none\)/)
  })

  it('fake() replaces the default disk with a FakeDisk and returns it', async () => {
    const manager = new FilesystemManager({ disks: { local: new MemoryDisk() } })
    const faked = manager.fake()
    expect(faked).toBeInstanceOf(FakeDisk)
    expect(manager.disk()).toBe(faked)
    await manager.disk().put('a.txt', 'x')
    await expect(faked.assertExists('a.txt')).resolves.toBeUndefined()
  })

  it('fake(name) replaces only the named disk', async () => {
    const real = new MemoryDisk()
    const manager = new FilesystemManager({ default: 'local', disks: { local: real, s3: real } })
    const faked = manager.fake('s3')
    expect(manager.disk('s3')).toBe(faked)
    expect(manager.disk('local')).toBe(real)
    await expect(faked.assertMissing('anything.txt')).resolves.toBeUndefined()
  })
})

describe('createFilesystemManager', () => {
  it('returns a configured FilesystemManager', () => {
    const disk = new MemoryDisk()
    const manager = createFilesystemManager({ default: 'x', disks: { x: disk } })
    expect(manager).toBeInstanceOf(FilesystemManager)
    expect(manager.getDefaultName()).toBe('x')
    expect(manager.disk()).toBe(disk)
  })

  it('defaults its config to an empty object', () => {
    const manager = createFilesystemManager()
    expect(manager.getDefaultName()).toBe('local')
  })
})

describe('naming and upload extensions', () => {
  it('url() errors name the disk', async () => {
    const { FilesystemManager } = await import('./manager')
    const { MemoryDisk } = await import('./disk')
    const manager = new FilesystemManager({ disks: { local: new MemoryDisk() } })
    expect(() => manager.disk('local').url('a.txt')).toThrow('Disk [local] has no `urlBase`')
  })

  it('putFile without a name keeps the extension from the mime type when there is no filename', async () => {
    const { MemoryDisk } = await import('./disk')
    const disk = new MemoryDisk()
    const stored = await disk.putFile('up', {
      getMimeType: () => 'image/png',
      buffer: () => Buffer.from('x'),
    })
    expect(stored).toMatch(/^up\/[0-9a-f]{40}\.png$/)
    const named = await disk.putFile('up', {
      getClientOriginalName: () => 'Photo.JPG',
      getMimeType: () => 'image/png',
      buffer: () => Buffer.from('x'),
    })
    expect(named).toMatch(/\.jpg$/)
  })
})
