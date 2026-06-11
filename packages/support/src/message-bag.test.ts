import { describe, expect, it } from 'vitest'

import { MessageBag } from './message-bag'

describe('MessageBag', () => {
  it('builds from a record, normalizing strings to lists and deduplicating', () => {
    const bag = new MessageBag({
      name: 'Name is required.',
      email: ['Email is invalid.', 'Email is invalid.', 'Email is taken.'],
    })

    expect(bag.getMessages()).toEqual({
      name: ['Name is required.'],
      email: ['Email is invalid.', 'Email is taken.'],
    })
  })

  it('adds messages, ignoring duplicate key/message pairs', () => {
    const bag = new MessageBag()
    bag.add('name', 'Required.').add('name', 'Required.').add('name', 'Too short.')

    expect(bag.get('name')).toEqual(['Required.', 'Too short.'])
    expect(bag.count()).toBe(2)
  })

  it('adds conditionally with addIf()', () => {
    const bag = new MessageBag()
    bag.addIf(true, 'a', 'added').addIf(false, 'b', 'skipped')

    expect(bag.has('a')).toBe(true)
    expect(bag.has('b')).toBe(false)
  })

  it('merges bags and records by concatenating per-key lists', () => {
    const bag = new MessageBag({ name: 'First.' })
    bag.merge({ name: 'Second.', email: ['Third.'] })
    bag.merge(new MessageBag({ email: 'Fourth.' }))

    expect(bag.getMessages()).toEqual({
      name: ['First.', 'Second.'],
      email: ['Third.', 'Fourth.'],
    })
  })

  it('answers has()/hasAny()/missing(), with wildcard support', () => {
    const bag = new MessageBag({ 'items.0.name': 'Bad.', email: 'Invalid.' })

    expect(bag.has('email')).toBe(true)
    expect(bag.has(['email', 'items.0.name'])).toBe(true)
    expect(bag.has(['email', 'nope'])).toBe(false)
    expect(bag.has('items.*')).toBe(true)
    expect(bag.has()).toBe(true)
    expect(bag.hasAny(['nope', 'email'])).toBe(true)
    expect(bag.hasAny('nope')).toBe(false)
    expect(bag.missing('nope')).toBe(true)
    expect(new MessageBag().has('email')).toBe(false)
  })

  it('returns the first message — for a key, a wildcard, or the whole bag', () => {
    const bag = new MessageBag({ name: ['A.', 'B.'], 'user.email': 'C.' })

    expect(bag.first('name')).toBe('A.')
    expect(bag.first('user.*')).toBe('C.')
    expect(bag.first()).toBe('A.')
    expect(bag.first('missing')).toBe('')
    expect(new MessageBag().first()).toBe('')
  })

  it('gets messages for exact and wildcard keys', () => {
    const bag = new MessageBag({ 'items.0': 'Zero.', 'items.1': 'One.', other: 'Other.' })

    expect(bag.get('items.0')).toEqual(['Zero.'])
    expect(bag.get('items.*')).toEqual({ 'items.0': ['Zero.'], 'items.1': ['One.'] })
    expect(bag.get('missing')).toEqual([])
    expect(bag.get('missing.*')).toEqual({})
  })

  it('formats messages with :message and :key placeholders', () => {
    const bag = new MessageBag({ email: 'is invalid' })

    expect(bag.get('email', '<li>:message</li>')).toEqual(['<li>is invalid</li>'])
    expect(bag.all('The :key field :message.')).toEqual(['The email field is invalid.'])
    expect(bag.first('email', ':key: :message')).toBe('email: is invalid')
  })

  it('uses the bag-level default format', () => {
    const bag = new MessageBag({ email: 'is invalid' })
    bag.setFormat(':key — :message')

    expect(bag.getFormat()).toBe(':key — :message')
    expect(bag.all()).toEqual(['email — is invalid'])

    bag.setFormat()
    expect(bag.all()).toEqual(['is invalid'])
  })

  it('lists all and unique messages across keys', () => {
    const bag = new MessageBag({ a: 'Same.', b: ['Same.', 'Different.'] })

    expect(bag.all()).toEqual(['Same.', 'Same.', 'Different.'])
    expect(bag.unique()).toEqual(['Same.', 'Different.'])
  })

  it('forgets a key', () => {
    const bag = new MessageBag({ a: 'One.', b: 'Two.' })
    bag.forget('a')

    expect(bag.keys()).toEqual(['b'])
    expect(bag.has('a')).toBe(false)
  })

  it('reports counts and emptiness', () => {
    const empty = new MessageBag()
    expect(empty.isEmpty()).toBe(true)
    expect(empty.isNotEmpty()).toBe(false)
    expect(empty.any()).toBe(false)
    expect(empty.count()).toBe(0)

    const bag = new MessageBag({ a: ['x', 'y'], b: 'z' })
    expect(bag.count()).toBe(3)
    expect(bag.any()).toBe(true)
    expect(bag.isNotEmpty()).toBe(true)
  })

  it('serializes to JSON as the raw message record', () => {
    const bag = new MessageBag({ a: 'x' })

    expect(JSON.stringify(bag)).toBe('{"a":["x"]}')
    expect(bag.messages()).toEqual(bag.getMessages())
  })

  it('messages() returns a defensive copy', () => {
    const bag = new MessageBag({ a: 'x' })
    const copy = bag.messages()
    copy['a']!.push('mutated')

    expect(bag.get('a')).toEqual(['x'])
  })
})
