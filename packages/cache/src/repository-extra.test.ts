import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CacheFlushed,
  CacheFlushing,
  CacheHit,
  CacheMissed,
  ForgettingKey,
  KeyForgetFailed,
  KeyForgotten,
  KeyWriteFailed,
  KeyWritten,
  RetrievingKey,
  RetrievingManyKeys,
  WritingKey,
  WritingManyKeys,
} from './events'
import { CacheManager } from './manager'
import { Repository } from './repository'
import { ArrayStore, FileStore } from './store'

import type { Store } from './store'

/** A controllable fake clock so expiry is deterministic. `at` is mutated by tests. */
function fakeClock(start = 1_000_000): { now: () => number; at: number } {
  const clock = { at: start, now: () => clock.at }
  return clock
}

/** A repository over a fresh array store sharing one injected clock. */
function makeRepo(now?: () => number): Repository {
  const store = new ArrayStore(now === undefined ? {} : { now })
  return new Repository(store, now === undefined ? {} : { now })
}

/** Let the microtask queue (and any fire-and-forget refresh chains) drain completely. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/** An {@link ArrayStore} stripped of its native `touch`, to exercise the repository fallback. */
class NoTouchStore implements Store {
  constructor(private readonly inner: ArrayStore) {}
  get<T = unknown>(key: string): Promise<T | null> {
    return this.inner.get<T>(key)
  }
  put(key: string, value: unknown, ttlSeconds?: number): Promise<boolean> {
    return this.inner.put(key, value, ttlSeconds)
  }
  add(key: string, value: unknown, ttlSeconds?: number): Promise<boolean> {
    return this.inner.add(key, value, ttlSeconds)
  }
  forever(key: string, value: unknown): Promise<boolean> {
    return this.inner.forever(key, value)
  }
  forget(key: string): Promise<boolean> {
    return this.inner.forget(key)
  }
  flush(): Promise<boolean> {
    return this.inner.flush()
  }
  has(key: string): Promise<boolean> {
    return this.inner.has(key)
  }
  increment(key: string, by?: number): Promise<number> {
    return this.inner.increment(key, by)
  }
  decrement(key: string, by?: number): Promise<number> {
    return this.inner.decrement(key, by)
  }
}

describe('Repository.flexible', () => {
  it('computes synchronously and stores value + created-at on a miss', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    const callback = vi.fn(async () => 'v1')
    expect(await repo.flexible('k', [5, 10], callback)).toBe('v1')
    expect(callback).toHaveBeenCalledTimes(1)
    // The value lives under the plain key, so a non-flexible get reads it unchanged.
    expect(await repo.get('k')).toBe('v1')
    expect(await repo.get('plinth:cache:flexible:created:k')).toBe(clock.at)
  })

  it('serves a fresh value without invoking the callback', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    await repo.flexible('k', [5, 10], () => 'v1')
    const callback = vi.fn(() => 'v2')
    clock.at += 4999 // still inside the fresh window
    expect(await repo.flexible('k', [5, 10], callback)).toBe('v1')
    await settle()
    expect(callback).not.toHaveBeenCalled()
    expect(await repo.get('k')).toBe('v1')
  })

  it('serves a stale value immediately and refreshes it in the background', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    await repo.flexible('k', [5, 10], () => 'v1')
    clock.at += 7000 // past fresh (5s), before stale (10s)
    const callback = vi.fn(async () => 'v2')
    expect(await repo.flexible('k', [5, 10], callback)).toBe('v1') // stale value, returned at once
    await settle()
    expect(callback).toHaveBeenCalledTimes(1)
    expect(await repo.get('k')).toBe('v2')
    expect(await repo.get('plinth:cache:flexible:created:k')).toBe(clock.at)
  })

  it('recomputes synchronously once the value is older than the stale bound', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    await repo.flexible('k', [5, 10], () => 'v1')
    clock.at += 10_000 // the entry has expired outright
    const callback = vi.fn(async () => 'v2')
    expect(await repo.flexible('k', [5, 10], callback)).toBe('v2')
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('two concurrent stale reads trigger exactly one refresh (lock prevents the stampede)', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    await repo.flexible('k', [5, 10], () => 'v1')
    clock.at += 7000
    const callback = vi.fn(async () => {
      await settle() // hold the lock across a tick so the loser observably contends
      return 'v2'
    })
    const [a, b] = await Promise.all([
      repo.flexible('k', [5, 10], callback),
      repo.flexible('k', [5, 10], callback),
    ])
    expect(a).toBe('v1')
    expect(b).toBe('v1')
    await settle()
    await settle()
    expect(callback).toHaveBeenCalledTimes(1)
    expect(await repo.get('k')).toBe('v2')
  })

  it('a refreshed value starts a new fresh window', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    await repo.flexible('k', [5, 10], () => 'v1')
    clock.at += 7000
    await repo.flexible('k', [5, 10], () => 'v2')
    await settle()
    const callback = vi.fn(() => 'v3')
    clock.at += 4000 // inside the refreshed value's fresh window
    expect(await repo.flexible('k', [5, 10], callback)).toBe('v2')
    await settle()
    expect(callback).not.toHaveBeenCalled()
  })
})

