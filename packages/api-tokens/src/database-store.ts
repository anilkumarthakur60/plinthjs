/** Access tokens kept in a database table, so every server sees them and they outlive a restart. */
import { PersonalAccessToken } from './token'

import type { TokenStore } from './store'

/** The part of a database connection {@link DatabaseTokenStore} uses. */
export interface TokenStoreDatabase {
  select(
    sql: string,
    bindings?: readonly (string | number | null)[],
  ): Promise<Record<string, unknown>[]>
  statement(sql: string, bindings?: readonly (string | number | null)[]): Promise<unknown>
}

/**
 * A {@link TokenStore} over a table with the string columns `id`, `name`, `token`, `abilities`,
 * `tokenable_type` and `tokenable_id`, and the big integers `last_used_at`, `expires_at` and
 * `created_at` (milliseconds since 1970, so no time zone is involved).
 */
export class DatabaseTokenStore implements TokenStore {
  constructor(
    private readonly database: TokenStoreDatabase,
    private readonly table = 'personal_access_tokens',
  ) {
    if (!/^[A-Za-z_][\w.]*$/.test(table)) throw new Error(`Invalid table name [${table}].`)
  }

  async find(id: string): Promise<PersonalAccessToken | undefined> {
    const [row] = await this.database.select(`select * from ${this.table} where id = ?`, [id])
    return row === undefined ? undefined : fromRow(row)
  }

  async save(token: PersonalAccessToken): Promise<void> {
    if (token.lastUsedAt !== undefined) {
      // A token in use is only updated: inserting it could bring back one that was just deleted.
      await this.database.statement(`update ${this.table} set last_used_at = ? where id = ?`, [
        token.lastUsedAt,
        token.id,
      ])
      return
    }
    await this.database.statement(
      `insert into ${this.table} (id, name, token, abilities, tokenable_type, tokenable_id, last_used_at, expires_at, created_at) values (?, ?, ?, ?, ?, ?, null, ?, ?)`,
      [
        token.id,
        token.name,
        token.tokenHash,
        JSON.stringify(token.abilities),
        token.tokenableType ?? null,
        token.tokenableId === undefined ? null : String(token.tokenableId),
        token.expiresAt ?? null,
        token.createdAt,
      ],
    )
  }

  async delete(id: string): Promise<void> {
    await this.database.statement(`delete from ${this.table} where id = ?`, [id])
  }

  async all(): Promise<PersonalAccessToken[]> {
    const rows = await this.database.select(`select * from ${this.table} order by created_at`)
    return rows.map((row) => fromRow(row))
  }

  /** Delete every token of one owner: logs that user out everywhere. */
  async deleteFor(tokenableId: string | number): Promise<void> {
    await this.database.statement(`delete from ${this.table} where tokenable_id = ?`, [
      String(tokenableId),
    ])
  }

  /** Delete tokens that have expired. */
  async deleteExpired(now: number = Date.now()): Promise<void> {
    await this.database.statement(
      `delete from ${this.table} where expires_at is not null and expires_at <= ?`,
      [now],
    )
  }
}

function fromRow(row: Record<string, unknown>): PersonalAccessToken {
  const optional = <K extends string>(key: K, column: string): Partial<Record<K, number>> =>
    (row[column] === null || row[column] === undefined
      ? {}
      : { [key]: Number(row[column]) }) as Partial<Record<K, number>>
  return new PersonalAccessToken({
    id: String(row['id']),
    name: String(row['name']),
    tokenHash: String(row['token']),
    abilities: JSON.parse(String(row['abilities'])) as string[],
    createdAt: Number(row['created_at']),
    ...(typeof row['tokenable_id'] === 'string' ? { tokenableId: row['tokenable_id'] } : {}),
    ...(typeof row['tokenable_type'] === 'string' ? { tokenableType: row['tokenable_type'] } : {}),
    ...optional('lastUsedAt', 'last_used_at'),
    ...optional('expiresAt', 'expires_at'),
  })
}
