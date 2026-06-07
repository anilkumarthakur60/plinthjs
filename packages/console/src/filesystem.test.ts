import { describe, expect, it } from 'vitest'

import { InMemoryFilesystem } from './filesystem'

describe('InMemoryFilesystem', () => {
  it('reports a written path as existing', () => {
    const fs = new InMemoryFilesystem()
    expect(fs.exists('a.ts')).toBe(false)
    fs.write('a.ts', 'contents')
    expect(fs.exists('a.ts')).toBe(true)
  })

  it('reads back written contents', () => {
    const fs = new InMemoryFilesystem()
    fs.write('a.ts', 'hello')
    expect(fs.get('a.ts')).toBe('hello')
  })

  it('returns undefined for an unwritten path', () => {
    expect(new InMemoryFilesystem().get('missing.ts')).toBeUndefined()
  })

  it('treats seeded files as already existing', () => {
    const fs = new InMemoryFilesystem({ 'seed.ts': 'seeded' })
    expect(fs.exists('seed.ts')).toBe(true)
    expect(fs.get('seed.ts')).toBe('seeded')
  })

  it('lists written paths in insertion order', () => {
    const fs = new InMemoryFilesystem()
    fs.write('first.ts', '1')
    fs.write('second.ts', '2')
    expect(fs.paths()).toEqual(['first.ts', 'second.ts'])
  })

  it('overwrites contents on a repeated write', () => {
    const fs = new InMemoryFilesystem()
    fs.write('a.ts', 'old')
    fs.write('a.ts', 'new')
    expect(fs.get('a.ts')).toBe('new')
    expect(fs.paths()).toEqual(['a.ts'])
  })
})
