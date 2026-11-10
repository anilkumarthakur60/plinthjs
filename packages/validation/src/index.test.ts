import { describe, expect, it } from 'vitest'

import * as api from '.'

describe('@plinthjs/validation barrel', () => {
  it('exposes a version', () => {
    expect(api.VERSION).toBe('0.1.0')
  })

  it('re-exports the public surface', () => {
    expect(typeof api.Validator.make).toBe('function')
    expect(typeof api.ValidationError).toBe('function')
    expect(typeof api.ErrorBag).toBe('function')
    expect(typeof api.ruleExists).toBe('function')
    expect(typeof api.rules).toBe('object')
    expect(typeof api.formatMessage).toBe('function')
    expect(typeof api.sizeOf).toBe('function')
    expect(typeof api.isEmpty).toBe('function')
    expect(typeof api.defaultMessages).toBe('object')
  })

  it('re-exports the fluent builders and seam types', () => {
    expect(typeof api.Rule.in).toBe('function')
    expect(typeof api.Rule.unique).toBe('function')
    expect(typeof api.Password.min).toBe('function')
    expect(typeof api.ValidatedInput).toBe('function')
    expect(typeof api.parseDate).toBe('function')
    expect(typeof api.detectImageType).toBe('function')
    expect(typeof api.expandWildcards).toBe('function')
  })

  it('end-to-end smoke test through the barrel', async () => {
    const v = api.Validator.make({ name: 'Ada' }, { name: 'required|string|min:2' })
    expect(await v.passes()).toBe(true)
  })
})
