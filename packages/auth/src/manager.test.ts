import { describe, expect, it } from 'vitest'

import { AuthManager } from './manager'

import type { Guard } from './contracts'

function fakeGuard(): Guard {
  return {
    check: () => Promise.resolve(false),
    guest: () => Promise.resolve(true),
    user: () => Promise.resolve(null),
    id: () => Promise.resolve(null),
    validate: () => Promise.resolve(false),
    setUser: () => {},
  }
}

describe('AuthManager', () => {
  it('resolves a registered guard by name and as the default', () => {
    const manager = new AuthManager('web').extend('web', fakeGuard)
    expect(manager.guard()).toBeDefined()
    expect(manager.guard('web')).toBeDefined()
  })

  it('throws for an unknown guard', () => {
    expect(() => new AuthManager().guard('nope')).toThrow(/not defined/)
  })

  it('honors a changed default guard', () => {
    const manager = new AuthManager('web').extend('api', fakeGuard).setDefaultGuard('api')
    expect(manager.getDefaultGuard()).toBe('api')
    expect(manager.guard()).toBeDefined()
  })
})
