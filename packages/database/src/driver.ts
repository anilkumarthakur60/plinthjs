/**
 * The driver seam. A `Driver` is the lowest layer: it runs already-compiled SQL with positional
 * bindings against a real database and returns rows or a write result. The fluent builder and
 * grammar sit above it; swapping `node:sqlite` for Postgres/MySQL later is a new `Driver`.
 *
 * The interface is async even though `node:sqlite` is synchronous, so async drivers (e.g. `pg`)
 * slot in without changing the layers above.
 */

export type Row = Record<string, unknown>

/** A SQL-safe bound value. The builder/grammar may pass richer values; drivers normalise them. */
export type Binding = string | number | bigint | boolean | null | Date | Uint8Array

export interface StatementResult {
  /** Rows affected by an INSERT/UPDATE/DELETE. */
  changes: number
  /** The last auto-increment id from an INSERT (driver-dependent). */
  lastInsertId: number | bigint
}

export interface Driver {
  /** Run a query that returns rows. */
  select(sql: string, bindings: readonly Binding[]): Promise<Row[]>
  /** Run a write/DDL statement; returns affected-row and last-insert-id info. */
  statement(sql: string, bindings: readonly Binding[]): Promise<StatementResult>
  /** The grammar dialect name (e.g. `'sqlite'`) so the connection can pick a `Grammar`. */
  readonly dialect: string
  /**
   * For drivers with a pool: take one connection out of it, for a transaction to run on. A driver
   * without this has a single connection, so its transactions take turns.
   */
  reserve?(): Promise<ReservedDriver>
  /** Release any underlying resources. */
  close(): Promise<void>
}

/** One connection taken from a pool by {@link Driver.reserve}. */
export interface ReservedDriver extends Pick<Driver, 'select' | 'statement'> {
  /** Return the connection to the pool, or drop it when `broken` (its state is unknown). */
  release(broken?: boolean): void
}
