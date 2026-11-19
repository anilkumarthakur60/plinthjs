import { describe, expect, it } from 'vitest'

import { Config, env, loadDotenv, parseDotenv } from './config'

describe('Config', () => {
  it('reads, writes, and checks dot-paths', () => {
    const config = new Config({ app: { name: 'Plinth', debug: false } })
    expect(config.get('app.name')).toBe('Plinth')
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
    const items = { app: { name: 'Plinth' } }
    const config = new Config(items)
    expect(config.all()).toEqual(items)
  })

  describe('caching', () => {
    it('cache() snapshots and loadCached() rehydrates', () => {
      const config = new Config({ app: { name: 'Plinth', nested: { k: 1 } } })
      const snapshot = config.cache()

      const restored = Config.loadCached(snapshot)
      expect(restored.get('app.name')).toBe('Plinth')
      expect(restored.get('app.nested.k')).toBe(1)
    })

    it('the snapshot is deep-cloned and decoupled from the live repository', () => {
      const config = new Config({ app: { name: 'Plinth' } })
      const snapshot = config.cache()
      // Mutating the source after snapshotting must not leak into the snapshot.
      config.set('app.name', 'Changed')
      expect((snapshot.items['app'] as { name: string }).name).toBe('Plinth')

      // And a repository hydrated from the snapshot is independent of it too.
      const restored = Config.loadCached(snapshot)
      restored.set('app.name', 'Restored')
      expect((snapshot.items['app'] as { name: string }).name).toBe('Plinth')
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
        'APP_NAME=Plinth',
        'export APP_ENV=production',
        'QUOTED="hello world"',
        "SINGLE='raw $value'",
        String.raw`WITH_ESCAPE="line1\nline2"`,
        'INLINE=value # trailing comment',
      ].join('\n'),
    )
    expect(env['APP_NAME']).toBe('Plinth')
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
    NAME: 'plinth',
  }
  it('coerces known forms', () => {
    expect(env('BOOL_TRUE', undefined, source)).toBe(true)
    expect(env('BOOL_FALSE', undefined, source)).toBe(false)
    expect(env('NULLISH', undefined, source)).toBeNull()
    expect(env('EMPTY', undefined, source)).toBe('')
    expect(env('PORT', undefined, source)).toBe(3000)
    expect(env('RATE', undefined, source)).toBe(1.5)
    expect(env('NAME', undefined, source)).toBe('plinth')
  })
  it('returns defaults (incl. thunks) when unset', () => {
    expect(env('MISSING', 'fallback', source)).toBe('fallback')
    expect(env('MISSING', () => 'lazy', source)).toBe('lazy')
  })
})

describe('Config.getMany / prepend / push', () => {
  it('getMany returns a record keyed by the requested dot-paths', () => {
    const config = new Config({ app: { name: 'Plinth', env: 'local' } })
    expect(config.getMany(['app.name', 'app.env'])).toEqual({
      'app.name': 'Plinth',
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

/** A fresh repository covering every runtime type the typed getters distinguish. */
const repo = (): Config =>
  new Config({
    app: {
      name: 'Plinth',
      workers: 4,
      ratio: 1.5,
      debug: true,
      providers: ['a', 'b'],
      nothing: null,
    },
  })

describe('Config typed getters', () => {
  describe('string()', () => {
    it('returns a present string and a default for a missing key', () => {
      expect(repo().string('app.name')).toBe('Plinth')
      expect(repo().string('app.missing', 'fallback')).toBe('fallback')
    })

    it('throws a descriptive TypeError for a present non-string', () => {
      expect(() => repo().string('app.workers')).toThrow(TypeError)
      expect(() => repo().string('app.workers')).toThrow(
        'Configuration value for key [app.workers] must be a string, number given.',
      )
    })

    it('throws for a missing key with no default', () => {
      expect(() => repo().string('app.missing')).toThrow(
        'Configuration value for key [app.missing] must be a string, undefined given.',
      )
    })
  })

  describe('integer()', () => {
    it('returns a present integer and a default for a missing key', () => {
      expect(repo().integer('app.workers')).toBe(4)
      expect(repo().integer('app.missing', 8)).toBe(8)
    })

    it('rejects a fractional number (the is_int semantics)', () => {
      expect(() => repo().integer('app.ratio')).toThrow(
        'Configuration value for key [app.ratio] must be an integer, number given.',
      )
    })

    it('rejects a string', () => {
      expect(() => repo().integer('app.name')).toThrow(TypeError)
    })
  })

  describe('float()', () => {
    it('returns any finite number - fractional or integral', () => {
      expect(repo().float('app.ratio')).toBe(1.5)
      expect(repo().float('app.workers')).toBe(4)
      expect(repo().float('app.missing', 0.25)).toBe(0.25)
    })

    it('throws for a present non-number', () => {
      expect(() => repo().float('app.name')).toThrow(
        'Configuration value for key [app.name] must be a float, string given.',
      )
    })
  })

  describe('boolean()', () => {
    it('returns a present boolean and a default for a missing key', () => {
      expect(repo().boolean('app.debug')).toBe(true)
      expect(repo().boolean('app.missing', false)).toBe(false)
    })

    it('throws for a present non-boolean (null is reported as null)', () => {
      expect(() => repo().boolean('app.nothing')).toThrow(
        'Configuration value for key [app.nothing] must be a boolean, null given.',
      )
    })
  })

  describe('array()', () => {
    it('returns a present array and a default for a missing key', () => {
      expect(repo().array('app.providers')).toEqual(['a', 'b'])
      expect(repo().array('app.missing', [1])).toEqual([1])
    })

    it('throws for a present non-array (an object is reported as object)', () => {
      expect(() => repo().array('app')).toThrow(
        'Configuration value for key [app] must be an array, object given.',
      )
    })
  })
})

describe('env coercion rules', () => {
  it('keeps integers with leading zeros as strings but coerces plain numbers', () => {
    const source = { ZIP: '007', ZERO: '0', DEC: '0.5', NEG: '-12' }
    expect(env('ZIP', undefined, source)).toBe('007')
    expect(env('ZERO', undefined, source)).toBe(0)
    expect(env('DEC', undefined, source)).toBe(0.5)
    expect(env('NEG', undefined, source)).toBe(-12)
  })

  it('never coerces values loaded from quoted .env entries', () => {
    const target: Record<string, string | undefined> = {}
    const prev = process.env['PLINTH_Q_PORT']
    process.env['PLINTH_Q_PORT'] = undefined
    delete process.env['PLINTH_Q_PORT']
    delete process.env['PLINTH_Q_FLAG']
    loadDotenv('PLINTH_Q_PORT="8080"\nPLINTH_Q_FLAG=\'true\'\nPLINTH_Q_PLAIN=9')
    expect(env('PLINTH_Q_PORT')).toBe('8080')
    expect(env('PLINTH_Q_FLAG')).toBe('true')
    expect(env('PLINTH_Q_PLAIN')).toBe(9)
    expect(loadDotenv('A=1', target)).toEqual(['A'])
    delete process.env['PLINTH_Q_PORT']
    delete process.env['PLINTH_Q_FLAG']
    delete process.env['PLINTH_Q_PLAIN']
    if (prev !== undefined) process.env['PLINTH_Q_PORT'] = prev
  })
})
