import { describe, expect, it } from 'vitest'
import {
  FilesystemManager,
  LocalDisk,
  MemoryDisk,
  memoryFilesystem,
  PathTraversalError,
  VERSION,
} from './index'

describe('@mason/storage barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
  })

  it('re-exports MemoryDisk as a usable Disk', async () => {
    const disk = new MemoryDisk()
    await disk.put('k.txt', 'v')
    expect(await disk.get('k.txt')).toBe('v')
  })

  it('re-exports LocalDisk', () => {
    expect(new LocalDisk({ root: '/tmp/mason-storage-barrel' })).toBeInstanceOf(LocalDisk)
  })

  it('re-exports PathTraversalError', () => {
    expect(new PathTraversalError('x')).toBeInstanceOf(Error)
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
