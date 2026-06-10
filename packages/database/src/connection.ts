/**
 * `Connection` — wires a {@link Driver} to a {@link Grammar} and hands out {@link QueryBuilder}s.
 * The Laravel `Illuminate\Database\Connection` equivalent: `db.table('users')`, raw
 * select/statement, transactions (with savepoint nesting and deadlock retry), and an optional
 * read/write driver split.
 *
 * ## Driver seam requirement
 * Transactions are expressed as ordinary statements through the existing {@link Driver.statement}
 * path (`begin` / `commit` / `rollback` / `savepoint` / `release` / `rollback to`). The driver
 * therefore only has to run these as plain SQL — no dedicated transaction methods are added to the
 * {@link Driver} interface, so every existing driver keeps working unchanged. A driver whose
 * underlying engine cannot run `begin`/`commit` as statements (rare) would need to special-case
 * them, but `node:sqlite` and standard SQL drivers handle them natively.
 */
import { Grammar, MySqlGrammar } from './grammar'
import { QueryBuilder } from './query-builder'

import type { Binding, Driver, Row, StatementResult } from './driver'
import type { CompiledQuery } from './grammar'
import type { QueryExecutor } from './query-builder'
import type { QuerySpec } from './types'

const grammars: Record<string, () => Grammar> = {
  sqlite: () => new Grammar(),
  mysql: () => new MySqlGrammar(),
  mariadb: () => new MySqlGrammar(),
}

/** The default number of times {@link Connection.transaction} re-runs after a deadlock. */
const DEFAULT_TRANSACTION_ATTEMPTS = 1

/**
 * Decide whether a thrown error looks like a deadlock / lock-timeout / serialization failure that a
 * transaction can safely retry. Matches the substrings the common engines use (SQLite `database is
 * locked`/`busy`, MySQL `Deadlock`/`Lock wait timeout`, Postgres serialization/deadlock). Kept as a
 * module-scope helper so it can be reused without an inline lint disable.
 */
export function causedByConcurrencyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  const haystack = message.toLowerCase()
  return (
    haystack.includes('deadlock') ||
    haystack.includes('database is locked') ||
    haystack.includes('database table is locked') ||
    haystack.includes('lock wait timeout') ||
    haystack.includes('lock timeout') ||
    haystack.includes('serialization failure') ||
    haystack.includes('could not serialize') ||
    haystack.includes('busy')
  )
}

/** Whether `value` is a thenable (a Promise-like), so a scoped override can await its settlement. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

/** Options for a {@link Connection}: an optional separate read driver and sticky-read behaviour. */
export interface ConnectionOptions {
  /**
   * A separate read driver. When supplied, {@link Connection.select} routes to it while writes and
   * transactions stay on the write driver — the Laravel read/write connection split. Omit it for a
   * single-driver connection where reads and writes share one driver (the default, unchanged).
   */
  read?: Driver
  /**
   * When `true`, the first write on this connection makes subsequent reads "sticky" — they run on
   * the write driver for the rest of the connection's life so they observe just-written rows. The
   * Laravel `'sticky' => true` option. Defaults to `false`.
   */
  sticky?: boolean
}

export class Connection implements QueryExecutor {
  readonly grammar: Grammar

  /** The driver's grammar dialect (e.g. `'sqlite'`, `'mysql'`), so callers can branch on it. */
  readonly dialect: string

  /** The driver writes and transactions run against (the Laravel "write PDO"). */
  private readonly writeDriver: Driver
  /** The driver reads run against; identical to {@link writeDriver} for a single-driver connection. */
  private readonly readDriver: Driver
  /** Whether reads become sticky to the write driver after the first write. */
  private readonly sticky: boolean

  /** Nesting depth of the current transaction; `0` means no transaction is open. */
  private transactionLevel = 0
  /** Once `true` (a write happened on a sticky connection), reads run on the write driver. */
  private readOnWriteDriver = false
  /** When `true`, the *next* read uses the write driver, then this clears — the no-callback override. */
  private writeOverrideOnce = false
  /** Nesting depth of scoped `useWritePdo(callback)` overrides; while `> 0`, every read uses write. */
  private writeOverrideDepth = 0

