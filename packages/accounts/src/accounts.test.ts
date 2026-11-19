import { ArrayTokenRepository, PasswordBroker } from '@plinthjs/auth'
import { describe, expect, it } from 'vitest'

import { Accounts } from './accounts'
import {
  AttemptToAuthenticate,
  ConfirmPassword,
  CreateNewUser,
  LogoutUser,
  ResetUserPassword,
  UpdateUserPassword,
  UpdateUserProfileInformation,
  ValidationError,
} from './actions'
import { ArrayUserRepository, AccountUser } from './repository'

import type { Hasher } from './repository'
import type {
  ArrayTokenRepositoryOptions,
  Authenticatable,
  Credentials,
  StatefulGuard,
  UserProvider,
} from '@plinthjs/auth'

// Reversible stand-in hasher: deterministic, and a stored value is distinguishable from plaintext.
const hasher: Hasher = {
  make: (value) => `hashed:${value}`,
  check: (value, hashed) => hashed === `hashed:${value}`,
}

const seedUser = async (
  repo: ArrayUserRepository,
  email: string,
  password: string,
): Promise<AccountUser> => repo.create({ name: 'Ada', email, password: hasher.make(password) })

describe('CreateNewUser', () => {
  it('creates a user with a hashed (not plaintext) password', async () => {
    const repo = new ArrayUserRepository()
    const user = await new CreateNewUser(repo, hasher).handle({
      name: 'Ada',
      email: 'ada@example.com',
      password: 'secret',
    })
    expect(user.getAttribute('email')).toBe('ada@example.com')
    expect(user.getAuthPassword()).toBe('hashed:secret')
    expect(user.getAuthPassword()).not.toBe('secret')
  })

  it('throws ValidationError when required fields are missing', async () => {
    const repo = new ArrayUserRepository()
    const action = new CreateNewUser(repo, hasher)
    await expect(action.handle({ email: 'ada@example.com', password: 'secret' })).rejects.toThrow(
      ValidationError,
    )
    await expect(action.handle({})).rejects.toMatchObject({
      errors: { name: expect.any(Array), email: expect.any(Array), password: expect.any(Array) },
    })
  })
})

describe('AttemptToAuthenticate', () => {
  it('returns the user for correct credentials', async () => {
    const repo = new ArrayUserRepository()
    await seedUser(repo, 'ada@example.com', 'secret')
    const user = await new AttemptToAuthenticate(repo, hasher).handle({
      email: 'ada@example.com',
      password: 'secret',
    })
    expect(user).not.toBeNull()
    expect(user!.getAttribute('email')).toBe('ada@example.com')
  })

  it('returns null for a wrong password or unknown email', async () => {
    const repo = new ArrayUserRepository()
    await seedUser(repo, 'ada@example.com', 'secret')
    const action = new AttemptToAuthenticate(repo, hasher)
    expect(await action.handle({ email: 'ada@example.com', password: 'wrong' })).toBeNull()
    expect(await action.handle({ email: 'nobody@example.com', password: 'secret' })).toBeNull()
  })
})

describe('LogoutUser', () => {
  it('calls logout on the guard', async () => {
    let loggedOut = false
    const guard = { logout: () => (loggedOut = true) } as unknown as StatefulGuard
    await new LogoutUser().handle(guard)
    expect(loggedOut).toBe(true)
    // Idempotent - a second call still delegates.
    await new LogoutUser().handle(guard)
    expect(loggedOut).toBe(true)
  })
})

describe('UpdateUserPassword', () => {
  it('updates the password after verifying the current one', async () => {
    const repo = new ArrayUserRepository()
    const user = await seedUser(repo, 'ada@example.com', 'old-pass')
    const updated = await new UpdateUserPassword(repo, hasher).handle(user, {
      current_password: 'old-pass',
      password: 'new-pass',
    })
    expect(updated.getAuthPassword()).toBe('hashed:new-pass')
    expect(hasher.check('new-pass', updated.getAuthPassword())).toBe(true)
  })

  it('throws when the current password is wrong', async () => {
    const repo = new ArrayUserRepository()
    const user = await seedUser(repo, 'ada@example.com', 'old-pass')
    await expect(
      new UpdateUserPassword(repo, hasher).handle(user, {
        current_password: 'WRONG',
        password: 'new-pass',
      }),
    ).rejects.toThrow(ValidationError)
    // Password left unchanged.
    expect(user.getAuthPassword()).toBe('hashed:old-pass')
  })
})

describe('UpdateUserProfileInformation', () => {
  it('merges the supplied attributes onto the user', async () => {
    const repo = new ArrayUserRepository()
    const user = await seedUser(repo, 'ada@example.com', 'secret')
    const updated = await new UpdateUserProfileInformation(repo).handle(user, {
      name: 'Ada Lovelace',
      email: 'ada.new@example.com',
    })
    expect(updated.getAttribute('name')).toBe('Ada Lovelace')
    expect(updated.getAttribute('email')).toBe('ada.new@example.com')
  })

  it('throws when name or email is missing', async () => {
    const repo = new ArrayUserRepository()
    const user = await seedUser(repo, 'ada@example.com', 'secret')
    await expect(
      new UpdateUserProfileInformation(repo).handle(user, { name: 'Ada' }),
    ).rejects.toThrow(ValidationError)
  })
})

