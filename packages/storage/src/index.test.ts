import { describe, expect, it } from 'vitest'

import {
  FilesystemManager,
  LocalDisk,
  MemoryDisk,
  memoryFilesystem,
  PathTraversalError,
  ScopedDisk,
  VERSION,
} from '.'

describe('@plinthjs/storage barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
  })

  it('re-exports MemoryDisk as a usable Disk', async () => {
    const disk = new MemoryDisk()
    await disk.put('k.txt', 'v')
    expect(await disk.get('k.txt')).toBe('v')
  })

  it('re-exports LocalDisk', () => {
    expect(new LocalDisk({ root: '/tmp/plinth-storage-barrel' })).toBeInstanceOf(LocalDisk)
  })

  it('re-exports PathTraversalError', () => {
    expect(new PathTraversalError('x')).toBeInstanceOf(Error)
  })

  it('re-exports ScopedDisk as a usable Disk', async () => {
    const scoped = new ScopedDisk(new MemoryDisk(), 'prefix')
    await scoped.put('a.txt', 'x')
    expect(await scoped.get('a.txt')).toBe('x')
  })

  it('disk.scope() returns a working scoped Disk via the public API', async () => {
    const scoped = new MemoryDisk().scope('p')
    await scoped.put('a.txt', 'x')
    expect(await scoped.get('a.txt')).toBe('x')
  })

  it('memoryFilesystem returns a manager whose default disk is in-memory', async () => {
    const fs = memoryFilesystem()
    expect(fs).toBeInstanceOf(FilesystemManager)
    expect(fs.getDefaultName()).toBe('memory')
    expect(fs.disk()).toBeInstanceOf(MemoryDisk)
    await fs.disk().put('a.txt', 'x')
    expect(await fs.disk().get('a.txt')).toBe('x')
  })

  it('memoryFilesystem mints a fresh disk per call', async () => {
    const a = memoryFilesystem()
    const b = memoryFilesystem()
    await a.disk().put('a.txt', 'x')
    expect(await b.disk().exists('a.txt')).toBe(false)
  })
})
