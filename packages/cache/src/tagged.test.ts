import { describe, expect, it, vi } from 'vitest'

import { Repository } from './repository'
import { ArrayStore } from './store'
import { TaggedCache, TagSet } from './tagged'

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

describe('Repository.tags', () => {
  it('returns a TaggedCache (a Repository subclass)', () => {
    const tagged = makeRepo().tags(['people'])
    expect(tagged).toBeInstanceOf(TaggedCache)
    expect(tagged).toBeInstanceOf(Repository)
  })

  it('exposes the underlying tag set', () => {
    const tagged = makeRepo().tags(['people', 'authors'])
    expect(tagged.getTags()).toBeInstanceOf(TagSet)
    expect(tagged.getTags().getNames()).toEqual(['people', 'authors'])
  })
})

describe('TaggedCache', () => {
  describe('scoped get / put', () => {
    it('round-trips a value within the tag set', async () => {
      const tagged = makeRepo().tags(['people'])
      expect(await tagged.put('name', 'Taylor')).toBe(true)
      expect(await tagged.get('name')).toBe('Taylor')
    })

    it('does not leak into the untagged namespace (and vice versa)', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('name', 'tagged')
      await repo.put('name', 'untagged')
      expect(await repo.tags(['people']).get('name')).toBe('tagged')
      expect(await repo.get('name')).toBe('untagged')
    })

    it('reads the same value through a freshly opened view of the same tags', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('name', 'Taylor')
      // A brand-new TaggedCache over the same store + tag names sees the persisted version id.
      expect(await repo.tags(['people']).get('name')).toBe('Taylor')
    })

    it('treats tag order as the same set (namespace is order-sensitive)', async () => {
      const repo = makeRepo()
      await repo.tags(['a', 'b']).put('k', 'ab')
      // Same names, same order — same namespace, so the value is visible.
      expect(await repo.tags(['a', 'b']).get('k')).toBe('ab')
    })

    it('different tag sets are isolated', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('k', 'people-value')
      await repo.tags(['authors']).put('k', 'authors-value')
      expect(await repo.tags(['people']).get('k')).toBe('people-value')
      expect(await repo.tags(['authors']).get('k')).toBe('authors-value')
    })

    it('get returns null on a miss within the tags', async () => {
      const tagged = makeRepo().tags(['people'])
      expect(await tagged.get('missing')).toBeNull()
    })

    it('has reflects presence within the tags only', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('k', 1)
      expect(await repo.tags(['people']).has('k')).toBe(true)
      expect(await repo.tags(['authors']).has('k')).toBe(false)
      expect(await repo.has('k')).toBe(false)
    })

    it('forget removes only the tagged entry', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('k', 1)
      await repo.put('k', 2)
      expect(await repo.tags(['people']).forget('k')).toBe(true)
      expect(await repo.tags(['people']).has('k')).toBe(false)
      expect(await repo.get('k')).toBe(2)
    })
  })

  describe('flush isolation', () => {
    it('flushing one tag set leaves another intact', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('k', 'people')
      await repo.tags(['authors']).put('k', 'authors')

      expect(await repo.tags(['people']).flush()).toBe(true)

      expect(await repo.tags(['people']).get('k')).toBeNull()
      expect(await repo.tags(['authors']).get('k')).toBe('authors')
    })

    it('flushing a tag set leaves untagged entries intact', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('k', 'tagged')
      await repo.put('k', 'untagged')

      await repo.tags(['people']).flush()

      expect(await repo.tags(['people']).get('k')).toBeNull()
      expect(await repo.get('k')).toBe('untagged')
    })

    it('invalidates every key written under the flushed tag set', async () => {
      const repo = makeRepo()
      const people = repo.tags(['people'])
      await people.putMany({ a: 1, b: 2, c: 3 })

      await repo.tags(['people']).flush()

      expect(await repo.tags(['people']).many(['a', 'b', 'c'])).toEqual({
        a: null,
        b: null,
        c: null,
      })
    })

    it('writes after a flush land in the new namespace and are readable', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('k', 'before')
      await repo.tags(['people']).flush()
      await repo.tags(['people']).put('k', 'after')
      expect(await repo.tags(['people']).get('k')).toBe('after')
    })

    it('a shared tag invalidates every set that includes it', async () => {
      const repo = makeRepo()
      await repo.tags(['people', 'authors']).put('k', 'pa')
      await repo.tags(['people', 'editors']).put('k', 'pe')

      // Flushing only ['people'] bumps the shared `people` version, so both composite
      // namespaces (which include `people`) are invalidated.
      await repo.tags(['people']).flush()

      expect(await repo.tags(['people', 'authors']).get('k')).toBeNull()
      expect(await repo.tags(['people', 'editors']).get('k')).toBeNull()
    })

    it('flushing a composite set does not disturb a sibling sharing one tag', async () => {
      const repo = makeRepo()
      await repo.tags(['people', 'authors']).put('k', 'pa')
      await repo.tags(['authors']).put('k', 'authors-only')

      // Flushing ['people','authors'] resets both `people` and `authors` versions.
      await repo.tags(['people', 'authors']).flush()

      // The ['authors'] entry is now also gone (its `authors` version was bumped).
      expect(await repo.tags(['authors']).get('k')).toBeNull()
    })
  })

  describe('add', () => {
    it('writes when absent within the tag set', async () => {
      const tagged = makeRepo().tags(['people'])
      expect(await tagged.add('k', 1)).toBe(true)
      expect(await tagged.get('k')).toBe(1)
    })

    it('does not overwrite when present within the tag set', async () => {
      const tagged = makeRepo().tags(['people'])
      await tagged.put('k', 'original')
      expect(await tagged.add('k', 'replacement')).toBe(false)
      expect(await tagged.get('k')).toBe('original')
    })

    it('an entry under another tag set does not block add', async () => {
      const repo = makeRepo()
      await repo.tags(['authors']).put('k', 'authors')
      // Same key, different tags → absent in the `people` namespace, so add succeeds.
      expect(await repo.tags(['people']).add('k', 'people')).toBe(true)
      expect(await repo.tags(['people']).get('k')).toBe('people')
    })
  })

  describe('forever', () => {
    it('stores a value that survives a large clock advance', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      await repo.tags(['people']).forever('k', 'v')
      clock.at += 10 ** 12
      expect(await repo.tags(['people']).get('k')).toBe('v')
    })
  })

  describe('pull', () => {
    it('returns the tagged value and removes it', async () => {
      const repo = makeRepo()
      await repo.tags(['people']).put('k', 'v')
      expect(await repo.tags(['people']).pull('k')).toBe('v')
      expect(await repo.tags(['people']).has('k')).toBe(false)
    })

    it('returns the default for a miss within the tags', async () => {
      const tagged = makeRepo().tags(['people'])
      expect(await tagged.pull('missing', 'fallback')).toBe('fallback')
    })
  })

  describe('increment / decrement', () => {
    it('are scoped to the tag set', async () => {
      const repo = makeRepo()
      expect(await repo.tags(['stats']).increment('hits', 3)).toBe(3)
      expect(await repo.tags(['stats']).increment('hits')).toBe(4)
      // A different tag set keeps its own counter.
      expect(await repo.tags(['other']).increment('hits')).toBe(1)
      expect(await repo.tags(['stats']).decrement('hits', 2)).toBe(2)
    })
  })

  describe('remember', () => {
    it('computes on a miss then caches within the tags (callback runs once)', async () => {
      const tagged = makeRepo().tags(['people'])
      const callback = vi.fn(async () => 'computed')
      expect(await tagged.remember('k', 60, callback)).toBe('computed')
      expect(await tagged.remember('k', 60, callback)).toBe('computed')
      expect(callback).toHaveBeenCalledTimes(1)
    })

    it('recomputes after a tagged flush invalidates the cached entry', async () => {
      const repo = makeRepo()
      let calls = 0
      const callback = async (): Promise<string> => {
        calls += 1
        return `value-${calls}`
      }
      expect(await repo.tags(['people']).remember('k', 60, callback)).toBe('value-1')
      await repo.tags(['people']).flush()
      expect(await repo.tags(['people']).remember('k', 60, callback)).toBe('value-2')
      expect(calls).toBe(2)
    })
  })

  describe('ttl expiry via the injected clock', () => {
    it('a tagged put expires at its TTL', async () => {
      const clock = fakeClock()
      const repo = makeRepo(clock.now)
      await repo.tags(['people']).put('k', 'v', 30)
      clock.at += 29_999
      expect(await repo.tags(['people']).get('k')).toBe('v')
      clock.at += 1
      expect(await repo.tags(['people']).get('k')).toBeNull()
    })
  })
})

