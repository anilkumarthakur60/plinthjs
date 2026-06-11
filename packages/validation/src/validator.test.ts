import { describe, expect, it } from 'vitest'

import { ErrorBag } from './error-bag'
import { ValidationError, Validator } from './validator'

const slugRule = (value: unknown) =>
  /^[a-z-]+$/.test(String(value)) ? true : 'The slug is invalid.'

const asyncRule = async (value: unknown) => {
  await Promise.resolve()
  return value === 'ok' ? true : 'Async said no.'
}

/** `errors().first(field)` once `v` has settled — hoisted so assertions stay one-liners. */
const firstError = async (v: Validator, field: string): Promise<string> => {
  const errors = await v.errors()
  return errors.first(field)
}

/** `errors().get(field)` once `v` has settled. */
const errorList = async (v: Validator, field: string): Promise<string[]> => {
  const errors = await v.errors()
  return errors.get(field)
}

/** `errors().has(field)` once `v` has settled. */
const hasError = async (v: Validator, field: string): Promise<boolean> => {
  const errors = await v.errors()
  return errors.has(field)
}

describe('Validator — basics', () => {
  it('passes when all rules are satisfied', async () => {
    const v = Validator.make({ name: 'Ada' }, { name: 'required|string|min:3' })
    expect(await v.passes()).toBe(true)
    expect(await v.fails()).toBe(false)
    const errors = await v.errors()
    expect(errors.isEmpty()).toBe(true)
  })

  it('fails and records a message when a rule is violated', async () => {
    const v = Validator.make({ name: 'Ad' }, { name: 'required|string|min:3' })
    expect(await v.fails()).toBe(true)
    expect(await firstError(v, 'name')).toBe('The name must be at least 3.')
  })

  it('returns an ErrorBag instance from errors()', async () => {
    const v = Validator.make({ name: '' }, { name: 'required' })
    expect(await v.errors()).toBeInstanceOf(ErrorBag)
  })

  it('is idempotent — running twice does not duplicate messages', async () => {
    const v = Validator.make({ name: '' }, { name: 'required' })
    await v.passes()
    await v.passes()
    expect(await errorList(v, 'name')).toEqual(['The name field is required.'])
  })
})

describe('Validator — rule string forms', () => {
  it('accepts a pipe string', async () => {
    const v = Validator.make({ age: 5 }, { age: 'required|integer|between:1,10' })
    expect(await v.passes()).toBe(true)
  })

  it('accepts an array of bare names and param tuples', async () => {
    const v = Validator.make({ age: 5 }, { age: ['required', 'integer', ['between', 1, 10]] })
    expect(await v.passes()).toBe(true)
    const bad = Validator.make({ age: 50 }, { age: ['required', ['between', 1, 10]] })
    expect(await bad.fails()).toBe(true)
  })

  it('accepts a closure rule that returns true or a message', async () => {
    expect(await Validator.make({ slug: 'good-slug' }, { slug: [slugRule] }).passes()).toBe(true)
    const bad = Validator.make({ slug: 'Bad Slug' }, { slug: [slugRule] })
    expect(await bad.fails()).toBe(true)
    expect(await firstError(bad, 'slug')).toBe('The slug is invalid.')
  })

  it('accepts an async closure rule', async () => {
    expect(await Validator.make({ a: 'ok' }, { a: [asyncRule] }).passes()).toBe(true)
    const bad = Validator.make({ a: 'nope' }, { a: [asyncRule] })
    expect(await bad.fails()).toBe(true)
    expect(await firstError(bad, 'a')).toBe('Async said no.')
  })

  it('passes the full data to a closure rule', async () => {
    let seen: unknown
    const rule = (value: unknown, data: unknown) => {
      seen = data
      return value === (data as { expected: unknown }).expected ? true : 'mismatch'
    }
    await Validator.make({ token: 'x', expected: 'x' }, { token: [rule] }).passes()
    expect(seen).toEqual({ token: 'x', expected: 'x' })
  })

  it('throws on an unknown rule name', async () => {
    await expect(Validator.make({ a: 1 }, { a: 'bogus' }).passes()).rejects.toThrow(
      /Unknown validation rule/,
    )
  })
})

