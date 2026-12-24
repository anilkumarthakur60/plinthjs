/** Password-reset tokens kept in a database table, so every server and worker sees them. */
import { createHash, randomBytes } from 'node:crypto'

import type { Authenticatable } from './contracts'
import type { TokenRepository } from './passwords'

/** The part of a database connection {@link DatabaseTokenRepository} uses. */
export interface TokenDatabase {
  select(
    sql: string,
    bindings?: readonly (string | number | null)[],
  ): Promise<Record<string, unknown>[]>
  /** Run a write. `changes` is the number of rows it affected. */
  statement(
    sql: string,
    bindings?: readonly (string | number | null)[],
  ): Promise<{ changes: number | bigint }>
}

/** Options for {@link DatabaseTokenRepository}. */
export interface DatabaseTokenRepositoryOptions {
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
 * most: a new one replaces the last. Only a SHA-256 digest of the token is stored, which is enough
 * for a value this long and random.
 */
export class DatabaseTokenRepository implements TokenRepository {
  private readonly table: string
  private readonly lifetime: number
  private readonly throttle: number
  private readonly email: (user: Authenticatable) => string
  private readonly now: () => Date

  constructor(
    private readonly database: TokenDatabase,
    options: DatabaseTokenRepositoryOptions = {},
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
      [this.email(user), digest(token), this.seconds()],
    )
    return token
  }

  async exists(user: Authenticatable, token: string): Promise<boolean> {
    const row = await this.find(user)
    return row !== undefined && row.age < this.lifetime && row.token === digest(token)
  }

  async consume(user: Authenticatable, token: string): Promise<boolean> {
    // One statement, so the database lets only one of several simultaneous calls delete the row.
    const { changes } = await this.database.statement(
      `delete from ${this.table} where email = ? and token = ? and created_at > ?`,
      [this.email(user), digest(token), this.seconds() - this.lifetime],
    )
    return Number(changes) > 0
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

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function emailOf(user: Authenticatable): string {
  const email = (user as { getAttribute?: (key: string) => unknown }).getAttribute?.('email')
  if (typeof email !== 'string' || email === '') {
    throw new Error('The user has no email attribute. Pass the `email` option to read it.')
  }
  return email
}