  /**
   * @param driver  The write driver (and, by default, the read driver too).
   * @param options Optionally a separate {@link ConnectionOptions.read} driver and sticky behaviour.
   *                Omitting it preserves the original single-driver behaviour exactly.
   */
  constructor(driver: Driver, options?: ConnectionOptions) {
    this.writeDriver = driver
    this.readDriver = options?.read ?? driver
    this.sticky = options?.sticky ?? false
    this.dialect = driver.dialect
    const factory = grammars[driver.dialect] ?? (() => new Grammar())
    this.grammar = factory()
  }

  /** Start a fluent query against a table. */
  table(name: string): QueryBuilder {
    return new QueryBuilder(this, name)
  }

  // --- Raw execution -------------------------------------------------------

  select(sql: string, bindings: readonly Binding[] = []): Promise<Row[]> {
    return this.readDriverForQuery().select(sql, bindings)
  }

  statement(sql: string, bindings: readonly Binding[] = []): Promise<StatementResult> {
    if (this.sticky) this.readOnWriteDriver = true
    return this.writeDriver.statement(sql, bindings)
  }

  // --- Read/write routing --------------------------------------------------

  /**
   * Force the *next* read (or every read produced by `callback`) onto the write driver, the Laravel
   * `useWritePdo` / `usingWritePdo` equivalent. With no `callback`, the very next {@link select}
   * uses the write driver and the flag then clears. With a `callback`, the override is held for its
   * whole duration — including an async callback's awaited reads — and restored afterwards; the
   * callback's result is returned.
   */
  useWritePdo(): this
  useWritePdo<T>(callback: () => T): T
  useWritePdo<T>(callback?: () => T): this | T {
    if (callback === undefined) {
      this.writeOverrideOnce = true
      return this
    }
    this.writeOverrideDepth += 1
    let settledSynchronously = false
    try {
      const result = callback()
      // Hold the override across an async callback's awaited reads: decrement only once its promise
      // settles. `isThenable` keeps a sync callback on the fast path below.
      if (isThenable(result)) {
        settledSynchronously = true
        return Promise.resolve(result).finally(() => {
          this.writeOverrideDepth -= 1
        }) as T
      }
      return result
    } finally {
      if (!settledSynchronously) this.writeOverrideDepth -= 1
    }
  }

  /** Whether this connection has a distinct read driver (a read/write split is configured). */
  hasReadWriteSplit(): boolean {
    return this.readDriver !== this.writeDriver
  }

  /** The driver a read should run on right now, honouring the write-override and sticky flags. */
  private readDriverForQuery(): Driver {
    // A scoped `useWritePdo(callback)` override applies to every read for its duration.
    if (this.writeOverrideDepth > 0) return this.writeDriver
    // A one-shot `useWritePdo()` override applies to just the next read, then clears.
    if (this.writeOverrideOnce) {
      this.writeOverrideOnce = false
      return this.writeDriver
    }
    // Sticky reads (after a write) and reads inside a transaction read from the write driver.
    if (this.readOnWriteDriver) return this.writeDriver
    if (this.transactionLevel > 0) return this.writeDriver
    return this.readDriver
  }

  // --- QueryExecutor compilation hooks ------------------------------------

  compileInsert(table: string, rows: Row[]): CompiledQuery {
    return this.grammar.compileInsert(table, rows)
  }

  compileUpsert(
    table: string,
    rows: Row[],
    uniqueBy: readonly string[],
    update?: readonly string[],
  ): CompiledQuery {
    return this.grammar.compileUpsert(table, rows, uniqueBy, update)
  }

  compileUpdate(spec: QuerySpec, values: Row): CompiledQuery {
    return this.grammar.compileUpdate(spec, values)
  }

  compileDelete(spec: QuerySpec): CompiledQuery {
    return this.grammar.compileDelete(spec)
  }