describe('Validator — nullable', () => {
  it('skips other rules when the value is null/undefined/empty', async () => {
    expect(await Validator.make({ bio: null }, { bio: 'nullable|string|min:5' }).passes()).toBe(
      true,
    )
    expect(await Validator.make({ bio: '' }, { bio: 'nullable|string|min:5' }).passes()).toBe(true)
    expect(await Validator.make({}, { bio: 'nullable|string|min:5' }).passes()).toBe(true)
  })

  it('still applies other rules when a non-empty value is present', async () => {
    const v = Validator.make({ bio: 'hi' }, { bio: 'nullable|string|min:5' })
    expect(await v.fails()).toBe(true)
    expect(await firstError(v, 'bio')).toBe('The bio must be at least 5.')
  })

  it('surfaces a present nullable field (with its null value) in validated()', async () => {
    const v = Validator.make({ bio: null }, { bio: 'nullable|string' })
    expect(await v.validated()).toEqual({ bio: null })
  })
})

describe('Validator — sometimes', () => {
  it('skips the field entirely when the key is absent', async () => {
    expect(await Validator.make({}, { nickname: 'sometimes|string|min:3' }).passes()).toBe(true)
  })

  it('validates the field when the key is present', async () => {
    const v = Validator.make({ nickname: 'ab' }, { nickname: 'sometimes|string|min:3' })
    expect(await v.fails()).toBe(true)
  })

  it('does not include an absent sometimes field in validated()', async () => {
    const v = Validator.make({ name: 'Ada' }, { name: 'required', nickname: 'sometimes|string' })
    expect(await v.validated()).toEqual({ name: 'Ada' })
  })
})

describe('Validator — optional (no required, key absent)', () => {
  it('does not fail format rules for an absent optional field', async () => {
    // Laravel only runs format rules on present values; an absent un-required field passes.
    expect(await Validator.make({}, { age: 'integer' }).passes()).toBe(true)
  })

  it('does fail when required and absent', async () => {
    const v = Validator.make({}, { age: 'required|integer' })
    expect(await v.fails()).toBe(true)
    expect(await firstError(v, 'age')).toBe('The age field is required.')
  })
})

describe('Validator — confirmed', () => {
  it('passes when <field>_confirmation matches', async () => {
    const v = Validator.make(
      { password: 'secret', password_confirmation: 'secret' },
      { password: 'required|confirmed' },
    )
    expect(await v.passes()).toBe(true)
  })

  it('fails when the confirmation differs or is missing', async () => {
    const mismatch = Validator.make(
      { password: 'secret', password_confirmation: 'nope' },
      { password: 'required|confirmed' },
    )
    expect(await mismatch.fails()).toBe(true)
    expect(await firstError(mismatch, 'password')).toBe('The password confirmation does not match.')

    const missing = Validator.make({ password: 'secret' }, { password: 'required|confirmed' })
    expect(await missing.fails()).toBe(true)
  })
})

describe('Validator — same / different', () => {
  it('same passes/fails against another field', async () => {
    expect(await Validator.make({ a: 'x', b: 'x' }, { a: 'same:b' }).passes()).toBe(true)
    const v = Validator.make({ a: 'x', b: 'y' }, { a: 'same:b' })
    expect(await v.fails()).toBe(true)
    expect(await firstError(v, 'a')).toBe('The a and b must match.')
  })

  it('different passes/fails against another field', async () => {
    expect(await Validator.make({ a: 'x', b: 'y' }, { a: 'different:b' }).passes()).toBe(true)
    expect(await Validator.make({ a: 'x', b: 'x' }, { a: 'different:b' }).fails()).toBe(true)
  })
})

describe('Validator — nested dot-path fields', () => {
  it('reads nested values via dot-notation', async () => {
    const data = { user: { profile: { age: 25 }, contact: { email: 'a@b.com' } } }
    const v = Validator.make(data, {
      'user.profile.age': 'required|integer|min:18',
      'user.contact.email': 'required|email',
    })
    expect(await v.passes()).toBe(true)
  })

  it('fails on a nested rule and keys the error by dot-path', async () => {
    const v = Validator.make({ user: { profile: { age: 10 } } }, { 'user.profile.age': 'min:18' })
    expect(await v.fails()).toBe(true)
    expect(await hasError(v, 'user.profile.age')).toBe(true)
    expect(await firstError(v, 'user.profile.age')).toBe(
      'The user.profile.age must be at least 18.',
    )
  })

  it('places nested validated values back under their dot-path', async () => {
    const v = Validator.make({ user: { name: 'Ada' } }, { 'user.name': 'required|string' })
    expect(await v.validated()).toEqual({ user: { name: 'Ada' } })
  })
})

