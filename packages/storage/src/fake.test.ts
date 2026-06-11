import { describe, expect, it } from 'vitest'

import { fake, FakeDisk } from './fake'

describe('FakeDisk', () => {
  it('fake() returns a FakeDisk that behaves like a MemoryDisk', async () => {
    const disk = fake()
    expect(disk).toBeInstanceOf(FakeDisk)
    await disk.put('a.txt', 'hello')
    expect(await disk.get('a.txt')).toBe('hello')
  })

  it('assertExists passes for present paths and throws listing absent ones', async () => {
    const disk = fake()
    await disk.put('a.txt', 'x')
    await disk.put('dir/b.txt', 'y')
    await expect(disk.assertExists('a.txt')).resolves.toBeUndefined()
    await expect(disk.assertExists(['a.txt', 'dir/b.txt'])).resolves.toBeUndefined()
    await expect(disk.assertExists(['a.txt', 'nope.txt'])).rejects.toThrow(/\[nope\.txt\] to exist/)
  })

  it('assertMissing passes for absent paths and throws listing present ones', async () => {
    const disk = fake()
    await disk.put('a.txt', 'x')
    await expect(disk.assertMissing('nope.txt')).resolves.toBeUndefined()
    await expect(disk.assertMissing(['nope.txt', 'a.txt'])).rejects.toThrow(
      /\[a\.txt\] to be missing/,
    )
  })

  it('assertCount checks direct children, with a recursive option', async () => {
    const disk = fake()
    await disk.put('dir/a.txt', '1')
    await disk.put('dir/b.txt', '2')
    await disk.put('dir/sub/c.txt', '3')
    await expect(disk.assertCount('dir', 2)).resolves.toBeUndefined()
    await expect(disk.assertCount('dir', 3, true)).resolves.toBeUndefined()
    await expect(disk.assertCount('dir', 5)).rejects.toThrow(
      /contain 5 file\(s\), but it contains 2/,
    )
  })

  it('supports MemoryDisk options like urlBase', () => {
    const disk = fake({ urlBase: '/storage' })
    expect(disk.url('a.txt')).toBe('/storage/a.txt')
  })
})
