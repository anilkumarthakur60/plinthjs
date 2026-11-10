import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FileSessionStore } from './store'

/** A controllable fake clock so garbage collection is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

describe('FileSessionStore', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'plinth-session-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('write then read round-trips the bag', async () => {
    const store = new FileSessionStore(dir)
    await store.write('id', { user: 7, name: 'ada' })
    expect(await store.read('id')).toEqual({ user: 7, name: 'ada' })
  })

  it('creates the directory lazily on first write', async () => {
    const nested = path.join(dir, 'a', 'b', 'c')
    const store = new FileSessionStore(nested)
    await store.write('id', { ok: true })
    expect(await store.read('id')).toEqual({ ok: true })
  })

  it('persists an { touchedAt, data } envelope as JSON on disk', async () => {
    const clock = fakeClock(5000)
    const store = new FileSessionStore(dir, { now: clock.now })
    await store.write('envelope', { v: 1 })
    const raw = await readFile(path.join(dir, 'envelope.json'), 'utf8')
    expect(JSON.parse(raw)).toEqual({ touchedAt: 5000, data: { v: 1 } })
  })

  it('read returns a clone so mutating it does not affect a re-read', async () => {
    const store = new FileSessionStore(dir)
    await store.write('id', { count: 1 })
    const first = await store.read('id')
    first!['count'] = 999
    expect(await store.read('id')).toEqual({ count: 1 })
  })

  it('honours a custom extension', async () => {
    const store = new FileSessionStore(dir, { extension: '.sess' })
    await store.write('id', { a: 1 })
    const raw = await readFile(path.join(dir, 'id.sess'), 'utf8')
    expect(JSON.parse(raw)).toMatchObject({ data: { a: 1 } })
    expect(await store.read('id')).toEqual({ a: 1 })
  })

  describe('read', () => {
    it('returns null for a missing id', async () => {
      const store = new FileSessionStore(dir)
      expect(await store.read('nope')).toBeNull()
    })

    it('returns null for malformed JSON without throwing', async () => {
      const store = new FileSessionStore(dir)
      await writeFile(path.join(dir, 'broken.json'), '{ not json', 'utf8')
      expect(await store.read('broken')).toBeNull()
    })

    it('returns null when the JSON is well-formed but not an envelope', async () => {
      const store = new FileSessionStore(dir)
      await writeFile(path.join(dir, 'shape.json'), JSON.stringify({ nope: true }), 'utf8')
      expect(await store.read('shape')).toBeNull()
    })
  })

  describe('destroy', () => {
    it('removes a session file', async () => {
      const store = new FileSessionStore(dir)
      await store.write('id', { a: 1 })
      await store.destroy('id')
      expect(await store.read('id')).toBeNull()
    })

    it('is a no-op for a missing id', async () => {
      const store = new FileSessionStore(dir)
      await expect(store.destroy('ghost')).resolves.toBeUndefined()
    })
  })

  describe('gc', () => {
    it('removes expired files and keeps fresh ones (injected clock)', async () => {
      const clock = fakeClock()
      const store = new FileSessionStore(dir, { now: clock.now })
      await store.write('old', { v: 1 }) // touched at start
      clock.at += 60_000
      await store.write('fresh', { v: 2 }) // touched 60s later

      clock.at += 1 // start + 60_001; lifetime 60s -> cutoff at start + 1
      await store.gc(60)

      expect(await store.read('old')).toBeNull()
      expect(await store.read('fresh')).toEqual({ v: 2 })
    })

    it('keeps everything when nothing has aged past the lifetime', async () => {
      const clock = fakeClock()
      const store = new FileSessionStore(dir, { now: clock.now })
      await store.write('a', { v: 1 })
      await store.write('b', { v: 2 })
      clock.at += 10_000
      await store.gc(3600)
      expect(await store.read('a')).toEqual({ v: 1 })
      expect(await store.read('b')).toEqual({ v: 2 })
    })

    it('ignores files that do not carry the configured extension', async () => {
      const clock = fakeClock()
      const store = new FileSessionStore(dir, { now: clock.now })
      await store.write('keep', { v: 1 }) // start
      await writeFile(path.join(dir, 'note.txt'), 'a foreign file', 'utf8')
      clock.at += 120_000
      await store.gc(60) // would expire the session, but the .txt must survive untouched
      expect(await store.read('keep')).toBeNull()
      await expect(readFile(path.join(dir, 'note.txt'), 'utf8')).resolves.toBe('a foreign file')
    })

    it('does not throw when the directory does not exist yet', async () => {
      const store = new FileSessionStore(path.join(dir, 'absent'))
      await expect(store.gc(60)).resolves.toBeUndefined()
    })
  })

  describe('id sanitization', () => {
    it('keeps a traversing id inside the directory', async () => {
      const store = new FileSessionStore(dir)
      await store.write('../escape', { v: 1 })
      // '../escape' sanitizes to 'escape' -> the file stays in `dir`, never the parent.
      const raw = await readFile(path.join(dir, 'escape.json'), 'utf8')
      expect(JSON.parse(raw)).toMatchObject({ data: { v: 1 } })
    })

    it('round-trips through the sanitized id (write and read agree)', async () => {
      const store = new FileSessionStore(dir)
      await store.write('a/../b', { v: 2 })
      // Both write and read strip the separators, so the same physical file is used.
      expect(await store.read('a/../b')).toEqual({ v: 2 })
      expect(await store.read('ab')).toEqual({ v: 2 })
    })
  })
})
