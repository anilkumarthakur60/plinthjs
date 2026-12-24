/**
 * `SqliteDriver` - the first {@link Driver}, backed by Node's built-in `node:sqlite`
 * (`DatabaseSync`). Zero native dependencies. SQLite is synchronous, so each method wraps a
 * synchronous call in a resolved promise to satisfy the async `Driver` contract.
 */
import { createRequire } from 'node:module'

// Type-only import (fully erased - no runtime `node:sqlite` import is emitted).
import type { Binding, Driver, Row, StatementResult } from './driver'
import type { DatabaseSync } from 'node:sqlite'

// `node:sqlite` is only resolvable *with* the `node:` prefix, but bundlers (esbuild) strip it to
// a bare `sqlite` that Node can't find. Build the specifier dynamically and resolve it through
// `createRequire` so the bundler leaves it as a runtime lookup. (Tests import source directly and
// are unaffected; this guards the bundled dist.)
const nodeRequire = createRequire(import.meta.url)
const { DatabaseSync: DatabaseSyncCtor } = nodeRequire(
  `node:sqlite`,
) as typeof import('node:sqlite')

export interface SqliteDriverOptions {
  /** File path, or `:memory:` (default) for an in-memory database. */
  filename?: string
  /** Whether foreign keys are enforced. Default `true`. */
  foreignKeys?: boolean
}

export class SqliteDriver implements Driver {
  readonly dialect = 'sqlite'
  private readonly db: DatabaseSync

  constructor(options: SqliteDriverOptions = {}) {
    this.db = new DatabaseSyncCtor(options.filename ?? ':memory:', {
      enableForeignKeyConstraints: options.foreignKeys ?? true,
    })
  }

  async select(sql: string, bindings: readonly Binding[]): Promise<Row[]> {
    const stmt = this.db.prepare(sql)
    return stmt.all(...normalize(bindings))
  }

  async statement(sql: string, bindings: readonly Binding[]): Promise<StatementResult> {
    const stmt = this.db.prepare(sql)
    const result = stmt.run(...normalize(bindings))
    return {
      changes: Number(result.changes),
      lastInsertId: result.lastInsertRowid,
    }
  }

  async close(): Promise<void> {
    this.db.close()
  }
}

/** node:sqlite accepts null | number | bigint | string | Uint8Array - coerce the rest. */
type SqliteValue = null | number | bigint | string | Uint8Array

function normalize(bindings: readonly Binding[]): SqliteValue[] {
  return bindings.map((value): SqliteValue => {
    // `undefined` is outside the `Binding` type but can arrive at runtime via `row[col] as Binding`
    // for a missing column; coerce it to NULL here rather than passing it to node:sqlite (rejects it).
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive runtime guard at the driver boundary; `undefined` can reach here despite the static `Binding` type.
    if (value === null || value === undefined) return null
    if (typeof value === 'boolean') return value ? 1 : 0
    if (value instanceof Date) return value.toISOString()
    return value
  })
}