describe('Validator — validate() / validated()', () => {
  it('returns only fields that had rules and passed', async () => {
    const v = Validator.make(
      { name: 'Ada', email: 'a@b.com', extra: 'ignored' },
      { name: 'required|string', email: 'required|email' },
    )
    expect(await v.validated()).toEqual({ name: 'Ada', email: 'a@b.com' })
  })

  it('validate() throws ValidationError carrying the bag on failure', async () => {
    const v = Validator.make({ name: '' }, { name: 'required', age: 'required|integer' })
    let caught: unknown
    try {
      await v.validate()
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ValidationError)
    const err = caught as ValidationError
    expect(err.errors['name']).toEqual(['The name field is required.'])
    // An empty value satisfies only the implicit `required` check; `integer` is skipped, so the
    // bag carries just the one message per field (matching Laravel's isValidatable behaviour).
    expect(err.errors['age']).toEqual(['The age field is required.'])
    expect(err.message).toBe('The given data was invalid.')
    expect(err).toBeInstanceOf(Error)
  })

  it('validated() is an alias of validate()', async () => {
    const v = Validator.make({ name: 'Ada' }, { name: 'required' })
    expect(await v.validated()).toEqual(await v.validate())
  })
})

describe('Validator — custom messages', () => {
  it('honours a field.rule specific override', async () => {
    const v = Validator.make(
      { name: '' },
      { name: 'required' },
      { 'name.required': 'Please tell us your name.' },
    )
    expect(await firstError(v, 'name')).toBe('Please tell us your name.')
  })

  it('honours a bare rule override across fields', async () => {
    const v = Validator.make(
      { a: '', b: '' },
      { a: 'required', b: 'required' },
      { required: 'This one is mandatory.' },
    )
    expect(await firstError(v, 'a')).toBe('This one is mandatory.')
    expect(await firstError(v, 'b')).toBe('This one is mandatory.')
  })

  it('prefers field.rule over the bare rule override', async () => {
    const v = Validator.make(
      { a: '' },
      { a: 'required' },
      { required: 'generic', 'a.required': 'specific' },
    )
    expect(await firstError(v, 'a')).toBe('specific')
  })

  it('interpolates placeholders inside custom messages', async () => {
    const v = Validator.make(
      { pin: '1' },
      { pin: 'min:4' },
      { 'pin.min': 'The :attribute needs :min digits.' },
    )
    expect(await firstError(v, 'pin')).toBe('The pin needs 4 digits.')
  })
})

describe('Validator — multiple failures per field', () => {
  it('records every failing rule for a field, in order', async () => {
    const v = Validator.make({ value: 'x' }, { value: 'integer|min:5' })
    expect(await v.fails()).toBe(true)
    expect(await errorList(v, 'value')).toEqual([
      'The value must be an integer.',
      'The value must be at least 5.',
    ])
  })

  it('does not surface a failed field, and validate() throws when any field fails', async () => {
    const v = Validator.make({ name: 'Ada', age: 'x' }, { name: 'required', age: 'integer' })
    // `age` failed `integer`, so the validator fails overall and validate()/validated() throw.
    expect(await v.fails()).toBe(true)
    expect(await hasError(v, 'age')).toBe(true)
    await expect(v.validated()).rejects.toThrow(ValidationError)
  })
})

describe('Validator — combined real-world example', () => {
  it('validates a registration payload end to end', async () => {
    const v = Validator.make(
      {
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        website: 'https://ada.dev',
        password: 'sup3rsecret',
        password_confirmation: 'sup3rsecret',
        role: 'admin',
        profile: { age: 36 },
        tags: ['math', 'cs'],
      },
      {
        name: 'required|string|min:3|max:255',
        email: 'required|email',
        website: 'nullable|url',
        password: 'required|confirmed|min:8',
        role: 'required|in:admin,user',
        'profile.age': 'sometimes|integer|between:18,120',
        tags: 'array|min:1',
      },
    )
    expect(await v.passes()).toBe(true)
    const clean = await v.validated()
    expect(clean['email']).toBe('ada@example.com')
    expect((clean['profile'] as { age: number }).age).toBe(36)
  })

  it('collects every error in a failing payload', async () => {
    const v = Validator.make(
      { name: 'A', email: 'nope', role: 'guest' },
      {
        name: 'required|string|min:3',
        email: 'required|email',
        role: 'required|in:admin,user',
      },
    )
    expect(await v.fails()).toBe(true)
    const errors = await v.errors()
    const all = errors.all()
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; Object.keys() already returns a fresh array
    expect(Object.keys(all).sort()).toEqual(['email', 'name', 'role'])
  })
})
