import { describe, expect, it } from 'vitest'

import { Collection } from './collection'
import { Fluent } from './fluent'

describe('Fluent', () => {
  it('reads attributes with get(), including dot-paths and defaults', () => {
    const fluent = Fluent.make({ name: 'Taylor', address: { city: 'Little Rock' } })

    expect(fluent.get('name')).toBe('Taylor')
    expect(fluent.get('address.city')).toBe('Little Rock')
    expect(fluent.get('missing')).toBeUndefined()
    expect(fluent.get('missing', 'fallback')).toBe('fallback')
    expect(fluent.get('missing', () => 'lazy')).toBe('lazy')
  })

  it('sets attributes fluently with dot-path support', () => {
    const fluent = new Fluent<unknown>()
    const result = fluent.set('name', 'Plinth').set('meta.version', 1)

    expect(result).toBe(fluent)
    expect(fluent.get('name')).toBe('Plinth')
    expect(fluent.get('meta.version')).toBe(1)
  })

  it('fills attributes, overwriting existing keys', () => {
    const fluent = new Fluent<number>({ a: 1, b: 2 })
    fluent.fill({ b: 20, c: 30 })

    expect(fluent.all()).toEqual({ a: 1, b: 20, c: 30 })
  })

  it('value() reads exact top-level keys only', () => {
    const fluent = Fluent.make({ 'dotted.key': 'literal', nested: { key: 'deep' } })

    expect(fluent.value('dotted.key')).toBe('literal')
    expect(fluent.value('missing', 'fallback')).toBe('fallback')
    expect(fluent.value('missing', () => 'lazy')).toBe('lazy')
  })

  it('scope() returns a nested Fluent', () => {
    const fluent = Fluent.make({ user: { name: 'Anil', role: 'admin' }, tags: ['a', 'b'] })

    const user = fluent.scope('user')
    expect(user).toBeInstanceOf(Fluent)
    expect(user.get('name')).toBe('Anil')

    expect(fluent.scope('tags').all()).toEqual({ 0: 'a', 1: 'b' })
    expect(fluent.scope('missing').isEmpty()).toBe(true)
  })

  it('all() returns a copy, optionally narrowed to dot-path keys', () => {
    const fluent = Fluent.make({ a: 1, nested: { x: 1, y: 2 } })

    const all = fluent.all()
    expect(all).toEqual({ a: 1, nested: { x: 1, y: 2 } })

    expect(fluent.all(['nested.x', 'missing'])).toEqual({ nested: { x: 1 } })
  })

  it('exposes the attributes via getAttributes() and toJSON()', () => {
    const fluent = Fluent.make({ a: 1 })

    expect(fluent.getAttributes()).toEqual({ a: 1 })
    expect(JSON.stringify(fluent)).toBe('{"a":1}')
  })

  it('coerces with the string() getter', () => {
    const fluent = Fluent.make({ name: 'Anil', age: 30, admin: true, meta: { a: 1 } })

    expect(fluent.string('name')).toBe('Anil')
    expect(fluent.string('age')).toBe('30')
    expect(fluent.string('admin')).toBe('true')
    expect(fluent.string('meta')).toBe('')
    expect(fluent.string('missing', 'n/a')).toBe('n/a')
  })

  it('coerces with the integer() getter', () => {
    const fluent = Fluent.make({ count: '42', price: 9.99, yes: true, junk: 'abc' })

    expect(fluent.integer('count')).toBe(42)
    expect(fluent.integer('price')).toBe(9)
    expect(fluent.integer('yes')).toBe(1)
    expect(fluent.integer('junk', -1)).toBe(-1)
    expect(fluent.integer('missing')).toBe(0)
  })

  it('coerces with the float() getter', () => {
    const fluent = Fluent.make({ price: '9.99', count: 3, junk: 'abc' })

    expect(fluent.float('price')).toBe(9.99)
    expect(fluent.float('count')).toBe(3)
    expect(fluent.float('junk', 1.5)).toBe(1.5)
  })

  it('coerces with the boolean() getter (filter_var semantics)', () => {
    const fluent = Fluent.make({
      a: true,
      b: 'yes',
      c: 'ON',
      d: '1',
      e: 1,
      f: 'no',
      g: '0',
      h: 0,
      i: 'maybe',
    })

    for (const key of ['a', 'b', 'c', 'd', 'e']) expect(fluent.boolean(key)).toBe(true)
    for (const key of ['f', 'g', 'h']) expect(fluent.boolean(key)).toBe(false)
    expect(fluent.boolean('i', true)).toBe(true)
    expect(fluent.boolean('missing')).toBe(false)
  })

  it('coerces with the array() getter', () => {
    const fluent = Fluent.make({ list: [1, 2], single: 'a' })

    expect(fluent.array('list')).toEqual([1, 2])
    expect(fluent.array('single')).toEqual(['a'])
    expect(fluent.array('missing')).toEqual([])
  })

  it('collect() returns the package Collection', () => {
    const fluent = Fluent.make({ list: [1, 2], name: 'Anil' })

    const list = fluent.collect('list')
    expect(list).toBeInstanceOf(Collection)
    expect(list.all()).toEqual([1, 2])

    expect(fluent.collect().all()).toEqual([
      ['list', [1, 2]],
      ['name', 'Anil'],
    ])
  })

  it('reports emptiness', () => {
    expect(new Fluent().isEmpty()).toBe(true)
    expect(new Fluent().isNotEmpty()).toBe(false)
    expect(Fluent.make({ a: 1 }).isEmpty()).toBe(false)
    expect(Fluent.make({ a: 1 }).isNotEmpty()).toBe(true)
  })

  it('iterates its [key, value] entries', () => {
    const fluent = Fluent.make({ a: 1, b: 2 })

    expect([...fluent]).toEqual([
      ['a', 1],
      ['b', 2],
    ])
  })
})