  // --- Transactions --------------------------------------------------------

  /** Depth of the currently open transaction; `0` when none is active. */
  transactionCount(): number {
    return this.transactionLevel
  }

  /**
   * Open a transaction, or a savepoint when one is already open. The first call emits `begin`; each
   * nested call emits a `savepoint` named by the new level. The Laravel
   * `Connection::beginTransaction` equivalent.
   */
  async beginTransaction(): Promise<void> {
    const sql =
      this.transactionLevel === 0
        ? 'begin'
        : `savepoint ${this.savepointName(this.transactionLevel + 1)}`
    await this.statement(sql)
    this.transactionLevel += 1
  }

  /**
   * Commit the current transaction, or release the innermost savepoint when nested. The outermost
   * commit emits `commit`; a nested commit emits `release savepoint`. The Laravel
   * `Connection::commit` equivalent.
   *
   * @throws if no transaction is active.
   */
  async commit(): Promise<void> {
    if (this.transactionLevel === 0) {
      throw new Error('Cannot commit: no active transaction.')
    }
    const sql =
      this.transactionLevel === 1
        ? 'commit'
        : `release savepoint ${this.savepointName(this.transactionLevel)}`
    await this.statement(sql)
    this.transactionLevel -= 1
  }

  /**
   * Roll the current transaction back, or roll back to the innermost savepoint when nested. The
   * outermost rollback emits `rollback`; a nested rollback emits `rollback to savepoint` (and keeps
   * the level — the savepoint still exists). The Laravel `Connection::rollBack` equivalent.
   *
   * @throws if no transaction is active.
   */
  async rollBack(): Promise<void> {
    if (this.transactionLevel === 0) {
      throw new Error('Cannot roll back: no active transaction.')
    }
    if (this.transactionLevel === 1) {
      await this.statement('rollback')
      this.transactionLevel = 0
    } else {
      await this.statement(`rollback to savepoint ${this.savepointName(this.transactionLevel)}`)
      this.transactionLevel -= 1
    }
  }

  /**
   * Run `callback` inside a transaction, committing on success and rolling back on a thrown error.
   * Nested calls use savepoints, so `transaction` composes with itself. On a deadlock-ish error
   * (see {@link causedByConcurrencyError}) at the *outermost* level the whole callback is retried up
   * to `attempts` times before the error is rethrown. The Laravel `Connection::transaction`
   * equivalent.
   *
   * @param callback Receives this connection; its return value is the transaction's result.
   * @param attempts How many times to run the callback in total on a deadlock. Defaults to `1`.
   */
  async transaction<T>(callback: (tx: Connection) => Promise<T>, attempts?: number): Promise<T> {
    const maxAttempts = Math.max(attempts ?? DEFAULT_TRANSACTION_ATTEMPTS, 1)
    for (let attempt = 1; ; attempt += 1) {
      await this.beginTransaction()
      try {
        const result = await callback(this)
        await this.commit()
        return result
      } catch (error) {
        await this.rollBackAfterFailure()
        if (
          this.transactionLevel === 0 &&
          attempt < maxAttempts &&
          causedByConcurrencyError(error)
        ) {
          continue
        }
        throw error
      }
    }
  }

  /**
   * Roll back after a failed `transaction` body. Swallows a secondary rollback failure (e.g. the
   * connection already aborted the transaction) so the *original* error is the one rethrown.
   */
  private async rollBackAfterFailure(): Promise<void> {
    try {
      await this.rollBack()
    } catch {
      // The transaction may already be aborted/closed; reset the level and surface the real error.
      this.transactionLevel = Math.max(this.transactionLevel - 1, 0)
    }
  }

  /** The savepoint identifier for a given nesting level — the Laravel `trans{N}` naming. */
  private savepointName(level: number): string {
    return `trans${String(level)}`
  }

  async close(): Promise<void> {
    if (this.hasReadWriteSplit()) {
      await Promise.all([this.writeDriver.close(), this.readDriver.close()])
      return
    }
    await this.writeDriver.close()
  }
}
