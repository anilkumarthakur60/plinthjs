/** Password-reset tokens kept in a database table, so every server and worker sees them. */
import { randomBytes } from 'node:crypto'

import type { Authenticatable } from './contracts'
import type { TokenRepository } from './passwords'
import type { Hasher } from '@plinthjs/encryption'

/** The part of a database connection {@link DatabaseTokenRepository} uses. */
export interface TokenDatabase {
  select(
    sql: string,
    bindings?: readonly (string | number | null)[],
  ): Promise<Record<string, unknown>[]>
  statement(sql: string, bindings?: readonly (string | number | null)[]): Promise<unknown>
}

/** Options for {@link DatabaseTokenRepository}. */
export interface DatabaseTokenRepositoryOptions {
  /** Hasher used to store token hashes (never the plaintext). */
  hasher: Hasher
  /** Table name. Default `password_reset_tokens`. */
  table?: string
  /** Token lifetime in minutes. Default `60`. */
  expireMinutes?: number
  /** Seconds before another token may be sent to the same user. Default `60`. */
  throttleSeconds?: number
  /** Reads the email address the row is stored under. Default: the user's `email` attribute. */
  email?: (user: Authenticatable) => string
  /** Injected clock. Default `() => new Date()`. */
  now?: () => Date
}

/**
 * A {@link TokenRepository} over a table with an `email` primary key, a `token` string and a
 * `created_at` integer (seconds since 1970, so no time zone is involved). Each user has one token at
 * most: a new one replaces the last.
 */
export class DatabaseTokenRepository implements TokenRepository {
  private readonly table: string
  private readonly lifetime: number
  private readonly throttle: number
  private readonly email: (user: Authenticatable) => string
  private readonly now: () => Date

  constructor(
    private readonly database: TokenDatabase,
    private readonly options: DatabaseTokenRepositoryOptions,
  ) {
    this.table = options.table ?? 'password_reset_tokens'
    if (!/^[A-Za-z_][\w.]*$/.test(this.table)) {
      throw new Error(`Invalid password reset table name [${this.table}].`)
    }
    this.lifetime = (options.expireMinutes ?? 60) * 60
    this.throttle = options.throttleSeconds ?? 60
    this.email = options.email ?? emailOf
    this.now = options.now ?? ((): Date => new Date())
  }

  async create(user: Authenticatable): Promise<string> {
    const token = randomBytes(32).toString('hex')
    await this.delete(user)
    await this.database.statement(
      `insert into ${this.table} (email, token, created_at) values (?, ?, ?)`,
      [this.email(user), this.options.hasher.make(token), this.seconds()],
    )
    return token
  }

  async exists(user: Authenticatable, token: string): Promise<boolean> {
    const row = await this.find(user)
    return (
      row !== undefined && row.age < this.lifetime && this.options.hasher.check(token, row.token)
    )
  }

  async recentlyCreatedToken(user: Authenticatable): Promise<boolean> {
    const row = await this.find(user)
    return row !== undefined && row.age < this.throttle
  }

  async delete(user: Authenticatable): Promise<void> {
    await this.database.statement(`delete from ${this.table} where email = ?`, [this.email(user)])
  }

  async deleteExpired(): Promise<void> {
    await this.database.statement(`delete from ${this.table} where created_at <= ?`, [
      this.seconds() - this.lifetime,
    ])
  }

  private async find(user: Authenticatable): Promise<{ token: string; age: number } | undefined> {
    const [row] = await this.database.select(
      `select token, created_at from ${this.table} where email = ?`,
      [this.email(user)],
    )
    if (row === undefined) return undefined
    return { token: String(row['token']), age: this.seconds() - Number(row['created_at']) }
  }

  private seconds(): number {
    return Math.floor(this.now().getTime() / 1000)
  }
}

function emailOf(user: Authenticatable): string {
  const email = (user as { getAttribute?: (key: string) => unknown }).getAttribute?.('email')
  if (typeof email !== 'string' || email === '') {
    throw new Error('The user has no email attribute. Pass the `email` option to read it.')
  }
  return email
}
