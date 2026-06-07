import { Request } from '@mason/http'
import { describe, expect, it } from 'vitest'

import { AuthorizationError, FormRequest } from './form-request'
import { ValidationError } from './validator'

import type { RulesMap } from './validator'

const jsonRequest = (body: Record<string, unknown>): Request =>
  new Request({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

class StorePostRequest extends FormRequest {
  rules(): RulesMap {
    return { title: 'required|string|min:3', body: 'required' }
  }
}

class GuardedRequest extends FormRequest {
  override authorize(): boolean {
    return false
  }
  rules(): RulesMap {
    return {}
  }
}

describe('FormRequest', () => {
  it('validates and returns only the validated subset', () => {
    const data = new StorePostRequest(
      jsonRequest({ title: 'Hello', body: 'World', extra: 'x' }),
    ).validate()
    expect(data).toEqual({ title: 'Hello', body: 'World' })
  })

  it('throws ValidationError on failure', () => {
    expect(() => new StorePostRequest(jsonRequest({ title: 'no' })).validate()).toThrow(
      ValidationError,
    )
  })

  it('exposes the error bag without throwing', () => {
    const errors = new StorePostRequest(jsonRequest({ title: 'no' })).errors()
    expect(errors.has('title')).toBe(true)
    expect(errors.has('body')).toBe(true)
  })

  it('passes() reflects validity', () => {
    expect(new StorePostRequest(jsonRequest({ title: 'Hello', body: 'x' })).passes()).toBe(true)
    expect(new StorePostRequest(jsonRequest({ title: 'no' })).passes()).toBe(false)
  })

  it('throws AuthorizationError when authorize() is false', () => {
    expect(() => new GuardedRequest(jsonRequest({})).validate()).toThrow(AuthorizationError)
  })

  it('checks authorize() before validating', () => {
    // GuardedRequest has no rules (would pass), but authorize blocks first.
    expect(new GuardedRequest(jsonRequest({})).passes()).toBe(false)
  })

  it('the static validate() factory builds, authorizes, and validates', () => {
    const data = StorePostRequest.validate(jsonRequest({ title: 'Hello', body: 'World' }))
    expect(data).toEqual({ title: 'Hello', body: 'World' })
  })

  it('prepareForValidation normalizes input before rules run', () => {
    class TrimRequest extends FormRequest {
      protected override prepareForValidation(
        data: Record<string, unknown>,
      ): Record<string, unknown> {
        const title = data['title']
        return { ...data, title: typeof title === 'string' ? title.trim() : title }
      }
      rules(): RulesMap {
        return { title: 'required|min:3' }
      }
    }
    const data = new TrimRequest(jsonRequest({ title: '  Hi there  ' })).validate()
    expect(data['title']).toBe('Hi there')
  })

  it('reads merged input via input()/all()', () => {
    const form = new StorePostRequest(jsonRequest({ title: 'Hello' }))
    expect(form.input('title')).toBe('Hello')
    expect(form.all()).toEqual({ title: 'Hello' })
  })
})
