import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CacheManager } from './manager'
import { Repository } from './repository'
import { ArrayStore } from './store'

describe('CacheManager', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'plinth-cache-mgr-'))
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  describe('store resolution', () => {
    it('resolves the array store to a working Repository', async () => {
      const manager = new CacheManager()
      const repo = manager.store('array')
      expect(repo).toBeInstanceOf(Repository)
      await repo.put('k', 'v')
      expect(await repo.get('k')).toBe('v')
    })

    it('resolves the file store, persisting to the configured directory', async () => {
      const manager = new CacheManager({ fileDirectory: directory })
      const repo = manager.store('file')
      await repo.put('k', 'v')
      // A second file-backed manager over the same directory sees the persisted value.
      expect(await new CacheManager({ fileDirectory: directory }).store('file').get('k')).toBe('v')
    })

    it('array and file stores are independent backends', async () => {
      const manager = new CacheManager({ fileDirectory: directory })
      await manager.store('array').put('k', 'in-array')
      expect(await manager.store('file').get('k')).toBeNull()
    })

    it('caches the resolved repository (same instance on repeat calls)', () => {
      const manager = new CacheManager()
      expect(manager.store('array')).toBe(manager.store('array'))
    })

    it('throws for an unknown store name', () => {
      const manager = new CacheManager()
      expect(() => manager.store('nope')).toThrow('Cache store [nope] is not defined.')
    })

    it('the file store only demands a directory when it is actually resolved', () => {
      const manager = new CacheManager()
      // No fileDirectory configured, but resolving `array` must not error.
      expect(() => manager.store('array')).not.toThrow()
      expect(() => manager.store('file')).toThrow('`fileDirectory`')
    })
  })

  describe('default store', () => {
    it('defaults to the array store when none is configured', async () => {
      const manager = new CacheManager()
      expect(manager.getDefaultStore()).toBe('array')
      await manager.store().put('k', 1)
      expect(await manager.store('array').get('k')).toBe(1)
    })

    it('honours a configured default name', () => {
      const manager = new CacheManager({ default: 'file', fileDirectory: directory })
      expect(manager.getDefaultStore()).toBe('file')
      expect(manager.store()).toBe(manager.store('file'))
    })

    it('driver() is an alias of store()', () => {
      const manager = new CacheManager()
      expect(manager.driver('array')).toBe(manager.store('array'))
    })
  })

  describe('extend', () => {
    it('registers a custom driver and resolves it', async () => {
      const manager = new CacheManager()
      manager.extend('memory', () => new ArrayStore())
      const repo = manager.store('memory')
      expect(repo).toBeInstanceOf(Repository)
      await repo.put('k', 'custom')
      expect(await repo.get('k')).toBe('custom')
    })

    it('returns this for chaining and re-resolves after replacing a driver', async () => {
      const manager = new CacheManager()
      expect(manager.extend('memory', () => new ArrayStore())).toBe(manager)
      await manager.store('memory').put('k', 'first')

      // Replacing the factory drops the cached repository, so a fresh store is built.
      manager.extend('memory', () => new ArrayStore())
      expect(await manager.store('memory').get('k')).toBeNull()
    })

    it('forwards the injected clock to repositories it builds', async () => {
      const clock = { at: 1_000_000, now: () => clock.at }
      const manager = new CacheManager({ now: clock.now })
      const repo = manager.store('array')
      await repo.put('k', 'v', 10)
      clock.at += 10_000
      expect(await repo.get('k')).toBeNull()
    })
  })
})