describe('Repository typed getters', () => {
  it('string returns a stored string and the default on a miss', async () => {
    const repo = makeRepo()
    await repo.put('k', 'hello')
    expect(await repo.string('k')).toBe('hello')
    expect(await repo.string('missing', 'fallback')).toBe('fallback')
  })

  it('string throws a TypeError naming the key for a non-string value', async () => {
    const repo = makeRepo()
    await repo.put('k', 42)
    await expect(repo.string('k')).rejects.toThrow(
      new TypeError('Cache value for key [k] must be a string, number given.'),
    )
    await expect(repo.string('missing')).rejects.toThrow(
      'Cache value for key [missing] must be a string, null given.',
    )
  })

  it('integer returns stored integers and coerces integer strings', async () => {
    const repo = makeRepo()
    await repo.put('int', 42)
    await repo.put('str', '42')
    await repo.put('neg', '-7')
    expect(await repo.integer('int')).toBe(42)
    expect(await repo.integer('str')).toBe(42)
    expect(await repo.integer('neg')).toBe(-7)
    expect(await repo.integer('missing', 9)).toBe(9)
  })

  it('integer throws for floats and non-numeric strings', async () => {
    const repo = makeRepo()
    await repo.put('float', 1.5)
    await repo.put('word', 'forty-two')
    await expect(repo.integer('float')).rejects.toThrow(
      'Cache value for key [float] must be an integer, number given.',
    )
    await expect(repo.integer('word')).rejects.toThrow(
      'Cache value for key [word] must be an integer, string given.',
    )
    await expect(repo.integer('missing')).rejects.toThrow(TypeError)
  })

  it('float returns stored numbers and coerces numeric strings', async () => {
    const repo = makeRepo()
    await repo.put('f', 3.14)
    await repo.put('int', 2)
    await repo.put('str', '2.5')
    expect(await repo.float('f')).toBe(3.14)
    expect(await repo.float('int')).toBe(2)
    expect(await repo.float('str')).toBe(2.5)
    expect(await repo.float('missing', 0.5)).toBe(0.5)
  })

  it('float throws for non-numeric values', async () => {
    const repo = makeRepo()
    await repo.put('word', 'pi')
    await expect(repo.float('word')).rejects.toThrow(
      'Cache value for key [word] must be a float, string given.',
    )
    await expect(repo.float('missing')).rejects.toThrow(TypeError)
  })

  it('boolean returns stored booleans (including false) and never coerces', async () => {
    const repo = makeRepo()
    await repo.put('t', true)
    await repo.put('f', false)
    await repo.put('one', 1)
    expect(await repo.boolean('t')).toBe(true)
    expect(await repo.boolean('f')).toBe(false)
    expect(await repo.boolean('missing', true)).toBe(true)
    await expect(repo.boolean('one')).rejects.toThrow(
      'Cache value for key [one] must be a boolean, number given.',
    )
  })

  it('array returns stored arrays and throws for plain objects', async () => {
    const repo = makeRepo()
    await repo.put('list', [1, 2, 3])
    await repo.put('obj', { a: 1 })
    expect(await repo.array('list')).toEqual([1, 2, 3])
    expect(await repo.array('missing', ['d'])).toEqual(['d'])
    await expect(repo.array('obj')).rejects.toThrow(
      'Cache value for key [obj] must be an array, object given.',
    )
  })
})

