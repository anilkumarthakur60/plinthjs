import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Make every write observable mid-flight: the file is truncated first, then filled after a gate opens,
// exactly like a slow `writeFile` racing a concurrent request's `read`.
let gate: Promise<void> = Promise.resolve()
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    writeFile: async (file: string, data: string, encoding: BufferEncoding) => {
      await actual.writeFile(file, '', encoding)
      await gate
      await actual.writeFile(file, data, encoding)
    },
  }
})

const { FileSessionStore } = await import('./store')

describe('FileSessionStore writes are atomic', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'plinth-session-atomic-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('a read during a rewrite sees the previous session, never a missing one', async () => {
    const store = new FileSessionStore(dir)
    await store.write('id', { user: 7 })

    let open!: () => void
    gate = new Promise((resolve) => (open = resolve))
    const pending = store.write('id', { user: 7, flash: 'saved' })
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(await store.read('id')).toEqual({ user: 7 })
    open()
    await pending
    expect(await store.read('id')).toEqual({ user: 7, flash: 'saved' })
    expect(await readdir(dir)).toEqual(['id.json'])
  })

  it('leaves no temp file behind when the write fails', async () => {
    const store = new FileSessionStore(dir)
    gate = Promise.reject(new Error('disk full'))
    gate.catch(() => {})
    await expect(store.write('id', { user: 1 })).rejects.toThrow('disk full')
    const files = await readdir(dir)
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([])
    gate = Promise.resolve()
  })
})
