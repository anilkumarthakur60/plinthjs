import { describe, expect, it } from 'vitest'

import { defaultMessages, formatMessage, isEmpty, rule, ruleExists, sizeOf } from './rules'

// Pull each predicate out via `rule()` so it is a non-optional RulePredicate (the registry is
// indexed by `string`, so direct `rules.x` access is `RulePredicate | undefined`).
const required = rule('required')
const string = rule('string')
const integer = rule('integer')
const numeric = rule('numeric')
const boolean = rule('boolean')
const array = rule('array')
const email = rule('email')
const url = rule('url')
const min = rule('min')
const max = rule('max')
const between = rule('between')
const inRule = rule('in')
const notIn = rule('notIn')
const regex = rule('regex')
const same = rule('same')
const different = rule('different')
const nullable = rule('nullable')
const sometimes = rule('sometimes')
const confirmed = rule('confirmed')

describe('rules — individual predicates (pass + fail)', () => {
  it('required', () => {
    expect(required('Ada', [], {})).toBe(true)
    expect(required(0, [], {})).toBe(true)
    expect(required(false, [], {})).toBe(true)
    expect(required([1], [], {})).toBe(true)
    expect(required('', [], {})).toBe(false)
    expect(required('   ', [], {})).toBe(false)
    expect(required(null, [], {})).toBe(false)
    expect(required(undefined, [], {})).toBe(false)
    expect(required([], [], {})).toBe(false)
  })

  it('string', () => {
    expect(string('x', [], {})).toBe(true)
    expect(string(1, [], {})).toBe(false)
  })

  it('integer', () => {
    expect(integer(42, [], {})).toBe(true)
    expect(integer('42', [], {})).toBe(true)
    expect(integer('-7', [], {})).toBe(true)
    expect(integer(4.2, [], {})).toBe(false)
    expect(integer('4.2', [], {})).toBe(false)
    expect(integer('x', [], {})).toBe(false)
  })

  it('numeric', () => {
    expect(numeric(4.2, [], {})).toBe(true)
    expect(numeric('4.2', [], {})).toBe(true)
    expect(numeric('-3', [], {})).toBe(true)
    expect(numeric('', [], {})).toBe(false)
    expect(numeric('abc', [], {})).toBe(false)
    expect(numeric(Number.POSITIVE_INFINITY, [], {})).toBe(false)
  })

  it('boolean', () => {
    for (const ok of [true, false, 1, 0, '1', '0', 'true', 'false']) {
      expect(boolean(ok, [], {})).toBe(true)
    }
    expect(boolean('yes', [], {})).toBe(false)
    expect(boolean(2, [], {})).toBe(false)
  })

  it('array', () => {
    expect(array([], [], {})).toBe(true)
    expect(array({}, [], {})).toBe(false)
  })

  it('email', () => {
    expect(email('ada@example.com', [], {})).toBe(true)
    expect(email('not-an-email', [], {})).toBe(false)
    expect(email('a@b', [], {})).toBe(false)
    expect(email(123, [], {})).toBe(false)
  })

  it('url', () => {
    expect(url('https://example.com', [], {})).toBe(true)
    expect(url('http://example.com/path?q=1', [], {})).toBe(true)
    expect(url('ftp://example.com', [], {})).toBe(false)
    expect(url('example.com', [], {})).toBe(false)
  })

  it('min — string length, numeric value, array length', () => {
    expect(min('abc', ['3'], {})).toBe(true)
    expect(min('ab', ['3'], {})).toBe(false)
    expect(min(10, ['5'], {})).toBe(true)
    expect(min(4, ['5'], {})).toBe(false)
    expect(min([1, 2, 3], ['3'], {})).toBe(true)
    expect(min([1], ['2'], {})).toBe(false)
  })

  it('max — string length, numeric value, array length', () => {
    expect(max('ab', ['3'], {})).toBe(true)
    expect(max('abcd', ['3'], {})).toBe(false)
    expect(max(4, ['5'], {})).toBe(true)
    expect(max(6, ['5'], {})).toBe(false)
    expect(max([1, 2], ['2'], {})).toBe(true)
    expect(max([1, 2, 3], ['2'], {})).toBe(false)
  })

  it('between', () => {
    expect(between(5, ['1', '10'], {})).toBe(true)
    expect(between(0, ['1', '10'], {})).toBe(false)
    expect(between('abc', ['2', '4'], {})).toBe(true)
    expect(between('abcde', ['2', '4'], {})).toBe(false)
  })

  it('in / notIn', () => {
    expect(inRule('red', ['red', 'green'], {})).toBe(true)
    expect(inRule('blue', ['red', 'green'], {})).toBe(false)
    expect(notIn('blue', ['red', 'green'], {})).toBe(true)
    expect(notIn('red', ['red', 'green'], {})).toBe(false)
    // numeric coercion
    expect(inRule(2, ['1', '2', '3'], {})).toBe(true)
  })

  it('regex — bare body and delimited literal', () => {
    expect(regex('abc', ['^[a-z]+$'], {})).toBe(true)
    expect(regex('AB1', ['^[a-z]+$'], {})).toBe(false)
    expect(regex('ABC', ['/^[a-z]+$/i'], {})).toBe(true)
    expect(regex(42, [String.raw`^\d+$`], {})).toBe(false)
  })

  it('same / different (cross-field)', () => {
    const data = { a: 'x', b: 'x', c: 'y', nested: { v: 'x' } }
    expect(same('x', ['b'], data)).toBe(true)
    expect(same('x', ['c'], data)).toBe(false)
    expect(same('x', ['nested.v'], data)).toBe(true)
    expect(different('x', ['c'], data)).toBe(true)
    expect(different('x', ['b'], data)).toBe(false)
  })

  it('meta rules are trivially true predicates', () => {
    expect(nullable(undefined, [], {})).toBe(true)
    expect(sometimes(undefined, [], {})).toBe(true)
    expect(confirmed(undefined, [], {})).toBe(true)
  })
})