describe('Repository.touch', () => {
  it('extends a live entry on the array store without changing its value', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    await repo.put('k', 'v', 10)
    clock.at += 9000
    expect(await repo.touch('k', 10)).toBe(true)
    clock.at += 9999 // would have expired under the original TTL
    expect(await repo.get('k')).toBe('v')
    clock.at += 1
    expect(await repo.get('k')).toBeNull()
  })

  it('makes a key permanent when called without a TTL', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    await repo.put('k', 'v', 10)
    expect(await repo.touch('k')).toBe(true)
    clock.at += 10 ** 12
    expect(await repo.get('k')).toBe('v')
  })

  it('returns false for a missing or already expired key', async () => {
    const clock = fakeClock()
    const repo = makeRepo(clock.now)
    expect(await repo.touch('missing', 10)).toBe(false)
    await repo.put('k', 'v', 10)
    clock.at += 10_000
    expect(await repo.touch('k', 10)).toBe(false)
  })

  describe('on the file store', () => {
    let directory: string

    beforeEach(async () => {
      directory = await mkdtemp(path.join(tmpdir(), 'plinth-cache-touch-'))
    })

    afterEach(async () => {
      await rm(directory, { recursive: true, force: true })
    })

    it('rewrites the expiry on disk while preserving the value verbatim', async () => {
      const clock = fakeClock()
      const store = new FileStore({ directory, now: clock.now })
      const repo = new Repository(store, { now: clock.now })
      const value = { nested: [1, 2, 3] }
      await repo.put('k', value, 10)
      clock.at += 9000
      expect(await repo.touch('k', 60)).toBe(true)
      clock.at += 59_000 // far beyond the original TTL, inside the touched one
      expect(await repo.get('k')).toEqual(value)
      // The on-disk envelope still carries the same raw key and value.
      const hashed = '13fbd79c3d390e5d6585a21e11ff5ec1970cff0c' // sha1('k')
      const envelope = JSON.parse(await readFile(path.join(directory, `${hashed}.json`), 'utf8'))
      expect(envelope).toEqual({ key: 'k', value, expiresAt: clock.at + 1000 })
    })

    it('returns false for an absent key', async () => {
      const store = new FileStore({ directory })
      const repo = new Repository(store)
      expect(await repo.touch('missing', 10)).toBe(false)
    })
  })

  it('falls back to get + put on a store without native touch', async () => {
    const clock = fakeClock()
    const inner = new ArrayStore({ now: clock.now })
    const repo = new Repository(new NoTouchStore(inner), { now: clock.now })
    await repo.put('k', 'v', 10)
    clock.at += 9000
    expect(await repo.touch('k', 10)).toBe(true)
    clock.at += 9999
    expect(await repo.get('k')).toBe('v')
    expect(await repo.touch('missing', 10)).toBe(false)
  })
})

/** The "about to happen" events; these tests follow the outcome events, which `repository-events.test.ts` pairs with them. */
const ANNOUNCEMENTS = [
  RetrievingKey,
  RetrievingManyKeys,
  WritingKey,
  WritingManyKeys,
  ForgettingKey,
  CacheFlushing,
]
const isOutcome = (event: object): boolean => !ANNOUNCEMENTS.some((kind) => event instanceof kind)

/** A dispatcher that keeps only the outcome events in `log`. */
const record =
  (log: object[]) =>
  (event: object): void => {
    if (isOutcome(event)) log.push(event)
  }

/** A repository over an array store whose dispatched events are captured in `log`. */
function eventfulRepo(): { repo: Repository; log: object[] } {
  const log: object[] = []
  const repo = new Repository(new ArrayStore(), {
    events: { dispatch: record(log) },
    storeName: 'array',
  })
  return { repo, log }
}

