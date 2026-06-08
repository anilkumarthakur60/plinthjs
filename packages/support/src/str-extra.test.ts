import { describe, expect, it } from 'vitest'

import { Str } from './str'

describe('Str identifiers', () => {
  it('uuid / orderedUuid / ulid produce valid identifiers', () => {
    expect(Str.isUuid(Str.uuid())).toBe(true)
    expect(Str.isUuid(Str.orderedUuid())).toBe(true)
    expect(Str.isUlid(Str.ulid())).toBe(true)
  })

  it('isUuid / isUlid reject junk', () => {
    expect(Str.isUuid('not-a-uuid')).toBe(false)
    expect(Str.isUuid(42)).toBe(false)
    expect(Str.isUlid('nope')).toBe(false)
    expect(Str.isUlid(null)).toBe(false)
  })
})

describe('Str.is', () => {
  it('matches wildcards and exact patterns', () => {
    expect(Str.is('foo*', 'foobar')).toBe(true)
    expect(Str.is('foo*baz', 'foo-bar-baz')).toBe(true)
    expect(Str.is('foo', 'foo')).toBe(true)
    expect(Str.is('foo', 'foobar')).toBe(false)
  })

  it('handles lists, empty patterns and regex-special literals', () => {
    expect(Str.is(['x*', 'foo*'], 'foobar')).toBe(true)
    expect(Str.is('', '')).toBe(true)
    expect(Str.is('', 'x')).toBe(false)
    expect(Str.is('a.b', 'aXb')).toBe(false)
    expect(Str.is('a.b', 'a.b')).toBe(true)
  })
})

describe('Str.isMatch / match / matchAll', () => {
  it('isMatch tests one or many regexes', () => {
    expect(Str.isMatch(/^foo/, 'foobar')).toBe(true)
    expect(Str.isMatch([/^x/, /bar$/], 'foobar')).toBe(true)
    expect(Str.isMatch(/^x/, 'foobar')).toBe(false)
  })

  it('match returns group 1 or whole match', () => {
    expect(Str.match(/b(.)r/, 'foobar')).toBe('a')
    expect(Str.match(/bar/, 'foobar')).toBe('bar')
    expect(Str.match(/zzz/, 'foobar')).toBe('')
  })

  it('matchAll collects every match', () => {
    expect(Str.matchAll(/\d/g, 'a1b2c3')).toEqual(['1', '2', '3'])
    expect(Str.matchAll(/(\w)\d/, 'a1b2')).toEqual(['a', 'b'])
    expect(Str.matchAll(/z/, 'abc')).toEqual([])
  })
})

describe('Str casing / formatting', () => {
  it('ucwords', () => {
    expect(Str.ucwords('hello world')).toBe('Hello World')
    expect(Str.ucwords('  spaced  out')).toBe('  Spaced  Out')
    expect(Str.ucwords('')).toBe('')
  })

  it('squish', () => {
    expect(Str.squish('  foo   bar  baz ')).toBe('foo bar baz')
    expect(Str.squish('foo\t\nbar')).toBe('foo bar')
    expect(Str.squish('   ')).toBe('')
  })

  it('reverse preserves surrogate pairs', () => {
    expect(Str.reverse('abc')).toBe('cba')
    expect(Str.reverse('a😀b')).toBe('b😀a')
    expect(Str.reverse('')).toBe('')
  })

  it('swap', () => {
    expect(Str.swap({ foo: 'bar', bar: 'baz' }, 'foo bar')).toBe('bar baz')
    expect(Str.swap({ Hi: 'Bye' }, 'Hi there, Hi')).toBe('Bye there, Bye')
    // longest key wins over a shorter overlapping one
    expect(Str.swap({ a: 'X', ab: 'Y' }, 'ab a')).toBe('Y X')
  })
})

describe('Str substrings', () => {
  it('substr with negative start / length', () => {
    /* eslint-disable unicorn/prefer-string-slice -- Str.substr is our Laravel-parity method, not String#substr. */
    expect(Str.substr('abcdef', 1, 2)).toBe('bc')
    expect(Str.substr('abcdef', -2)).toBe('ef')
    expect(Str.substr('abcdef', 1, -1)).toBe('bcde')
    expect(Str.substr('abcdef', 2)).toBe('cdef')
    /* eslint-enable unicorn/prefer-string-slice */
  })

  it('substrCount', () => {
    expect(Str.substrCount('hello hello', 'lo')).toBe(2)
    expect(Str.substrCount('aaaa', 'aa')).toBe(2)
    expect(Str.substrCount('abc', '')).toBe(0)
  })

  it('substrReplace', () => {
    expect(Str.substrReplace('abcdef', 'X', 2, 2)).toBe('abXef')
    expect(Str.substrReplace('abcdef', 'X', 2)).toBe('abX')
    expect(Str.substrReplace('abcdef', 'X', -2)).toBe('abcdX')
    expect(Str.substrReplace('abcdef', 'X', 2, 0)).toBe('abXcdef')
  })

  it('take', () => {
    expect(Str.take('abcdef', 3)).toBe('abc')
    expect(Str.take('abcdef', -2)).toBe('ef')
    expect(Str.take('abc', 0)).toBe('')
  })

  it('charAt', () => {
    expect(Str.charAt('abc', 0)).toBe('a')
    expect(Str.charAt('abc', -1)).toBe('c')
    expect(Str.charAt('abc', 5)).toBe('')
  })

  it('position', () => {
    expect(Str.position('hello', 'l')).toBe(2)
    expect(Str.position('hello', 'l', 3)).toBe(3)
    expect(Str.position('hello', 'z')).toBe(false)
  })
})

