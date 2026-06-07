import { describe, expect, it } from 'vitest'

import { Str } from './str'

describe('Str', () => {
  it('case conversions', () => {
    expect(Str.camel('foo_bar baz')).toBe('fooBarBaz')
    expect(Str.studly('foo_bar')).toBe('FooBar')
    expect(Str.snake('fooBarBaz')).toBe('foo_bar_baz')
    expect(Str.kebab('fooBar')).toBe('foo-bar')
    expect(Str.title('foo bar')).toBe('Foo Bar')
    expect(Str.ucfirst('foo')).toBe('Foo')
    expect(Str.lcfirst('Foo')).toBe('foo')
  })

  it('snake handles already-snake and PascalCase', () => {
    expect(Str.snake('FooBar')).toBe('foo_bar')
    expect(Str.snake('already_snake')).toBe('already_snake')
  })

  it('slug', () => {
    expect(Str.slug('Hello, World!')).toBe('hello-world')
    expect(Str.slug('Café del Mar')).toBe('cafe-del-mar')
    expect(Str.slug('a  b', '_')).toBe('a_b')
  })

  it('limit / words', () => {
    expect(Str.limit('hello world', 5)).toBe('hello...')
    expect(Str.limit('hi', 5)).toBe('hi')
    expect(Str.words('a b c d', 2)).toBe('a b...')
  })

  it('contains family', () => {
    expect(Str.contains('hello', 'ell')).toBe(true)
    expect(Str.contains('hello', ['x', 'lo'])).toBe(true)
    expect(Str.containsAll('hello world', ['hello', 'world'])).toBe(true)
    expect(Str.startsWith('hello', 'he')).toBe(true)
    expect(Str.endsWith('hello', ['x', 'lo'])).toBe(true)
  })

  it('before / after / between', () => {
    expect(Str.before('a@b.com', '@')).toBe('a')
    expect(Str.after('a@b.com', '@')).toBe('b.com')
    expect(Str.beforeLast('a.b.c', '.')).toBe('a.b')
    expect(Str.afterLast('a.b.c', '.')).toBe('c')
    expect(Str.between('[x]', '[', ']')).toBe('x')
  })

  it('start / finish idempotent', () => {
    expect(Str.start('foo', '/')).toBe('/foo')
    expect(Str.start('/foo', '/')).toBe('/foo')
    expect(Str.finish('foo', '/')).toBe('foo/')
    expect(Str.finish('foo/', '/')).toBe('foo/')
  })

  it('replaceFirst / replaceLast', () => {
    expect(Str.replaceFirst('a', 'X', 'banana')).toBe('bXnana')
    expect(Str.replaceLast('a', 'X', 'banana')).toBe('bananX')
  })

  it('mask', () => {
    expect(Str.mask('1234567890', '*', 2, 4)).toBe('12****7890')
    expect(Str.mask('secret', '*', -3)).toBe('sec***')
  })

  it('random is deterministic with a seeded rng', () => {
    expect(Str.random(4, () => 0)).toBe('AAAA')
  })

  it('plural / singular common rules', () => {
    expect(Str.plural('cat')).toBe('cats')
    expect(Str.plural('bus')).toBe('buses')
    expect(Str.plural('city')).toBe('cities')
    expect(Str.plural('cat', 1)).toBe('cat')
    expect(Str.singular('cities')).toBe('city')
    expect(Str.singular('buses')).toBe('bus')
    expect(Str.singular('cats')).toBe('cat')
  })

  describe('Stringable', () => {
    it('chains fluently and unwraps', () => {
      const result = Str.of('  Hello World  ').trim().slug().value
      expect(result).toBe('hello-world')
    })
    it('append / prepend / when', () => {
      expect(Str.of('foo').append('bar').toString()).toBe('foobar')
      expect(Str.of('foo').prepend('bar').toString()).toBe('barfoo')
      expect(
        Str.of('foo')
          .when(true, (s) => s.upper())
          .toString(),
      ).toBe('FOO')
      expect(
        Str.of('foo')
          .when(false, (s) => s.upper())
          .toString(),
      ).toBe('foo')
    })
  })
})
