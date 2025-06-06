import { describe, expect, it } from 'vitest'
import { blank, dataGet, dataSet, filled, isPlainObject, tap, value, whenBlank } from './helpers'

describe('helpers', () => {
  describe('value', () => {
    it('returns plain values as-is', () => {
      expect(value(42)).toBe(42)
    })
    it('invokes thunks with args', () => {
      expect(value((a: number, b: number) => a + b, 2, 3)).toBe(5)
    })
  })

  describe('tap', () => {
    it('returns the subject after the side effect', () => {
      const seen: number[] = []
      expect(tap(10, (n) => seen.push(n))).toBe(10)
      expect(seen).toEqual([10])
    })
  })

  describe('blank / filled', () => {
    it.each([
      null,
      undefined,
      '',
      '   ',
      [],
      {},
      new Map(),
      new Set(),
    ])('treats %j as blank', (v) => {
      expect(blank(v)).toBe(true)
      expect(filled(v)).toBe(false)
    })
    it.each([0, false, 'a', [1], { a: 1 }])('treats %j as filled', (v) => {
      expect(filled(v)).toBe(true)
    })
  })

  describe('whenBlank', () => {
    it('falls back only when blank', () => {
      expect(whenBlank('', () => 'default')).toBe('default')
      expect(whenBlank('x', () => 'default')).toBe('x')
    })
  })

  describe('isPlainObject', () => {
    it('distinguishes plain objects from arrays and instances', () => {
      expect(isPlainObject({})).toBe(true)
      expect(isPlainObject(Object.create(null))).toBe(true)
      expect(isPlainObject([])).toBe(false)
      expect(isPlainObject(new Map())).toBe(false)
      expect(isPlainObject(null)).toBe(false)
    })
  })

  describe('dataGet', () => {
    const data = { user: { name: 'Ada', roles: [{ id: 1 }, { id: 2 }] } }
    it('reads nested dot-paths', () => {
      expect(dataGet(data, 'user.name')).toBe('Ada')
      expect(dataGet(data, 'user.roles.0.id')).toBe(1)
    })
    it('returns the default for missing paths', () => {
      expect(dataGet(data, 'user.email', 'none')).toBe('none')
      expect(dataGet(data, 'user.email', () => 'lazy')).toBe('lazy')
    })
    it('fans out over wildcards', () => {
      expect(dataGet(data, 'user.roles.*.id')).toEqual([1, 2])
    })
  })

  describe('dataSet', () => {
    it('creates intermediate objects', () => {
      const out = dataSet({}, 'a.b.c', 1)
      expect(out).toEqual({ a: { b: { c: 1 } } })
    })
    it('respects overwrite=false', () => {
      const out = dataSet({ a: { b: 1 } }, 'a.b', 2, false)
      expect(dataGet(out, 'a.b')).toBe(1)
    })
  })
})
