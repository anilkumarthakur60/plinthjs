import { Request } from '@plinthjs/http'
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
  it('validates and returns only the validated subset', async () => {
    const data = await new StorePostRequest(
      jsonRequest({ title: 'Hello', body: 'World', extra: 'x' }),
    ).validate()
    expect(data).toEqual({ title: 'Hello', body: 'World' })
  })

  it('throws ValidationError on failure', async () => {
    await expect(new StorePostRequest(jsonRequest({ title: 'no' })).validate()).rejects.toThrow(
      ValidationError,
    )
  })

  it('exposes the error bag without throwing', async () => {
    const errors = await new StorePostRequest(jsonRequest({ title: 'no' })).errors()
    expect(errors.has('title')).toBe(true)
    expect(errors.has('body')).toBe(true)
  })

  it('passes() reflects validity', async () => {
    expect(await new StorePostRequest(jsonRequest({ title: 'Hello', body: 'x' })).passes()).toBe(
      true,
    )
    expect(await new StorePostRequest(jsonRequest({ title: 'no' })).passes()).toBe(false)
  })

  it('safe() wraps the validated data in a ValidatedInput', async () => {
    const safe = await new StorePostRequest(jsonRequest({ title: 'Hello', body: 'World' })).safe()
    expect(safe.only('title')).toEqual({ title: 'Hello' })
    expect(safe.except('title')).toEqual({ body: 'World' })
  })

  it('throws AuthorizationError when authorize() is false', async () => {
    await expect(new GuardedRequest(jsonRequest({})).validate()).rejects.toThrow(AuthorizationError)
  })

  it('checks authorize() before validating', async () => {
    // GuardedRequest has no rules (would pass), but authorize blocks first.
    expect(await new GuardedRequest(jsonRequest({})).passes()).toBe(false)
  })

  it('the static validate() factory builds, authorizes, and validates', async () => {
    const data = await StorePostRequest.validate(jsonRequest({ title: 'Hello', body: 'World' }))
    expect(data).toEqual({ title: 'Hello', body: 'World' })
  })

  it('prepareForValidation normalizes input before rules run', async () => {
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
    const data = await new TrimRequest(jsonRequest({ title: '  Hi there  ' })).validate()
    expect(data['title']).toBe('Hi there')
  })

  it('reads merged input via input()/all()', () => {
    const form = new StorePostRequest(jsonRequest({ title: 'Hello' }))
    expect(form.input('title')).toBe('Hello')
    expect(form.all()).toEqual({ title: 'Hello' })
  })
})
