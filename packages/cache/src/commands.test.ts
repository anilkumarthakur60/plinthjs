import { BufferedOutput, Kernel } from '@plinthjs/console'
import { expect, it } from 'vitest'

import { cacheCommands } from './commands'
import { CacheManager } from './manager'

it('cache drop deletes one key and cache clear the rest', async () => {
  const manager = new CacheManager()
  const cache = manager.store()
  await cache.put('a', 1, 60)
  await cache.put('b', 2, 60)
  const kernel = new Kernel().registerAll(cacheCommands(() => manager))
  const out = new BufferedOutput()

  expect(await kernel.run(['cache', 'drop', 'a'], out)).toBe(0)
  expect([await cache.get('a'), await cache.get('b')]).toEqual([null, 2])
  expect(await kernel.run(['cache', 'clear'], out)).toBe(0)
  expect(await cache.get('b')).toBeNull()
  expect(await kernel.run(['cache', 'clear', 'nope'], out)).toBe(1)
})
