import { describe, expect, it } from 'vitest'

import { ArrayStore, arrayCache, Repository, TaggedCache, TagSet, VERSION } from '.'

describe('@plinthjs/cache barrel', () => {
  it('exposes a VERSION string', () => {
    expect(typeof VERSION).toBe('string')
  })

  it('arrayCache returns a Repository backed by an array store', async () => {
    const cache = arrayCache()
    expect(cache).toBeInstanceOf(Repository)
    await cache.put('k', 'v')
    expect(await cache.get('k')).toBe('v')
  })

  it('arrayCache shares the injected clock for deterministic expiry', async () => {
    let at = 1_000_000
    const cache = arrayCache({ now: () => at })
    await cache.put('k', 'v', 10)
    at += 10_000
    expect(await cache.get('k')).toBeNull()
  })

  it('arrayCache forwards the injected clock to the locks it mints', async () => {
    let at = 1_000_000
    const cache = arrayCache({ now: () => at })
    const lock = cache.lock('l', 5) // auto-expires after 5s
    expect(await lock.acquire()).toBe(true)
    expect(await cache.lock('l').acquire()).toBe(false)
    at += 5000
    expect(await cache.lock('l').acquire()).toBe(true)
  })

  it('re-exports ArrayStore as a usable Store', async () => {
    const store = new ArrayStore()
    await store.put('k', 1)
    expect(await store.get('k')).toBe(1)
  })

  it('exposes tagged caching through the public entry point', async () => {
    const cache = arrayCache()
    const tagged = cache.tags(['people'])
    expect(tagged).toBeInstanceOf(TaggedCache)
    await tagged.put('name', 'Taylor')
    expect(await cache.tags(['people']).get('name')).toBe('Taylor')
    // A tagged flush leaves untagged entries intact.
    await cache.put('plain', 'kept')
    await cache.tags(['people']).flush()
    expect(await cache.tags(['people']).get('name')).toBeNull()
    expect(await cache.get('plain')).toBe('kept')
  })

  it('re-exports TagSet as a usable class', async () => {
    const tags = new TagSet(new ArrayStore(), ['people'])
    expect(tags.getNames()).toEqual(['people'])
  })

  it('tagged caching honours the injected clock for TTL', async () => {
    let at = 1_000_000
    const cache = arrayCache({ now: () => at })
    await cache.tags(['people']).put('k', 'v', 10)
    at += 10_000
    expect(await cache.tags(['people']).get('k')).toBeNull()
  })
})
