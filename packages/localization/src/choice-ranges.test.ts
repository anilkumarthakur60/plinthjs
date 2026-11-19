import { describe, expect, it } from 'vitest'

import { Translator } from './translator'

/** A translator carrying a single pluralizable line under `key`, for choice() range tests. */
function withLine(line: string): Translator {
  return new Translator({ locale: 'en', fallback: 'en' }).addMessages('en', { key: line })
}

describe('choice - explicit ranges', () => {
  describe('{n} exact and [lo,hi] / [lo,*] interval forms', () => {
    const line = '{0} There are none|[1,19] There are some|[20,*] There are many'

    it('matches the exact {0} form for zero', () => {
      const t = withLine(line)
      expect(t.choice('key', 0)).toBe('There are none')
    })

    it('matches the [1,19] inclusive range at both ends and inside', () => {
      const t = withLine(line)
      expect(t.choice('key', 1)).toBe('There are some')
      expect(t.choice('key', 10)).toBe('There are some')
      expect(t.choice('key', 19)).toBe('There are some')
    })

    it('matches the [20,*] open-ended range from its lower bound upward', () => {
      const t = withLine(line)
      expect(t.choice('key', 20)).toBe('There are many')
      expect(t.choice('key', 1000)).toBe('There are many')
    })
  })

  describe('exact {n} wins over an overlapping range', () => {
    it('prefers a precise count match to a containing interval', () => {
      const t = withLine('{1} exactly one|[1,5] a handful')
      expect(t.choice('key', 1)).toBe('exactly one')
      expect(t.choice('key', 3)).toBe('a handful')
    })
  })

  describe('fallback to singular|plural when no interval is declared', () => {
    it('picks the first segment for one and the last for anything else', () => {
      const t = withLine('apple|apples')
      expect(t.choice('key', 1)).toBe('apple')
      expect(t.choice('key', 2)).toBe('apples')
      expect(t.choice('key', 0)).toBe('apples')
    })

    it('returns a lone segment unchanged regardless of count', () => {
      const t = withLine('only one form')
      expect(t.choice('key', 1)).toBe('only one form')
      expect(t.choice('key', 5)).toBe('only one form')
    })
  })

  describe('count and replacement interpolation', () => {
    it('injects :count and the brace {count} form into the chosen segment', () => {
      const t = withLine('{0} no items|[1,*] :count items ({count})')
      expect(t.choice('key', 0)).toBe('no items')
      expect(t.choice('key', 3)).toBe('3 items (3)')
    })

    it('merges extra replacements alongside the count', () => {
      const t = withLine('[1,*] :count for :name')
      expect(t.choice('key', 2, { name: 'Sam' })).toBe('2 for Sam')
      expect(t.choice('key', 7, { name: 'Pat' })).toBe('7 for Pat')
    })
  })

  describe('explicit ranges resolved through a fallback locale', () => {
    it('honours interval selection on a fallback-locale line', () => {
      const t = new Translator({ locale: 'fr', fallback: 'en' }).addMessages('en', {
        key: '{0} none|[1,*] some',
      })
      expect(t.choice('key', 0)).toBe('none')
      expect(t.choice('key', 5)).toBe('some')
    })
  })
})

describe('range segments do not consume positional slots', () => {
  const ru = '{0} нет яблок|:count яблоко|:count яблока|:count яблок'
  const make = (locale: string): Translator => {
    const t = new Translator({ locale, fallback: 'en' })
    t.addLines(locale, { apples: ru, items: '{0} z' })
    return t
  }

  it('Russian forms with a leading {0} range', () => {
    const t = make('ru')
    expect(t.choice('apples', 0)).toBe('нет яблок')
    expect(t.choice('apples', 1)).toBe('1 яблоко')
    expect(t.choice('apples', 3)).toBe('3 яблока')
    expect(t.choice('apples', 5)).toBe('5 яблок')
    expect(t.choice('apples', 21)).toBe('21 яблоко')
  })

  it('Arabic six forms with ranges mixed in', () => {
    const t = new Translator({ locale: 'ar', fallback: 'en' })
    t.addLines('ar', { items: '{7} seven|zero|one|two|few|many|other|[1000,*] lots' })
    expect(t.choice('items', 7)).toBe('seven')
    expect(t.choice('items', 0)).toBe('zero')
    expect(t.choice('items', 1)).toBe('one')
    expect(t.choice('items', 2)).toBe('two')
    expect(t.choice('items', 5)).toBe('few')
    expect(t.choice('items', 50)).toBe('many')
    expect(t.choice('items', 101)).toBe('other')
    expect(t.choice('items', 5000)).toBe('lots')
  })
})