describe('Repository events', () => {
  it('emits CacheMissed, KeyWritten, CacheHit, KeyForgotten, CacheFlushed in operation order', async () => {
    const { repo, log } = eventfulRepo()
    await repo.get('k')
    await repo.put('k', 'v', 60)
    await repo.get('k')
    await repo.forget('k')
    await repo.flush()
    expect(log.map((event) => event.constructor)).toEqual([
      CacheMissed,
      KeyWritten,
      CacheHit,
      KeyForgotten,
      CacheFlushed,
    ])
    const [missed, written, hit, forgotten, flushed] = log as [
      CacheMissed,
      KeyWritten,
      CacheHit,
      KeyForgotten,
      CacheFlushed,
    ]
    expect(missed).toMatchObject({ storeName: 'array', key: 'k' })
    expect(written).toMatchObject({ storeName: 'array', key: 'k', value: 'v', seconds: 60 })
    expect(hit).toMatchObject({ storeName: 'array', key: 'k', value: 'v' })
    expect(forgotten).toMatchObject({ storeName: 'array', key: 'k' })
    expect(flushed).toMatchObject({ storeName: 'array' })
  })

  it('remember emits a miss then a write, and only a hit thereafter', async () => {
    const { repo, log } = eventfulRepo()
    await repo.remember('k', 60, () => 'v')
    expect(log.map((event) => event.constructor)).toEqual([CacheMissed, KeyWritten])
    log.length = 0
    await repo.remember('k', 60, () => 'v')
    expect(log.map((event) => event.constructor)).toEqual([CacheHit])
  })

  it('add emits KeyWritten only when it actually writes', async () => {
    const { repo, log } = eventfulRepo()
    await repo.add('k', 1, 60)
    await repo.add('k', 2, 60)
    expect(log.map((event) => event.constructor)).toEqual([KeyWritten])
    expect(log[0]).toMatchObject({ key: 'k', value: 1, seconds: 60 })
  })

  it('forever emits KeyWritten with no seconds; forget of a missing key emits KeyForgetFailed', async () => {
    const { repo, log } = eventfulRepo()
    await repo.forever('k', 'v')
    await repo.forget('missing')
    expect(log.map((event) => event.constructor)).toEqual([KeyWritten, KeyForgetFailed])
    expect(log[0]).toMatchObject({ key: 'k', value: 'v', seconds: undefined })
  })

  it('emits KeyWriteFailed when the store rejects a write', async () => {
    const log: object[] = []
    const failing = new (class extends ArrayStore {
      override async put(): Promise<boolean> {
        return false
      }
    })()
    const repo = new Repository(failing, {
      events: { dispatch: record(log) },
      storeName: 'array',
    })
    await repo.put('k', 'v', 60)
    expect(log.map((event) => event.constructor)).toEqual([KeyWriteFailed])
    expect(log[0]).toMatchObject({ storeName: 'array', key: 'k', value: 'v', seconds: 60 })
  })

  it('a CacheManager stamps each repository with its resolved store name', async () => {
    const log: object[] = []
    const manager = new CacheManager({
      events: { dispatch: record(log) },
    })
    await manager.store('array').put('k', 'v', 5)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ storeName: 'array', key: 'k', value: 'v', seconds: 5 })
  })

  it('operates silently (and correctly) when no dispatcher is configured', async () => {
    const repo = makeRepo()
    await repo.put('k', 'v')
    expect(await repo.get('k')).toBe('v')
    await repo.forget('k')
    await repo.flush()
  })
})

describe('cached null values', () => {
  it('remember with a null callback runs once and has() is true', async () => {
    const { Repository } = await import('./repository')
    const { ArrayStore } = await import('./store')
    const repo = new Repository(new ArrayStore())
    let calls = 0
    const callback = (): null => {
      calls++
      return null
    }
    expect(await repo.remember('k', 60, callback)).toBeNull()
    expect(await repo.remember('k', 60, callback)).toBeNull()
    expect(calls).toBe(1)
    expect(await repo.has('k')).toBe(true)
    expect(await repo.get('k')).toBeNull()
  })
})

describe('CacheManager config over built-ins', () => {
  it('builds the built-in file store from its config entry', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'plinth-cache-'))
    try {
      const manager = new CacheManager({
        default: 'file',
        config: { file: { driver: 'file', path: directory } },
      })
      const cache = manager.store()
      await cache.put('k', 'v', 60)
      expect(await cache.get('k')).toBe('v')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
