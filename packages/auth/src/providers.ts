/**
 * User providers — the Laravel `Illuminate\Auth\GenericUser` and array/database providers.
 * {@link GenericUser} is a record-backed {@link Authenticatable}; {@link ArrayUserProvider} resolves
 * users from an in-memory list, validating passwords through an injected {@link Hasher}. A
 * database/Eloquent provider implements the same {@link UserProvider} seam against `@mason/orm`.
 */
import type { Authenticatable, Credentials, UserProvider } from './contracts'
import type { Hasher } from '@mason/encryption'

/** A simple record-backed {@link Authenticatable}. The Laravel `GenericUser` equivalent. */
export class GenericUser implements Authenticatable {
  constructor(
    readonly attributes: Record<string, unknown>,
    private readonly identifierName = 'id',
    private readonly passwordName = 'password',
  ) {}

  getAuthIdentifier(): string | number {
    const id = this.attributes[this.identifierName]
    if (typeof id === 'number' || typeof id === 'string') return id
    return ''
  }

  getAuthIdentifierName(): string {
    return this.identifierName
  }

  getAuthPassword(): string {
    const password = this.attributes[this.passwordName]
    return typeof password === 'string' ? password : ''
  }

  /** Read an arbitrary attribute, used by providers to match credentials. */
  getAttribute(key: string): unknown {
    return this.attributes[key]
  }
}

/** An in-memory {@link UserProvider} over a fixed list of users — ideal for tests and small apps. */
export class ArrayUserProvider implements UserProvider {
  constructor(
    private readonly users: GenericUser[],
    private readonly hasher: Hasher,
  ) {}

  retrieveById(identifier: string | number): Promise<Authenticatable | null> {
    const user = this.users.find((candidate) => candidate.getAuthIdentifier() === identifier)
    return Promise.resolve(user ?? null)
  }

  retrieveByCredentials(credentials: Credentials): Promise<Authenticatable | null> {
    const keys = Object.keys(credentials).filter((key) => !key.includes('password'))
    if (keys.length === 0) return Promise.resolve(null)
    const user = this.users.find((candidate) =>
      keys.every((key) => candidate.getAttribute(key) === credentials[key]),
    )
    return Promise.resolve(user ?? null)
  }

  validateCredentials(user: Authenticatable, credentials: Credentials): Promise<boolean> {
    const password = credentials['password']
    if (typeof password !== 'string') return Promise.resolve(false)
    return Promise.resolve(this.hasher.check(password, user.getAuthPassword()))
  }
}
