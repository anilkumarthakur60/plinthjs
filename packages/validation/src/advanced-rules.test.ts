import { describe, expect, it } from 'vitest'

import { Validator } from './validator'

import type { RulesMap } from './validator'

const passes = (data: Record<string, unknown>, rules: RulesMap): boolean =>
  Validator.make(data, rules).passes()

describe('conditional required_* rules', () => {
  it('required_if requires the field only when the other matches', () => {
    const rules: RulesMap = { b: 'required_if:a,yes' }
    expect(passes({ a: 'yes' }, rules)).toBe(false)
    expect(passes({ a: 'yes', b: 'x' }, rules)).toBe(true)
    expect(passes({ a: 'no' }, rules)).toBe(true)
  })

  it('required_unless requires the field unless the other matches', () => {
    const rules: RulesMap = { cvv: 'required_unless:payment,cash' }
    expect(passes({ payment: 'card' }, rules)).toBe(false)
    expect(passes({ payment: 'cash' }, rules)).toBe(true)
    expect(passes({ payment: 'card', cvv: '123' }, rules)).toBe(true)
  })

  it('required_with requires the field when any listed field is present', () => {
    const rules: RulesMap = { last: 'required_with:first' }
    expect(passes({ first: 'Ada' }, rules)).toBe(false)
    expect(passes({}, rules)).toBe(true)
    expect(passes({ first: 'Ada', last: 'Lovelace' }, rules)).toBe(true)
  })

  it('required_without requires the field when a listed field is absent', () => {
    const rules: RulesMap = { phone: 'required_without:email' }
    expect(passes({}, rules)).toBe(false)
    expect(passes({ email: 'a@b.c' }, rules)).toBe(true)
  })

  it('required_with_all / required_without_all gate on all listed fields', () => {
    expect(passes({ a: 1, b: 2 }, { c: 'required_with_all:a,b' })).toBe(false)
    expect(passes({ a: 1 }, { c: 'required_with_all:a,b' })).toBe(true)
    expect(passes({}, { c: 'required_without_all:a,b' })).toBe(false)
    expect(passes({ a: 1 }, { c: 'required_without_all:a,b' })).toBe(true)
  })

  it('reports a message for a failed conditional rule', () => {
    const validator = Validator.make({ a: 'yes' }, { b: 'required_if:a,yes' })
    expect(validator.fails()).toBe(true)
    expect(validator.errors().has('b')).toBe(true)
  })
})

describe('wildcard / array validation', () => {
  it('validates each element of an array', () => {
    const validator = Validator.make(
      { items: [{ name: 'a' }, { name: '' }, { name: 'c' }] },
      { 'items.*.name': 'required|string' },
    )
    expect(validator.fails()).toBe(true)
    expect(validator.errors().has('items.1.name')).toBe(true)
    expect(validator.errors().has('items.0.name')).toBe(false)
  })

  it('validates a flat wildcard (`tags.*`)', () => {
    expect(passes({ tags: ['a', 'b'] }, { 'tags.*': 'string' })).toBe(true)
    expect(passes({ tags: ['a', 1] }, { 'tags.*': 'string' })).toBe(false)
  })

  it('returns the validated wildcard data as an array', () => {
    const validated = Validator.make(
      { items: [{ name: 'a' }, { name: 'b' }] },
      { 'items.*.name': 'required' },
    ).validate()
    expect(validated).toEqual({ items: [{ name: 'a' }, { name: 'b' }] })
    expect(Array.isArray((validated as { items: unknown }).items)).toBe(true)
  })

  it('passes when the wildcard collection is absent (validate existing elements only)', () => {
    expect(passes({}, { 'items.*.name': 'required' })).toBe(true)
  })
})
