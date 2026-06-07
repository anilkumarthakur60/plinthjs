import { describe, expect, it } from 'vitest'

import { ErrorBag } from './error-bag'

describe('ErrorBag', () => {
  it('starts empty', () => {
    const bag = new ErrorBag()
    expect(bag.isEmpty()).toBe(true)
    expect(bag.isNotEmpty()).toBe(false)
    expect(bag.count()).toBe(0)
    expect(bag.all()).toEqual({})
    expect(bag.keys()).toEqual([])
  })

  it('adds and reports messages per field', () => {
    const bag = new ErrorBag()
    bag.add('name', 'The name field is required.')
    expect(bag.isEmpty()).toBe(false)
    expect(bag.isNotEmpty()).toBe(true)
    expect(bag.has('name')).toBe(true)
    expect(bag.has('email')).toBe(false)
    expect(bag.count()).toBe(1)
  })

  it('appends multiple messages for the same field in order', () => {
    const bag = new ErrorBag()
    bag.add('email', 'required')
    bag.add('email', 'email')
    expect(bag.get('email')).toEqual(['required', 'email'])
    expect(bag.count()).toBe(2)
    expect(bag.keys()).toEqual(['email'])
  })

  it('first(field) returns the earliest message, or "" when clean', () => {
    const bag = new ErrorBag()
    bag.add('email', 'required')
    bag.add('email', 'email')
    expect(bag.first('email')).toBe('required')
    expect(bag.first('missing')).toBe('')
  })

  it('first() with no field returns the first message of the first field', () => {
    const bag = new ErrorBag()
    bag.add('name', 'name required')
    bag.add('email', 'email required')
    expect(bag.first()).toBe('name required')
  })

  it('first() returns "" on an empty bag', () => {
    expect(new ErrorBag().first()).toBe('')
  })

  it('get() returns a copy, not the internal array', () => {
    const bag = new ErrorBag()
    bag.add('name', 'a')
    const got = bag.get('name')
    got.push('mutated')
    expect(bag.get('name')).toEqual(['a'])
  })

  it('all() returns every field grouped', () => {
    const bag = new ErrorBag()
    bag.add('name', 'a')
    bag.add('email', 'b')
    bag.add('email', 'c')
    expect(bag.all()).toEqual({ name: ['a'], email: ['b', 'c'] })
  })

  it('add() is chainable', () => {
    const bag = new ErrorBag()
    expect(bag.add('a', '1').add('b', '2')).toBe(bag)
  })
})