describe('Str words', () => {
  it('wordCount', () => {
    expect(Str.wordCount('hello world')).toBe(2)
    expect(Str.wordCount('  one   two  three ')).toBe(3)
    expect(Str.wordCount('   ')).toBe(0)
  })

  it('wordWrap', () => {
    expect(Str.wordWrap('a b c d e', 3)).toBe('a b\nc d\ne')
    expect(Str.wordWrap('the quick brown', 10)).toBe('the quick\nbrown')
    // long word kept intact by default
    expect(Str.wordWrap('abcdefghij', 5)).toBe('abcdefghij')
    // long word cut when asked
    expect(Str.wordWrap('abcdefghij', 5, '\n', true)).toBe('abcde\nfghij')
  })

  it('excerpt', () => {
    // Canonical Laravel example.
    expect(Str.excerpt('This is my name', 'my', { radius: 3 })).toBe('...is my na...')
    expect(Str.excerpt('This is a beautiful morning', 'beautiful', { radius: 5 })).toBe(
      '...is a beautiful morn...',
    )
    expect(Str.excerpt('Hello world', 'world', { radius: 100 })).toBe('Hello world')
    expect(Str.excerpt('Hello world', 'missing')).toBeNull()
    expect(Str.excerpt('Hello world', '', { radius: 3 })).toBe('Hel...')
    expect(Str.excerpt('Taylor', 'lor', { radius: 1, omission: '(...)' })).toBe('(...)ylor')
  })
})

describe('Str replace family', () => {
  it('replace handles string, list and case-insensitivity', () => {
    expect(Str.replace('foo', 'bar', 'foo foo')).toBe('bar bar')
    expect(Str.replace(['a', 'b'], ['1', '2'], 'a b a')).toBe('1 2 1')
    expect(Str.replace(['a', 'b'], 'X', 'a b')).toBe('X X')
    expect(Str.replace('foo', 'bar', 'FOO foo', false)).toBe('bar bar')
  })

  it('replaceArray', () => {
    expect(Str.replaceArray('?', ['a', 'b'], '? and ?')).toBe('a and b')
    expect(Str.replaceArray('?', ['a'], '? and ?')).toBe('a and ?')
    expect(Str.replaceArray('', ['a'], 'x')).toBe('x')
  })

  it('replaceStart / replaceEnd', () => {
    expect(Str.replaceStart('Hello', 'Hi', 'Hello World')).toBe('Hi World')
    expect(Str.replaceStart('World', 'Hi', 'Hello World')).toBe('Hello World')
    expect(Str.replaceEnd('World', '!', 'Hello World')).toBe('Hello !')
    expect(Str.replaceEnd('Hello', '!', 'Hello World')).toBe('Hello World')
  })

  it('remove', () => {
    expect(Str.remove('o', 'foobar')).toBe('fbar')
    expect(Str.remove(['o', 'a'], 'foobar')).toBe('fbr')
    expect(Str.remove('O', 'foobar', false)).toBe('fbar')
  })
})

describe('Str chop / wrap / trim / dedupe', () => {
  it('chopStart / chopEnd', () => {
    expect(Str.chopStart('https://laravel.com', 'https://')).toBe('laravel.com')
    expect(Str.chopStart('laravel.com', ['http://', 'https://'])).toBe('laravel.com')
    expect(Str.chopEnd('app.php', '.php')).toBe('app')
    expect(Str.chopEnd('app.js', ['.php', '.js'])).toBe('app')
  })

  it('wrap / unwrap', () => {
    expect(Str.wrap('value', '"')).toBe('"value"')
    expect(Str.wrap('is', 'before-', '-after')).toBe('before-is-after')
    expect(Str.unwrap('"value"', '"')).toBe('value')
    expect(Str.unwrap('value', '"')).toBe('value')
  })

  it('trim / ltrim / rtrim with and without charlist', () => {
    expect(Str.trim('  hi  ')).toBe('hi')
    expect(Str.trim('xxhixx', 'x')).toBe('hi')
    expect(Str.ltrim('  hi  ')).toBe('hi  ')
    expect(Str.ltrim('--hi--', '-')).toBe('hi--')
    expect(Str.rtrim('  hi  ')).toBe('  hi')
    expect(Str.rtrim('--hi--', '-')).toBe('--hi')
  })

  it('deduplicate', () => {
    expect(Str.deduplicate('a   b    c')).toBe('a b c')
    expect(Str.deduplicate('a---b', '-')).toBe('a-b')
    expect(Str.deduplicate('a//b//c', '/')).toBe('a/b/c')
  })
})

