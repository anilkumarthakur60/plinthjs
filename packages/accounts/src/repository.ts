/**
 * The persistence seams the Accounts actions operate over - the Accounts "you bring your own
 * user model" boundary. {@link UserRepository} is the four-method storage seam every action talks to
 * ({@link UserRepository.findByEmail | findByEmail}, {@link UserRepository.findById | findById},
 * {@link UserRepository.create | create}, {@link UserRepository.update | update}); {@link Hasher} is
 * the password-hashing seam (structurally the `@plinthjs/encryption` `Hasher`, kept local so this
 * package stays dependency-free). {@link AccountUser} is the record-backed user the in-memory
 * {@link ArrayUserRepository} returns - it implements the `@plinthjs/auth` `Authenticatable` contract so
 * the same users flow straight into auth's guards and {@link PasswordBroker} without adaptation.
 */
import type { Authenticatable } from '@plinthjs/auth'

/**
 * Password hashing seam - the subset of the `@plinthjs/encryption` `Hasher` the actions need. Declared
 * locally (not imported) so `@plinthjs/accounts` adds no dependency on `@plinthjs/encryption`; the real
 * `Hasher` satisfies this shape, and tests can inject a trivial reversible stand-in.
 */
export interface Hasher {
  /** Hash a plaintext password, returning a self-describing hash string. */
  make(value: string): string
  /** Verify a plaintext password against a hash in constant time. */
  check(value: string, hashed: string): boolean
}

/** A user's stored attributes - an open record, since the app owns the real schema. */
export type UserAttributes = Record<string, unknown>

/** Two-factor state persisted alongside a user once they begin enrolling. */
export interface TwoFactorState {
  /** The shared TOTP secret (base32), or `null` if 2FA was never enabled. */
  secret: string | null
  /** Hashed, single-use recovery codes, or `null` until 2FA is confirmed. */
  recoveryCodes: string[] | null
  /** When the user confirmed a valid code (epoch ms), or `null` while pending/disabled. */
  confirmedAt: number | null
}

/**
 * A record-backed user returned by {@link ArrayUserRepository}. Implements the `@plinthjs/auth`
 * `Authenticatable` contract so it can be handed to auth's guards / {@link PasswordBroker} directly.
 */
export class AccountUser implements Authenticatable {
  /** Two-factor enrollment state; absent until {@link TwoFactorManager.enable} runs. */
  twoFactor: TwoFactorState | undefined

  constructor(
    /** The mutable attribute bag (id, name, email, password, …). */
    readonly attributes: UserAttributes,
    private readonly identifierName = 'id',
    private readonly passwordName = 'password',
  ) {}

  getAuthIdentifier(): string | number {
    const id = this.attributes[this.identifierName]
    return typeof id === 'number' || typeof id === 'string' ? id : ''
  }

  getAuthIdentifierName(): string {
    return this.identifierName
  }

  getAuthPassword(): string {
    const password = this.attributes[this.passwordName]
    return typeof password === 'string' ? password : ''
  }

  /** Read an arbitrary attribute (used by auth's credential matching). */
  getAttribute(key: string): unknown {
    return this.attributes[key]
  }
}

/**
 * The storage seam every Accounts action reads and writes through - the Accounts user
 * repository boundary. Implementations may be backed by an ORM, an external service, or memory.
 */
export interface UserRepository {
  /** Find a user by email, or `null`. */
  findByEmail(email: string): Promise<AccountUser | null>
  /** Find a user by primary key, or `null`. */
  findById(id: string | number): Promise<AccountUser | null>
  /** Persist a new user from `attributes`, returning the created record. */
  create(attributes: UserAttributes): Promise<AccountUser>
  /** Merge `attributes` into the user with `id`, returning the updated record (or `null` if absent). */
  update(id: string | number, attributes: UserAttributes): Promise<AccountUser | null>
}

/** Options for {@link ArrayUserRepository}. */
export interface ArrayUserRepositoryOptions {
  /** Seed users to start with. Default none. */
  users?: AccountUser[]
  /** Generator for a new user's id when `create` is called without one. Default an incrementing int. */
  nextId?: () => string | number
  /** Attribute name holding the email used by {@link ArrayUserRepository.findByEmail}. Default `email`. */
  emailField?: string
}

/**
 * In-memory {@link UserRepository} keyed by auth identifier - the testing/small-app implementation.
 * Lookups are case-insensitive on email, matching the usual database collation.
 */
export class ArrayUserRepository implements UserRepository {
  private readonly store = new Map<string | number, AccountUser>()
  private readonly emailField: string
  private readonly makeId: () => string | number
  private sequence = 0

  constructor(options?: ArrayUserRepositoryOptions) {
    this.emailField = options?.emailField ?? 'email'
    this.makeId = options?.nextId ?? ((): number => (this.sequence += 1))
    for (const user of options?.users ?? []) {
      this.store.set(user.getAuthIdentifier(), user)
    }
  }

  findByEmail(email: string): Promise<AccountUser | null> {
    const wanted = email.toLowerCase()
    for (const user of this.store.values()) {
      const value = user.getAttribute(this.emailField)
      if (typeof value === 'string' && value.toLowerCase() === wanted) return Promise.resolve(user)
    }
    return Promise.resolve(null)
  }

  findById(id: string | number): Promise<AccountUser | null> {
    return Promise.resolve(this.store.get(id) ?? null)
  }

  create(attributes: UserAttributes): Promise<AccountUser> {
    const attrs: UserAttributes = { ...attributes }
    if (attrs['id'] === undefined) attrs['id'] = this.makeId()
    const user = new AccountUser(attrs)
    this.store.set(user.getAuthIdentifier(), user)
    return Promise.resolve(user)
  }

  update(id: string | number, attributes: UserAttributes): Promise<AccountUser | null> {
    const user = this.store.get(id)
    if (user === undefined) return Promise.resolve(null)
    Object.assign(user.attributes, attributes)
    return Promise.resolve(user)
  }

  /** Every stored user, in insertion order - convenience for assertions and seeding. */
  all(): AccountUser[] {
    return [...this.store.values()]
  }
}