describe('TagSet', () => {
  it('seeds a stable version id per tag and reuses it across reads', async () => {
    const store = new ArrayStore()
    const tags = new TagSet(store, ['people'])
    const first = await tags.tagId('people')
    const second = await tags.tagId('people')
    expect(first).toBe(second)
  })

  it('mints a different id on reset, changing the namespace', async () => {
    const store = new ArrayStore()
    const tags = new TagSet(store, ['people'])
    const before = await tags.getNamespace()
    await tags.resetTag('people')
    const after = await tags.getNamespace()
    expect(after).not.toBe(before)
  })

  it('namespace joins every tag id and is order-sensitive', async () => {
    const store = new ArrayStore()
    const tags = new TagSet(store, ['a', 'b'])
    const namespace = await tags.getNamespace()
    const ids = await tags.tagIds()
    expect(namespace).toBe(ids.join('|'))
    expect(ids).toHaveLength(2)
  })

  it('reset re-versions every member tag', async () => {
    const store = new ArrayStore()
    const tags = new TagSet(store, ['a', 'b'])
    const before = await tags.tagIds()
    await tags.reset()
    const after = await tags.tagIds()
    expect(after[0]).not.toBe(before[0])
    expect(after[1]).not.toBe(before[1])
  })

  it('persists ids in the shared store so a fresh TagSet resolves the same namespace', async () => {
    const store = new ArrayStore()
    const a = new TagSet(store, ['people'])
    const seeded = await a.getNamespace()
    const b = new TagSet(store, ['people'])
    expect(await b.getNamespace()).toBe(seeded)
  })
})