describe('ConfirmPassword', () => {
  it('returns true for the right password and false for the wrong one', () => {
    const user = new AccountUser({
      id: 1,
      email: 'ada@example.com',
      password: hasher.make('secret'),
    })
    const action = new ConfirmPassword(hasher)
    expect(action.handle(user, { password: 'secret' })).toBe(true)
    expect(action.handle(user, { password: 'nope' })).toBe(false)
  })

  it('throws when no password is supplied', () => {
    const user = new AccountUser({ id: 1, password: hasher.make('secret') })
    expect(() => new ConfirmPassword(hasher).handle(user, {})).toThrow(ValidationError)
  })
})

// A UserProvider over the ArrayUserRepository, so the auth PasswordBroker resolves AccountUsers.
class RepoUserProvider implements UserProvider {
  constructor(private readonly repo: ArrayUserRepository) {}
  async retrieveById(id: string | number): Promise<Authenticatable | null> {
    return this.repo.findById(id)
  }
  async retrieveByToken(): Promise<Authenticatable | null> {
    return null
  }
  async updateRememberToken(): Promise<void> {
    /* unused by the reset flow */
  }
  async retrieveByCredentials(credentials: Credentials): Promise<Authenticatable | null> {
    const email = credentials['email']
    return typeof email === 'string' ? this.repo.findByEmail(email) : null
  }
  async validateCredentials(user: Authenticatable, credentials: Credentials): Promise<boolean> {
    const password = credentials['password']
    return typeof password === 'string' && hasher.check(password, user.getAuthPassword())
  }
}

const buildBroker = (repo: ArrayUserRepository): PasswordBroker => {
  // The token repository only ever calls make()/check(); our minimal seam satisfies that at runtime,
  // so cast it to auth's full (encryption) Hasher type, which carries extra methods we don't need.
  const brokerHasher = hasher as ArrayTokenRepositoryOptions['hasher']
  const tokens = new ArrayTokenRepository({
    hasher: brokerHasher,
    now: () => new Date('2026-06-08T00:00:00Z'),
  })
  return new PasswordBroker(new RepoUserProvider(repo), tokens)
}

describe('ResetUserPassword', () => {
  it('resets the password via the broker and persists the new hash', async () => {
    const repo = new ArrayUserRepository()
    const user = await seedUser(repo, 'ada@example.com', 'old-pass')
    const broker = buildBroker(repo)

    let token = ''
    await broker.sendResetLink({ email: 'ada@example.com' }, (_u, issued) => {
      token = issued
    })

    const status = await new ResetUserPassword(broker, repo, hasher).handle({
      email: 'ada@example.com',
      token,
      password: 'brand-new',
    })
    expect(status).toBe('passwords.reset')
    expect(user.getAuthPassword()).toBe('hashed:brand-new')
  })

  it('returns an invalid-token status for a bad token', async () => {
    const repo = new ArrayUserRepository()
    await seedUser(repo, 'ada@example.com', 'old-pass')
    const broker = buildBroker(repo)
    const status = await new ResetUserPassword(broker, repo, hasher).handle({
      email: 'ada@example.com',
      token: 'not-a-real-token',
      password: 'brand-new',
    })
    expect(status).toBe('passwords.token')
  })
})

describe('Accounts registry', () => {
  it('resolves working actions wired to the shared repository and hasher', async () => {
    const repo = new ArrayUserRepository()
    const accounts = new Accounts({ repository: repo, hasher })

    const created = await accounts.createNewUser().handle({
      name: 'Ada',
      email: 'ada@example.com',
      password: 'secret',
    })
    expect(created.getAuthPassword()).toBe('hashed:secret')

    const authed = await accounts.attemptToAuthenticate().handle({
      email: 'ada@example.com',
      password: 'secret',
    })
    expect(authed?.getAuthIdentifier()).toBe(created.getAuthIdentifier())
  })

  it('exposes a two-factor manager and a fresh action per call', () => {
    const accounts = new Accounts({ repository: new ArrayUserRepository(), hasher })
    expect(accounts.twoFactor()).toBe(accounts.twoFactor())
    expect(accounts.createNewUser()).not.toBe(accounts.createNewUser())
  })

  it('throws when resetUserPassword is used without a broker', () => {
    const accounts = new Accounts({ repository: new ArrayUserRepository(), hasher })
    expect(() => accounts.resetUserPassword()).toThrow(/passwordBroker/)
  })

  it('wires resetUserPassword end-to-end when a broker is supplied', async () => {
    const repo = new ArrayUserRepository()
    const user = await seedUser(repo, 'ada@example.com', 'old-pass')
    // One shared broker instance: the registry resolves the action against it, and we use the same
    // instance to mint the token, so the token repository state lines up.
    const broker = buildBroker(repo)
    const accounts = new Accounts({ repository: repo, hasher, passwordBroker: broker })

    let token = ''
    await broker.sendResetLink({ email: 'ada@example.com' }, (_u, issued) => {
      token = issued
    })

    const status = await accounts.resetUserPassword().handle({
      email: 'ada@example.com',
      token,
      password: 'brand-new',
    })
    expect(status).toBe('passwords.reset')
    expect(user.getAuthPassword()).toBe('hashed:brand-new')
  })
})
