import { describe, expect, it } from 'vitest'

import { BindingResolutionError, Container } from './container'

class Logger {
  lines: string[] = []
  log(line: string) {
    this.lines.push(line)
  }
}

describe('Container', () => {
  it('binds and resolves via factory', () => {
    const c = new Container()
    c.bind('greeting', () => 'hello')
    expect(c.make('greeting')).toBe('hello')
  })

  it('bind is not shared (new value each make)', () => {
    const c = new Container()
    c.bind('logger', () => new Logger())
    expect(c.make('logger')).not.toBe(c.make('logger'))
  })

  it('singleton resolves once and caches', () => {
    const c = new Container()
    c.singleton('logger', () => new Logger())
    expect(c.make('logger')).toBe(c.make('logger'))
  })

  it('instance registers an existing object', () => {
    const c = new Container()
    const logger = new Logger()
    c.instance('logger', logger)
    expect(c.make('logger')).toBe(logger)
  })

  it('constructs class identifiers without a binding', () => {
    const c = new Container()
    expect(c.make(Logger)).toBeInstanceOf(Logger)
  })

  it('throws BindingResolutionError for unbound string tokens', () => {
    const c = new Container()
    expect(() => c.make('nope')).toThrow(BindingResolutionError)
    expect(c.makeOr('nope', 'fallback')).toBe('fallback')
  })

  it('passes runtime params to factories', () => {
    const c = new Container()
    c.bind('sum', (_c, params) => (params['a'] as number) + (params['b'] as number))
    expect(c.make('sum', { a: 2, b: 3 })).toBe(5)
  })

  it('resolves aliases', () => {
    const c = new Container()
    c.singleton('logger', () => new Logger())
    c.alias('logger', 'log')
    expect(c.make('log')).toBe(c.make('logger'))
  })

  it('reports bound / has', () => {
    const c = new Container()
    c.bind('x', () => 1)
    expect(c.bound('x')).toBe(true)
    expect(c.has('y')).toBe(false)
  })

  it('forget and flush remove bindings', () => {
    const c = new Container()
    c.singleton('x', () => new Logger())
    c.make('x')
    c.forget('x')
    expect(c.bound('x')).toBe(false)
    c.bind('y', () => 1)
    c.flush()
    expect(c.bound('y')).toBe(false)
  })

  describe('tagging', () => {
    it('resolves all members of a tag', () => {
      const c = new Container()
      c.bind('a', () => 'A')
      c.bind('b', () => 'B')
      c.tag(['a', 'b'], 'letters')
      // `tagged()` returns a fresh array, so sorting it in place is safe; `.toSorted()` is
      // unavailable under the project's ES2022 `lib` (TS2550), so the unicorn rule is disabled here.
      // eslint-disable-next-line unicorn/no-array-sort -- Array#toSorted not in ES2022 lib (TS2550); sorting a throwaway array is safe
      expect(c.tagged('letters').sort()).toEqual(['A', 'B'])
    })
  })

  describe('contextual binding', () => {
    it('gives different implementations based on the resolving parent', () => {
      const c = new Container()
      c.bind('disk.local', () => 'local-disk')
      c.bind('disk.s3', () => 's3-disk')

      class PhotoService {
        constructor(public disk: string) {}
      }
      class VideoService {
        constructor(public disk: string) {}
      }
      // Factories resolve their dependency via the container; contextual binding picks the disk.
      c.bind('photos', (container) => new PhotoService(container.make('disk')))
      c.bind('videos', (container) => new VideoService(container.make('disk')))

      c.when('photos').needs('disk').give('disk.local')
      c.when('videos').needs('disk').give('disk.s3')

      expect(c.make<PhotoService>('photos').disk).toBe('local-disk')
      expect(c.make<VideoService>('videos').disk).toBe('s3-disk')
    })

    it('give accepts a raw value', () => {
      const c = new Container()
      c.bind('svc', (container) => container.make('config-value'))
      c.when('svc').needs('config-value').give(42)
      expect(c.make('svc')).toBe(42)
    })
  })
})