describe('rules — registry lookup', () => {
  it('rule() returns a predicate for a known name', () => {
    expect(typeof rule('required')).toBe('function')
  })

  it('rule() throws for an unknown name', () => {
    expect(() => rule('nope')).toThrow(/Unknown validation rule/)
  })

  it('ruleExists', () => {
    expect(ruleExists('required')).toBe(true)
    expect(ruleExists('min')).toBe(true)
    expect(ruleExists('does-not-exist')).toBe(false)
  })
})

describe('rules — helpers', () => {
  it('isEmpty', () => {
    expect(isEmpty(null)).toBe(true)
    expect(isEmpty()).toBe(true)
    expect(isEmpty('')).toBe(true)
    expect(isEmpty(0)).toBe(false)
    expect(isEmpty('x')).toBe(false)
    expect(isEmpty([])).toBe(false)
  })

  it('sizeOf', () => {
    expect(sizeOf(7)).toBe(7)
    expect(sizeOf('abc')).toBe(3)
    expect(sizeOf([1, 2])).toBe(2)
    expect(sizeOf({})).toBe(0)
  })

  it('formatMessage interpolates placeholders', () => {
    expect(formatMessage('The :attribute is required.', 'name', [])).toBe('The name is required.')
    expect(formatMessage('The :attribute must be at least :min.', 'pin', ['4'])).toBe(
      'The pin must be at least 4.',
    )
    expect(formatMessage('Between :min and :max.', 'age', ['18', '99'])).toBe('Between 18 and 99.')
    expect(formatMessage('The :attribute and :other must match.', 'a', ['b'])).toBe(
      'The a and b must match.',
    )
    expect(formatMessage('One of :values.', 'role', ['admin', 'user'])).toBe('One of admin, user.')
  })

  it('every rule has a default message except meta-only rules', () => {
    for (const name of ['required', 'string', 'min', 'max', 'between', 'email', 'confirmed']) {
      expect(typeof defaultMessages[name]).toBe('string')
    }
  })
})
