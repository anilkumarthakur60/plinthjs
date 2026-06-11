import { describe, expect, it } from 'vitest'

import { Translator } from './translator'

/** A translator seeded with a small English bag; tests add more per case. */
function makeTranslator(locale = 'en', fallback = 'en'): Translator {
  return new Translator({ locale, fallback })
}

describe('Translator', () => {
  describe('get — basic resolution', () => {
    it('returns a registered top-level line', () => {
      const t = makeTranslator()
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.get('greeting')).toBe('Hello')
    })

    it('resolves a nested dot-path key', () => {
      const t = makeTranslator()
      t.addMessages('en', { auth: { failed: 'These credentials do not match.' } })
      expect(t.get('auth.failed')).toBe('These credentials do not match.')
    })

    it('resolves a deeply nested dot-path key', () => {
      const t = makeTranslator()
      t.addMessages('en', { a: { b: { c: 'deep' } } })
      expect(t.get('a.b.c')).toBe('deep')
    })

    it('returns the key itself when missing', () => {
      const t = makeTranslator()
      expect(t.get('nope.not.here')).toBe('nope.not.here')
    })

    it('returns the key when a dot-path resolves to a nested object, not a string', () => {
      const t = makeTranslator()
      t.addMessages('en', { auth: { failed: 'x' } })
      expect(t.get('auth')).toBe('auth')
    })

    it('honours an explicit locale argument over the active one', () => {
      const t = makeTranslator('en', 'en')
      t.addMessages('en', { hi: 'Hello' })
      t.addMessages('es', { hi: 'Hola' })
      expect(t.get('hi', {}, 'es')).toBe('Hola')
    })
  })

  describe('addLines — flat dot-keyed records', () => {
    it('expands flat keys into the nested bag', () => {
      const t = makeTranslator()
      t.addLines('en', { 'mail.greeting': 'Hello :name' })
      expect(t.get('mail.greeting', { name: 'Sam' })).toBe('Hello Sam')
    })

    it('coexists with nested messages under the same locale', () => {
      const t = makeTranslator()
      t.addMessages('en', { auth: { failed: 'no' } })
      t.addLines('en', { 'auth.success': 'yes' })
      expect(t.get('auth.failed')).toBe('no')
      expect(t.get('auth.success')).toBe('yes')
    })

    it('supports a single-segment flat key', () => {
      const t = makeTranslator()
      t.addLines('en', { welcome: 'Welcome' })
      expect(t.get('welcome')).toBe('Welcome')
    })
  })

  describe('addMessages — merging', () => {
    it('deep-merges successive calls for the same locale', () => {
      const t = makeTranslator()
      t.addMessages('en', { auth: { failed: 'a' } })
      t.addMessages('en', { auth: { throttle: 'b' } })
      expect(t.get('auth.failed')).toBe('a')
      expect(t.get('auth.throttle')).toBe('b')
    })

    it('later calls override earlier leaf values', () => {
      const t = makeTranslator()
      t.addMessages('en', { greeting: 'Hi' })
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.get('greeting')).toBe('Hello')
    })

    it('returns this for chaining', () => {
      const t = makeTranslator()
      expect(t.addMessages('en', { a: '1' })).toBe(t)
      expect(t.addLines('en', { b: '2' })).toBe(t)
    })
  })

  describe('replacements — placeholders and casing', () => {
    it('substitutes a lower-case :name verbatim', () => {
      const t = makeTranslator()
      t.addMessages('en', { hello: 'Hello :name' })
      expect(t.get('hello', { name: 'taylor' })).toBe('Hello taylor')
    })

    it('capitalizes a :Name placeholder', () => {
      const t = makeTranslator()
      t.addMessages('en', { hello: 'Hello :Name' })
      expect(t.get('hello', { name: 'taylor' })).toBe('Hello Taylor')
    })

    it('upper-cases a :NAME placeholder', () => {
      const t = makeTranslator()
      t.addMessages('en', { hello: 'Hello :NAME' })
      expect(t.get('hello', { name: 'taylor' })).toBe('Hello TAYLOR')
    })

    it('substitutes multiple placeholders', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: ':greeting, :Name!' })
      expect(t.get('line', { greeting: 'hi', name: 'sam' })).toBe('hi, Sam!')
    })

    it('stringifies numeric replacement values', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: 'You have :count items' })
      expect(t.get('line', { count: 3 })).toBe('You have 3 items')
    })

    it('leaves unknown placeholders untouched', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: 'Hello :name' })
      expect(t.get('line', { other: 'x' })).toBe('Hello :name')
    })

    it('does not let a short key clobber a longer overlapping placeholder', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: ':name_full' })
      expect(t.get('line', { name: 'a', name_full: 'Jane Doe' })).toBe('Jane Doe')
    })

    it('does not partially replace :names when only :name is given', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: ':names' })
      expect(t.get('line', { name: 'x' })).toBe(':names')
    })

    it('replaces every occurrence of a placeholder', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: ':name and :name' })
      expect(t.get('line', { name: 'x' })).toBe('x and x')
    })
  })

  describe('fallback locale', () => {
    it('falls back when the active locale lacks the key', () => {
      const t = makeTranslator('fr', 'en')
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.get('greeting')).toBe('Hello')
    })

    it('prefers the active locale over the fallback', () => {
      const t = makeTranslator('fr', 'en')
      t.addMessages('en', { greeting: 'Hello' })
      t.addMessages('fr', { greeting: 'Bonjour' })
      expect(t.get('greeting')).toBe('Bonjour')
    })

    it('returns the key when missing in both active and fallback locales', () => {
      const t = makeTranslator('fr', 'en')
      expect(t.get('greeting')).toBe('greeting')
    })

    it('applies replacements to a fallback-resolved line', () => {
      const t = makeTranslator('fr', 'en')
      t.addMessages('en', { hi: 'Hi :Name' })
      expect(t.get('hi', { name: 'sam' })).toBe('Hi Sam')
    })
  })

  describe('has', () => {
    it('is true for a present key', () => {
      const t = makeTranslator()
      t.addMessages('en', { a: { b: 'x' } })
      expect(t.has('a.b')).toBe(true)
    })

    it('is false for a missing key', () => {
      const t = makeTranslator()
      expect(t.has('a.b')).toBe(false)
    })

    it('is false when the key resolves to a nested object', () => {
      const t = makeTranslator()
      t.addMessages('en', { a: { b: 'x' } })
      expect(t.has('a')).toBe(false)
    })

    it('does not consult the fallback locale', () => {
      const t = makeTranslator('fr', 'en')
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.has('greeting')).toBe(false)
    })

    it('honours an explicit locale argument', () => {
      const t = makeTranslator('en', 'en')
      t.addMessages('es', { hola: 'Hola' })
      expect(t.has('hola', 'es')).toBe(true)
      expect(t.has('hola')).toBe(false)
    })
  })

  describe('locale accessors', () => {
    it('reports and updates the active locale', () => {
      const t = makeTranslator('en', 'en')
      expect(t.getLocale()).toBe('en')
      t.setLocale('de')
      expect(t.getLocale()).toBe('de')
    })

    it('setLocale changes which bag get reads', () => {
      const t = makeTranslator('en', 'fr')
      t.addMessages('de', { hi: 'Hallo' })
      t.setLocale('de')
      expect(t.get('hi')).toBe('Hallo')
    })

    it('setFallback changes the fallback consulted on a miss', () => {
      const t = makeTranslator('fr', 'en')
      t.addMessages('de', { hi: 'Hallo' })
      t.setFallback('de')
      expect(t.get('hi')).toBe('Hallo')
    })

    it('returns this from the setters for chaining', () => {
      const t = makeTranslator()
      expect(t.setLocale('de')).toBe(t)
      expect(t.setFallback('en')).toBe(t)
    })

    it('reports the fallback locale via getFallback', () => {
      const t = makeTranslator('fr', 'en')
      expect(t.getFallback()).toBe('en')
      t.setFallback('de')
      expect(t.getFallback()).toBe('de')
    })

    it('getFallback returns the first locale of a chain', () => {
      const t = new Translator({ locale: 'fr', fallback: ['de', 'en'] })
      expect(t.getFallback()).toBe('de')
    })

    it('getFallback returns an empty string when no fallback is set', () => {
      const t = new Translator({ locale: 'fr', fallback: '' })
      expect(t.getFallback()).toBe('')
    })

    it('getFallbackChain returns a fresh copy of the whole chain', () => {
      const t = new Translator({ locale: 'fr', fallback: ['de', 'en'] })
      const chain = t.getFallbackChain()
      expect(chain).toEqual(['de', 'en'])
      chain.push('mutated')
      expect(t.getFallbackChain()).toEqual(['de', 'en'])
    })
  })

  describe('fallback chain', () => {
    it('walks the chain in order until a locale resolves the key', () => {
      const t = new Translator({ locale: 'fr', fallback: ['de', 'en'] })
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.get('greeting')).toBe('Hello')
    })

    it('prefers an earlier chain entry over a later one', () => {
      const t = new Translator({ locale: 'fr', fallback: ['de', 'en'] })
      t.addMessages('de', { greeting: 'Hallo' })
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.get('greeting')).toBe('Hallo')
    })

    it('returns the key when no locale in the chain has it', () => {
      const t = new Translator({ locale: 'fr', fallback: ['de', 'en'] })
      expect(t.get('greeting')).toBe('greeting')
    })

    it('accepts a chain via setFallback', () => {
      const t = makeTranslator('fr', 'fr')
      t.addMessages('en', { greeting: 'Hello' })
      t.setFallback(['de', 'en'])
      expect(t.get('greeting')).toBe('Hello')
      expect(t.getFallbackChain()).toEqual(['de', 'en'])
    })

    it('drops empty locales from a configured chain', () => {
      const t = new Translator({ locale: 'fr', fallback: ['', 'en', ''] })
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.getFallbackChain()).toEqual(['en'])
      expect(t.get('greeting')).toBe('Hello')
    })
  })

  describe('JSON-string translations', () => {
    it('resolves a sentence key from the string map', () => {
      const t = makeTranslator()
      t.addStrings('en', { 'I love programming.': 'I love programming.' })
      expect(t.get('I love programming.')).toBe('I love programming.')
    })

    it('translates a sentence key for a non-default locale', () => {
      const t = makeTranslator('fr', 'fr')
      t.addStrings('fr', { 'Welcome to our application': 'Bienvenue sur notre application' })
      expect(t.get('Welcome to our application')).toBe('Bienvenue sur notre application')
    })

    it('matches a key containing dots literally (not as a dot-path)', () => {
      const t = makeTranslator()
      t.addStrings('en', { 'Mr. Smith said hi.': 'M. Smith a dit bonjour.' })
      t.setLocale('en')
      expect(t.get('Mr. Smith said hi.')).toBe('M. Smith a dit bonjour.')
    })

    it('applies replacements to a string-map translation', () => {
      const t = makeTranslator('fr', 'fr')
      t.addStrings('fr', { 'Hello, :name!': 'Bonjour, :name !' })
      expect(t.get('Hello, :name!', { name: 'Sam' })).toBe('Bonjour, Sam !')
    })

    it('prefers the JSON-string map over the nested bag for the same key', () => {
      const t = makeTranslator()
      t.addMessages('en', { hi: 'from bag' })
      t.addStrings('en', { hi: 'from strings' })
      expect(t.get('hi')).toBe('from strings')
    })

    it('falls through to the nested bag when the string map lacks the key', () => {
      const t = makeTranslator()
      t.addStrings('en', { other: 'x' })
      t.addMessages('en', { auth: { failed: 'no match' } })
      expect(t.get('auth.failed')).toBe('no match')
    })

    it('consults the string map across the fallback chain', () => {
      const t = makeTranslator('fr', 'en')
      t.addStrings('en', { Goodbye: 'Goodbye' })
      expect(t.get('Goodbye')).toBe('Goodbye')
    })

    it('returns the key itself when absent from both layers', () => {
      const t = makeTranslator()
      expect(t.get('Untranslated sentence')).toBe('Untranslated sentence')
    })

    it('merges successive addStrings calls, later values winning', () => {
      const t = makeTranslator()
      t.addStrings('en', { a: 'one', b: 'two' })
      t.addStrings('en', { b: 'TWO' })
      expect(t.get('a')).toBe('one')
      expect(t.get('b')).toBe('TWO')
    })

    it('returns this for chaining', () => {
      const t = makeTranslator()
      expect(t.addStrings('en', { a: 'b' })).toBe(t)
    })

    it('supports a pluralizable line stored in the string map', () => {
      const t = makeTranslator()
      t.addStrings('en', { 'apple count': 'one apple|:count apples' })
      expect(t.choice('apple count', 1)).toBe('one apple')
      expect(t.choice('apple count', 3)).toBe('3 apples')
    })
  })

  describe('hasForLocale', () => {
    it('is true for a nested-bag key in the given locale', () => {
      const t = makeTranslator('en', 'en')
      t.addMessages('es', { a: { b: 'x' } })
      expect(t.hasForLocale('a.b', 'es')).toBe(true)
    })

    it('is true for a JSON-string key in the given locale', () => {
      const t = makeTranslator('en', 'en')
      t.addStrings('es', { Hello: 'Hola' })
      expect(t.hasForLocale('Hello', 'es')).toBe(true)
    })

    it('is false for a missing key', () => {
      const t = makeTranslator()
      expect(t.hasForLocale('nope', 'en')).toBe(false)
    })

    it('does not consult the fallback chain', () => {
      const t = makeTranslator('fr', 'en')
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.hasForLocale('greeting', 'fr')).toBe(false)
    })

    it('defaults to the active locale when none is given', () => {
      const t = makeTranslator('en', 'en')
      t.addMessages('en', { greeting: 'Hello' })
      expect(t.hasForLocale('greeting')).toBe(true)
    })
  })

  describe('brace placeholders', () => {
    it('substitutes a {name} brace placeholder', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: 'Hello {name}' })
      expect(t.get('line', { name: 'Sam' })).toBe('Hello Sam')
    })

    it('substitutes both :name and {name} forms in one line', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: ':Name then {name}' })
      expect(t.get('line', { name: 'sam' })).toBe('Sam then sam')
    })

    it('injects {count} in a choice line', () => {
      const t = makeTranslator()
      t.addLines('en', { apples: 'one apple|{count} apples' })
      expect(t.choice('apples', 4)).toBe('4 apples')
    })

    it('leaves an unknown brace placeholder untouched', () => {
      const t = makeTranslator()
      t.addMessages('en', { line: 'Hello {name}' })
      expect(t.get('line', { other: 'x' })).toBe('Hello {name}')
    })
  })

  describe('choice — pipe form', () => {
    it('picks the singular for count === 1', () => {
      const t = makeTranslator()
      t.addLines('en', { apples: 'one apple|many apples' })
      expect(t.choice('apples', 1)).toBe('one apple')
    })

    it('picks the plural for count > 1', () => {
      const t = makeTranslator()
      t.addLines('en', { apples: 'one apple|many apples' })
      expect(t.choice('apples', 5)).toBe('many apples')
    })

    it('picks the plural for count === 0 in the pipe form', () => {
      const t = makeTranslator()
      t.addLines('en', { apples: 'one apple|many apples' })
      expect(t.choice('apples', 0)).toBe('many apples')
    })

    it('injects :count automatically', () => {
      const t = makeTranslator()
      t.addLines('en', { apples: 'one apple|:count apples' })
      expect(t.choice('apples', 4)).toBe('4 apples')
    })

    it('returns the unsplit line when there is no pipe', () => {
      const t = makeTranslator()
      t.addLines('en', { single: 'just one form' })
      expect(t.choice('single', 9)).toBe('just one form')
    })
  })

  describe('choice — explicit ranges', () => {
    const ranges = '{0} No notifications|[1,19] :count notifications|[20,*] Lots of notifications'

    it('matches the exact {0} segment', () => {
      const t = makeTranslator()
      t.addLines('en', { n: ranges })
      expect(t.choice('n', 0)).toBe('No notifications')
    })

    it('matches a closed [1,19] range and injects :count', () => {
      const t = makeTranslator()
      t.addLines('en', { n: ranges })
      expect(t.choice('n', 5)).toBe('5 notifications')
    })

    it('matches the lower bound of a closed range', () => {
      const t = makeTranslator()
      t.addLines('en', { n: ranges })
      expect(t.choice('n', 1)).toBe('1 notifications')
    })

    it('matches the upper bound of a closed range', () => {
      const t = makeTranslator()
      t.addLines('en', { n: ranges })
      expect(t.choice('n', 19)).toBe('19 notifications')
    })

    it('matches an open-ended [20,*] range', () => {
      const t = makeTranslator()
      t.addLines('en', { n: ranges })
      expect(t.choice('n', 50)).toBe('Lots of notifications')
    })

    it('matches an exact {n} segment for n !== 0', () => {
      const t = makeTranslator()
      t.addLines('en', { n: '{1} exactly one|{2} exactly two' })
      expect(t.choice('n', 2)).toBe('exactly two')
    })

    it('falls back to the locale plural rule when no interval matches (Laravel choose tail)', () => {
      const t = makeTranslator()
      t.addLines('en', { n: '{0} none|[1,9] few' })
      // No interval matches 100; conditions are stripped and en picks plural index 1 -> 'few'.
      expect(t.choice('n', 100)).toBe('few')
    })

    it('merges extra replacements alongside the injected :count', () => {
      const t = makeTranslator()
      t.addLines('en', { n: '[1,*] :count from :Place' })
      expect(t.choice('n', 3, { place: 'home' })).toBe('3 from Home')
    })

    it('lets an explicit :count replacement override the injected one', () => {
      const t = makeTranslator()
      t.addLines('en', { n: '[1,*] :count items' })
      expect(t.choice('n', 3, { count: 99 })).toBe('99 items')
    })

    it('honours an explicit locale for choice', () => {
      const t = makeTranslator('en', 'en')
      t.addLines('es', { apples: 'una manzana|muchas manzanas' })
      expect(t.choice('apples', 2, {}, 'es')).toBe('muchas manzanas')
    })

    it('returns the key when the choice key is missing', () => {
      const t = makeTranslator()
      expect(t.choice('missing', 1)).toBe('missing')
    })
  })
})
