import { describe, expect, it } from 'vitest'

import { Config, env, parseDotenv } from './config'

describe('Config', () => {
  it('reads, writes, and checks dot-paths', () => {
    const config = new Config({ app: { name: 'Mason', debug: false } })
    expect(config.get('app.name')).toBe('Mason')
    expect(config.get('app.debug')).toBe(false)
    expect(config.get('app.missing', 'def')).toBe('def')
    expect(config.has('app.name')).toBe(true)
    expect(config.has('app.nope')).toBe(false)
    config.set('app.locale', 'en')
    expect(config.get('app.locale')).toBe('en')
  })

  it('has() distinguishes a stored false from a missing key', () => {
    const config = new Config({ flag: false })
    expect(config.has('flag')).toBe(true)
    expect(config.get('flag')).toBe(false)
  })

  it('all() returns the entire tree', () => {
    const items = { app: { name: 'Mason' } }
    const config = new Config(items)
    expect(config.all()).toEqual(items)
  })

  describe('caching', () => {
    it('cache() snapshots and loadCached() rehydrates', () => {
      const config = new Config({ app: { name: 'Mason', nested: { k: 1 } } })
      const snapshot = config.cache()

      const restored = Config.loadCached(snapshot)
      expect(restored.get('app.name')).toBe('Mason')
      expect(restored.get('app.nested.k')).toBe(1)
    })

    it('the snapshot is deep-cloned and decoupled from the live repository', () => {
      const config = new Config({ app: { name: 'Mason' } })
      const snapshot = config.cache()
      // Mutating the source after snapshotting must not leak into the snapshot.
      config.set('app.name', 'Changed')
      expect((snapshot.items['app'] as { name: string }).name).toBe('Mason')

      // And a repository hydrated from the snapshot is independent of it too.
      const restored = Config.loadCached(snapshot)
      restored.set('app.name', 'Restored')
      expect((snapshot.items['app'] as { name: string }).name).toBe('Mason')
    })

    it('the cached constructor option wins over passed-in items', () => {
      const snapshot = new Config({ app: { env: 'production' } }).cache()
      const config = new Config({ app: { env: 'local' } }, { cached: snapshot })
      expect(config.get('app.env')).toBe('production')
    })
  })
})

describe('parseDotenv', () => {
  it('parses keys, comments, quoting, and export', () => {
    const env = parseDotenv(
      [
        '# comment',
        '',
        'APP_NAME=Mason',
        'export APP_ENV=production',
        'QUOTED="hello world"',
        "SINGLE='raw $value'",
        String.raw`WITH_ESCAPE="line1\nline2"`,
        'INLINE=value # trailing comment',
      ].join('\n'),
    )
    expect(env['APP_NAME']).toBe('Mason')
    expect(env['APP_ENV']).toBe('production')
    expect(env['QUOTED']).toBe('hello world')
    expect(env['SINGLE']).toBe('raw $value')
    expect(env['WITH_ESCAPE']).toBe('line1\nline2')
    expect(env['INLINE']).toBe('value')
  })
})

describe('env', () => {
  const source = {
    BOOL_TRUE: 'true',
    BOOL_FALSE: 'false',
    NULLISH: 'null',
    EMPTY: '(empty)',
    PORT: '3000',
    RATE: '1.5',
    NAME: 'mason',
  }
  it('coerces known forms', () => {
    expect(env('BOOL_TRUE', undefined, source)).toBe(true)
    expect(env('BOOL_FALSE', undefined, source)).toBe(false)
    expect(env('NULLISH', undefined, source)).toBeNull()
    expect(env('EMPTY', undefined, source)).toBe('')
    expect(env('PORT', undefined, source)).toBe(3000)
    expect(env('RATE', undefined, source)).toBe(1.5)
    expect(env('NAME', undefined, source)).toBe('mason')
  })
  it('returns defaults (incl. thunks) when unset', () => {
    expect(env('MISSING', 'fallback', source)).toBe('fallback')
    expect(env('MISSING', () => 'lazy', source)).toBe('lazy')
  })
})

describe('Config.getMany / prepend / push', () => {
  it('getMany returns a record keyed by the requested dot-paths', () => {
    const config = new Config({ app: { name: 'Mason', env: 'local' } })
    expect(config.getMany(['app.name', 'app.env'])).toEqual({
      'app.name': 'Mason',
      'app.env': 'local',
    })
    expect(config.getMany(['app.missing'])).toEqual({ 'app.missing': undefined })
  })

  it('push appends to an array value, creating it when absent', () => {
    const config = new Config({ middleware: ['a'] })
    config.push('middleware', 'b')
    expect(config.get('middleware')).toEqual(['a', 'b'])
    config.push('listeners', 'first')
    expect(config.get('listeners')).toEqual(['first'])
  })

  it('prepend prepends to an array value, creating it when absent', () => {
    const config = new Config({ middleware: ['b'] })
    config.prepend('middleware', 'a')
    expect(config.get('middleware')).toEqual(['a', 'b'])
    config.prepend('fresh', 'only')
    expect(config.get('fresh')).toEqual(['only'])
  })

  it('wraps a present non-array value before pushing/prepending', () => {
    const config = new Config({ scalar: 'x' })
    config.push('scalar', 'y')
    expect(config.get('scalar')).toEqual(['x', 'y'])
  })
})
