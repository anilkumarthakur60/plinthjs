import { describe, expect, it } from 'vitest'

import { Validator } from './validator'

import type { RulesMap } from './validator'

const passes = (data: Record<string, unknown>, rules: RulesMap): Promise<boolean> =>
  Validator.make(data, rules).passes()

/** `errors().has(field)` once `v` has settled - hoisted so assertions stay one-liners. */
const hasError = async (v: Validator, field: string): Promise<boolean> => {
  const errors = await v.errors()
  return errors.has(field)
}

describe('conditional required_* rules', () => {
  it('required_if requires the field only when the other matches', async () => {
    const rules: RulesMap = { b: 'required_if:a,yes' }
    expect(await passes({ a: 'yes' }, rules)).toBe(false)
    expect(await passes({ a: 'yes', b: 'x' }, rules)).toBe(true)
    expect(await passes({ a: 'no' }, rules)).toBe(true)
  })

  it('required_unless requires the field unless the other matches', async () => {
    const rules: RulesMap = { cvv: 'required_unless:payment,cash' }
    expect(await passes({ payment: 'card' }, rules)).toBe(false)
    expect(await passes({ payment: 'cash' }, rules)).toBe(true)
    expect(await passes({ payment: 'card', cvv: '123' }, rules)).toBe(true)
  })

  it('required_with requires the field when any listed field is present', async () => {
    const rules: RulesMap = { last: 'required_with:first' }
    expect(await passes({ first: 'Ada' }, rules)).toBe(false)
    expect(await passes({}, rules)).toBe(true)
    expect(await passes({ first: 'Ada', last: 'Lovelace' }, rules)).toBe(true)
  })

  it('required_without requires the field when a listed field is absent', async () => {
    const rules: RulesMap = { phone: 'required_without:email' }
    expect(await passes({}, rules)).toBe(false)
    expect(await passes({ email: 'a@b.c' }, rules)).toBe(true)
  })

  it('required_with_all / required_without_all gate on all listed fields', async () => {
    expect(await passes({ a: 1, b: 2 }, { c: 'required_with_all:a,b' })).toBe(false)
    expect(await passes({ a: 1 }, { c: 'required_with_all:a,b' })).toBe(true)
    expect(await passes({}, { c: 'required_without_all:a,b' })).toBe(false)
    expect(await passes({ a: 1 }, { c: 'required_without_all:a,b' })).toBe(true)
  })

  it('reports a message for a failed conditional rule', async () => {
    const validator = Validator.make({ a: 'yes' }, { b: 'required_if:a,yes' })
    expect(await validator.fails()).toBe(true)
    expect(await hasError(validator, 'b')).toBe(true)
  })
})

describe('wildcard / array validation', () => {
  it('validates each element of an array', async () => {
    const validator = Validator.make(
      { items: [{ name: 'a' }, { name: '' }, { name: 'c' }] },
      { 'items.*.name': 'required|string' },
    )
    expect(await validator.fails()).toBe(true)
    expect(await hasError(validator, 'items.1.name')).toBe(true)
    expect(await hasError(validator, 'items.0.name')).toBe(false)
  })

  it('validates a flat wildcard (`tags.*`)', async () => {
    expect(await passes({ tags: ['a', 'b'] }, { 'tags.*': 'string' })).toBe(true)
    expect(await passes({ tags: ['a', 1] }, { 'tags.*': 'string' })).toBe(false)
  })

  it('returns the validated wildcard data as an array', async () => {
    const validated = await Validator.make(
      { items: [{ name: 'a' }, { name: 'b' }] },
      { 'items.*.name': 'required' },
    ).validate()
    expect(validated).toEqual({ items: [{ name: 'a' }, { name: 'b' }] })
    expect(Array.isArray((validated as { items: unknown }).items)).toBe(true)
  })

  it('passes when the wildcard collection is absent (validate existing elements only)', async () => {
    expect(await passes({}, { 'items.*.name': 'required' })).toBe(true)
  })
})

describe('messages and attribute names', () => {
  it('required_if and required_unless name the other field and values', async () => {
    const a = await Validator.make({ a: 'yes' }, { b: 'required_if:a,yes' }).errors()
    expect(a.first('b')).toBe('The b field is required when a is yes.')
    const b = await Validator.make(
      { payment: 'card' },
      { cvv: 'required_unless:payment,cash,check' },
    ).errors()
    expect(b.first('cvv')).toBe('The cvv field is required unless payment is in cash, check.')
  })

  it('attribute names apply to default and custom messages and to :other', async () => {
    const validator = Validator.make(
      { a: 'yes' },
      { b: 'required_if:a,yes', email: 'required' },
      { 'email.required': 'Give us your :attribute.' },
      { email: 'email address', a: 'plan' },
    )
    const errors = await validator.errors()
    expect(errors.first('b')).toBe('The b field is required when plan is yes.')
    expect(errors.first('email')).toBe('Give us your email address.')
    const later = Validator.make({}, { email: 'required' }).setAttributeNames({ email: 'e-mail' })
    const laterErrors = await later.errors()
    expect(laterErrors.first('email')).toBe('The e-mail field is required.')
  })

  it('the presence verifier error has no dash and keeps the hint', async () => {
    const v = Validator.make({ e: 'x' }, { e: 'unique:users,email' })
    await expect(v.passes()).rejects.toThrow(
      'A presence verifier is required to use the [unique] rule. Call setPresenceVerifier() on the validator first.',
    )
  })
})
