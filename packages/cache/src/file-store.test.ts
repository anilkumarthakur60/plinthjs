import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { FileStore } from './store'

/** A controllable fake clock so expiry is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

describe('FileStore', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plinth-cache-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('returns null for a missing key (no file on disk)', async () => {
    const store = new FileStore({ directory })
    expect(await store.get('missing')).toBeNull()
  })

  it('put then get round-trips the value across types', async () => {
    const store = new FileStore({ directory })
    const obj = { a: 1, nested: { b: [2, 3] } }
    expect(await store.put('obj', obj)).toBe(true)
    await store.put('num', 7)
    await store.put('bool', false)
    await store.put('null', null)
    expect(await store.get('obj')).toEqual(obj)
    expect(await store.get('num')).toBe(7)
    expect(await store.get('bool')).toBe(false)
    expect(await store.get('null')).toBeNull()
  })

  it('persists across store instances pointed at the same directory', async () => {
    await new FileStore({ directory }).put('k', 'v')
    const reopened = new FileStore({ directory })
    expect(await reopened.get('k')).toBe('v')
  })

  it('put overwrites an existing value', async () => {
    const store = new FileStore({ directory })
    await store.put('k', 'first')
    await store.put('k', 'second')
    expect(await store.get('k')).toBe('second')
  })

  it('honours TTL: live before expiry, miss at expiry, and deletes the file (injected clock)', async () => {
    const clock = fakeClock()
    const store = new FileStore({ directory, now: clock.now })
    await store.put('k', 'v', 60) // expires at start + 60_000

    clock.at += 59_999
    expect(await store.get('k')).toBe('v')

    clock.at += 1 // exactly at expiry — treated as expired
    expect(await store.get('k')).toBeNull()
    // The expired entry is cleaned up off disk on the missing read.
    expect(await readdir(directory)).toHaveLength(0)
    expect(await store.has('k')).toBe(false)
  })

  it('an entry without a TTL remains live indefinitely', async () => {
    const clock = fakeClock()
    const store = new FileStore({ directory, now: clock.now })
    await store.put('k', 'v')
    clock.at += 10 ** 12
    expect(await store.get('k')).toBe('v')
  })

  it('forever stores a value that never expires', async () => {
    const clock = fakeClock()
    const store = new FileStore({ directory, now: clock.now })
    expect(await store.forever('k', 'v')).toBe(true)
    clock.at += 10 ** 12
    expect(await store.get('k')).toBe('v')
  })

  describe('add', () => {
    it('writes and returns true when the key is absent', async () => {
      const store = new FileStore({ directory })
      expect(await store.add('k', 'v')).toBe(true)
      expect(await store.get('k')).toBe('v')
    })

    it('returns false and does not overwrite when the key is present', async () => {
      const store = new FileStore({ directory })
      await store.put('k', 'original')
      expect(await store.add('k', 'replacement')).toBe(false)
      expect(await store.get('k')).toBe('original')
    })

    it('succeeds again once the existing key has expired (injected clock)', async () => {
      const clock = fakeClock()
      const store = new FileStore({ directory, now: clock.now })
      await store.put('k', 'original', 10)
      expect(await store.add('k', 'replacement')).toBe(false)
      clock.at += 10_000
      expect(await store.add('k', 'fresh')).toBe(true)
      expect(await store.get('k')).toBe('fresh')
    })
  })

  describe('forget / flush', () => {
    it('forget unlinks a key and reports whether it existed', async () => {
      const store = new FileStore({ directory })
      await store.put('k', 'v')
      expect(await store.forget('k')).toBe(true)
      expect(await store.get('k')).toBeNull()
      // A second forget swallows ENOENT and reports the key was absent.
      expect(await store.forget('k')).toBe(false)
    })

    it('flush removes every key', async () => {
      const store = new FileStore({ directory })
      await store.put('a', 1)
      await store.put('b', 2)
      expect(await store.flush()).toBe(true)
      expect(await store.has('a')).toBe(false)
      expect(await store.has('b')).toBe(false)
    })

    it('flush then put recreates the directory lazily', async () => {
      const store = new FileStore({ directory })
      await store.put('a', 1)
      await store.flush()
      await store.put('b', 2)
      expect(await store.get('b')).toBe(2)
    })
  })

  describe('increment / decrement', () => {
    it('seeds a missing key at 0 before adding', async () => {
      const store = new FileStore({ directory })
      expect(await store.increment('hits')).toBe(1)
      expect(await store.increment('hits')).toBe(2)
    })

    it('increments and decrements by custom amounts and nets correctly', async () => {
      const store = new FileStore({ directory })
      expect(await store.increment('n', 5)).toBe(5)
      expect(await store.decrement('n', 2)).toBe(3)
    })

    it('treats a non-numeric existing value as 0', async () => {
      const store = new FileStore({ directory })
      await store.put('n', 'not-a-number')
      expect(await store.increment('n', 2)).toBe(2)
    })

    it('preserves the existing TTL window across increments (injected clock)', async () => {
      const clock = fakeClock()
      const store = new FileStore({ directory, now: clock.now })
      await store.put('n', 1, 60) // expires at start + 60_000
      clock.at += 30_000
      expect(await store.increment('n')).toBe(2)
      clock.at += 29_999
      expect(await store.get('n')).toBe(2) // still within the original window
      clock.at += 1
      expect(await store.get('n')).toBeNull() // original window has now elapsed
    })
  })

  describe('key hashing', () => {
    it('keeps files inside the directory even for filesystem-unsafe keys', async () => {
      const store = new FileStore({ directory })
      await store.put('../escape/attempt', 'v')
      await store.put('weird key/with:chars', 'w')
      const files = await readdir(directory)
      expect(files).toHaveLength(2)
      // Every entry is a flat hashed `.json` file directly under the directory.
      for (const file of files) {
        expect(file).toMatch(/^[a-f0-9]{40}\.json$/)
      }
      expect(await store.get('../escape/attempt')).toBe('v')
      expect(await store.get('weird key/with:chars')).toBe('w')
    })

    it('stores the raw key inside the envelope for clarity', async () => {
      const store = new FileStore({ directory })
      await store.put('my-key', 'v')
      const [file] = await readdir(directory)
      const raw = await readFile(path.join(directory, file!), 'utf8')
      expect(JSON.parse(raw)).toMatchObject({ key: 'my-key', value: 'v' })
    })
  })
})