describe('Str predicates / conversions', () => {
  it('doesntContain', () => {
    expect(Str.doesntContain('hello', 'z')).toBe(true)
    expect(Str.doesntContain('hello', 'ell')).toBe(false)
    expect(Str.doesntContain('hello', ['x', 'z'])).toBe(true)
  })

  it('isAscii', () => {
    expect(Str.isAscii('hello')).toBe(true)
    expect(Str.isAscii('café')).toBe(false)
    expect(Str.isAscii('')).toBe(true)
  })

  it('isJson', () => {
    expect(Str.isJson('{"a":1}')).toBe(true)
    expect(Str.isJson('[1,2,3]')).toBe(true)
    expect(Str.isJson('{a:1}')).toBe(false)
    expect(Str.isJson(123)).toBe(false)
  })

  it('isUrl', () => {
    expect(Str.isUrl('https://laravel.com')).toBe(true)
    expect(Str.isUrl('not a url')).toBe(false)
    expect(Str.isUrl('ftp://host', ['http', 'https'])).toBe(false)
    expect(Str.isUrl('https://host', ['http', 'https'])).toBe(true)
  })

  it('ascii', () => {
    expect(Str.ascii('café')).toBe('cafe')
    expect(Str.ascii('Über')).toBe('Uber')
    expect(Str.ascii('hello')).toBe('hello')
  })

  it('toBase64 / fromBase64 round-trip', () => {
    expect(Str.toBase64('hello')).toBe('aGVsbG8=')
    expect(Str.fromBase64('aGVsbG8=')).toBe('hello')
    expect(Str.fromBase64(Str.toBase64('café'))).toBe('café')
  })

  it('numbers', () => {
    expect(Str.numbers('(555) 123-4567')).toBe('5551234567')
    expect(Str.numbers('abc')).toBe('')
    expect(Str.numbers('a1b2c3')).toBe('123')
  })
})

describe('Str.pluralStudly', () => {
  it('pluralizes the trailing word, preserving casing', () => {
    expect(Str.pluralStudly('VerifiedHuman')).toBe('VerifiedHumans')
    expect(Str.pluralStudly('UserGroup')).toBe('UserGroups')
    expect(Str.pluralStudly('UserGroup', 1)).toBe('UserGroup')
    expect(Str.pluralStudly('Category')).toBe('Categories')
    expect(Str.pluralStudly('Child')).toBe('Childs')
    expect(Str.pluralStudly('Box')).toBe('Boxes')
  })
})

describe('Stringable new chain methods', () => {
  it('string-returning wrappers', () => {
    expect(Str.of('hello world').ucwords().toString()).toBe('Hello World')
    expect(Str.of('  a   b ').squish().value).toBe('a b')
    // eslint-disable-next-line unicorn/no-array-reverse -- Stringable.reverse is our method, not Array#reverse.
    expect(Str.of('abc').reverse().value).toBe('cba')
    // eslint-disable-next-line unicorn/prefer-string-slice -- Stringable.substr is Laravel-parity, not String#substr.
    expect(Str.of('abcdef').substr(1, 2).value).toBe('bc')
    expect(Str.of('abcdef').take(-2).value).toBe('ef')
    expect(Str.of('val').wrapWith('"').value).toBe('"val"')
    expect(Str.of('"val"').unwrap('"').value).toBe('val')
    expect(Str.of('--hi--').ltrim('-').value).toBe('hi--')
    expect(Str.of('--hi--').rtrim('-').value).toBe('--hi')
    expect(Str.of('a---b').deduplicate('-').value).toBe('a-b')
    expect(Str.of('Hello World').replaceStart('Hello', 'Hi').value).toBe('Hi World')
    expect(Str.of('Hello World').replaceEnd('World', '!').value).toBe('Hello !')
    expect(Str.of('foo bar').swap({ foo: 'bar', bar: 'baz' }).value).toBe('bar baz')
    expect(Str.of('café').ascii().value).toBe('cafe')
    expect(Str.of('hello').toBase64().value).toBe('aGVsbG8=')
    expect(Str.of('aGVsbG8=').fromBase64().value).toBe('hello')
    expect(Str.of('a1b2').numbers().value).toBe('12')
  })

  it('value-returning wrappers', () => {
    expect(Str.of('foobar').isMatch(/^foo/)).toBe(true)
    expect(Str.of('café').isAscii()).toBe(false)
    expect(Str.of('{"a":1}').isJson()).toBe(true)
    expect(Str.of('https://laravel.com').isUrl()).toBe(true)
    expect(Str.of('one two three').wordCount()).toBe(3)
    expect(Str.of('hello hello').substrCount('lo')).toBe(2)
    expect(Str.of('hello').position('l')).toBe(2)
    expect(Str.of('hello').position('z')).toBe(false)
    expect(Str.of('hello').doesntContain('z')).toBe(true)
  })
})
