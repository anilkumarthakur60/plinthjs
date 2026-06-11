import { describe, expect, it } from 'vitest'

import { MessageBag } from './message-bag'
import { ViewErrorBag } from './view-error-bag'

describe('ViewErrorBag', () => {
  it('returns an empty bag (never undefined) for absent names', () => {
    const errors = new ViewErrorBag()

    const bag = errors.getBag('login')
    expect(bag).toBeInstanceOf(MessageBag)
    expect(bag.isEmpty()).toBe(true)
    expect(errors.hasBag('login')).toBe(false)
  })

  it('stores and retrieves named bags', () => {
    const errors = new ViewErrorBag()
    const login = new MessageBag({ email: 'Invalid.' })

    expect(errors.put('login', login)).toBe(errors)
    expect(errors.hasBag('login')).toBe(true)
    expect(errors.hasBag()).toBe(false)
    expect(errors.getBag('login')).toBe(login)
    expect(errors.getBags()).toEqual({ login })
  })

  it('proxies count() and any() to the default bag', () => {
    const errors = new ViewErrorBag()
    expect(errors.count()).toBe(0)
    expect(errors.any()).toBe(false)

    errors.put('default', new MessageBag({ name: ['One.', 'Two.'] }))
    expect(errors.count()).toBe(2)
    expect(errors.any()).toBe(true)
    expect(errors.hasBag()).toBe(true)
  })

  it('proxies first(), has() and all() to the default bag', () => {
    const errors = new ViewErrorBag()
    errors.put('default', new MessageBag({ email: 'Email is invalid.' }))
    errors.put('login', new MessageBag({ password: 'Wrong password.' }))

    expect(errors.first('email')).toBe('Email is invalid.')
    expect(errors.first()).toBe('Email is invalid.')
    expect(errors.has('email')).toBe(true)
    expect(errors.has('password')).toBe(false)
    expect(errors.all()).toEqual(['Email is invalid.'])
    expect(errors.getBag('login').first('password')).toBe('Wrong password.')
  })
})
