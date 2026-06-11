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
import { Grammar, MySqlGrammar, PostgresGrammar } from './grammar'
import { QueryBuilder } from './query-builder'

import type { Binding, Driver, Row, StatementResult } from './driver'
import type { CompiledQuery } from './grammar'
import type { QueryExecutor } from './query-builder'
import type { QuerySpec } from './types'

const grammars: Record<string, () => Grammar> = {
  sqlite: () => new Grammar(),
  mysql: () => new MySqlGrammar(),
  mariadb: () => new MySqlGrammar(),
  pgsql: () => new PostgresGrammar(),
}

/** One executed (or pretended) query as reported to {@link Connection.listen} subscribers. */
export interface QueryExecutedEvent {
  sql: string
  bindings: readonly Binding[]
  /** Wall-clock duration of the driver call, in milliseconds. `0` for pretended queries. */
  durationMs: number
}

/** A query captured by {@link Connection.pretend} instead of being executed. */
export interface PretendedQuery {
  sql: string
  bindings: readonly Binding[]
}

/**
 * The minimal transaction surface other packages seam against (queueing work for after the
 * outermost commit without depending on the full {@link Connection}).
 */
export interface TransactionsAware {
  /** Depth of the currently open transaction; `0` when none is active. */
  transactionCount(): number
  /** Run `callback` after the outermost commit (immediately when no transaction is open). */
  afterCommit(callback: () => void | Promise<void>): Promise<void>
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

export class Connection implements QueryExecutor, TransactionsAware {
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
  /** Subscribers registered through {@link listen}, notified after every executed query. */
  private readonly queryListeners: ((event: QueryExecutedEvent) => void)[] = []
  /** While non-null, queries are recorded here instead of being executed ({@link pretend}). */
  private pretendedQueries: PretendedQuery[] | null = null
  /** Callbacks queued by {@link afterCommit}, each tagged with the level it was queued at. */
  private afterCommitCallbacks: { level: number; callback: () => void | Promise<void> }[] = []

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

  async select(sql: string, bindings: readonly Binding[] = []): Promise<Row[]> {
    if (this.pretendedQueries !== null) {
      this.recordPretended(sql, bindings)
      return []
    }
    const started = performance.now()
    const rows = await this.readDriverForQuery().select(sql, bindings)
    this.notifyListeners(sql, bindings, performance.now() - started)
    return rows
  }

  /** The first row of a raw select, or `null` — the `Connection::selectOne` equivalent. */
  async selectOne(sql: string, bindings: readonly Binding[] = []): Promise<Row | null> {
    const rows = await this.select(sql, bindings)
    return rows[0] ?? null
  }

  /**
   * The first column of the first row of a raw select — the `Connection::scalar` equivalent.
   * Returns `undefined` when the query yields no rows.
   */
  async scalar<T = unknown>(
    sql: string,
    bindings: readonly Binding[] = [],
  ): Promise<T | undefined> {
    const row = await this.selectOne(sql, bindings)
    if (row === null) return undefined
    const first = Object.keys(row)[0]
    return (first === undefined ? undefined : row[first]) as T | undefined
  }

  async statement(sql: string, bindings: readonly Binding[] = []): Promise<StatementResult> {
    if (this.pretendedQueries !== null) {
      this.recordPretended(sql, bindings)
      return { changes: 0, lastInsertId: 0 }
    }
    if (this.sticky) this.readOnWriteDriver = true
    const started = performance.now()
    const result = await this.writeDriver.statement(sql, bindings)
    this.notifyListeners(sql, bindings, performance.now() - started)
    return result
  }

  // --- Query log events / pretending ----------------------------------------

  /**
   * Subscribe to every executed query (`{sql, bindings, durationMs}`) — the
   * `Connection::listen` / `QueryExecuted` event equivalent.
   */
  listen(callback: (event: QueryExecutedEvent) => void): void {
    this.queryListeners.push(callback)
  }

  /**
   * Dry-run `callback`: every query it issues is recorded and *not* executed (selects resolve to
   * `[]`, statements to zero changes). Returns the recorded queries — the `Connection::pretend`
   * equivalent.
   */
  async pretend(
    callback: (connection: Connection) => void | Promise<void>,
  ): Promise<PretendedQuery[]> {
    const recorded: PretendedQuery[] = []
    this.pretendedQueries = recorded
    try {
      await callback(this)
    } finally {
      this.pretendedQueries = null
    }
    return recorded
  }

  private recordPretended(sql: string, bindings: readonly Binding[]): void {
    this.pretendedQueries?.push({ sql, bindings: [...bindings] })
    this.notifyListeners(sql, bindings, 0)
  }

  private notifyListeners(sql: string, bindings: readonly Binding[], durationMs: number): void {
    for (const listener of this.queryListeners) listener({ sql, bindings, durationMs })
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
    if (this.transactionLevel === 0) await this.runAfterCommitCallbacks()
  }

  /**
   * Queue `callback` to run after the *outermost* commit; discarded when the enclosing
   * transaction (or savepoint level) rolls back. Outside a transaction it runs immediately. The
   * Laravel `DatabaseTransactionsManager::addCallback` / `afterCommit` behaviour.
   */
  async afterCommit(callback: () => void | Promise<void>): Promise<void> {
    if (this.transactionLevel === 0) {
      await callback()
      return
    }
    this.afterCommitCallbacks.push({ level: this.transactionLevel, callback })
  }

  /** Drain and run the queued after-commit callbacks (the outermost commit just succeeded). */
  private async runAfterCommitCallbacks(): Promise<void> {
    const callbacks = this.afterCommitCallbacks
    this.afterCommitCallbacks = []
    for (const { callback } of callbacks) await callback()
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
    // Discard after-commit work queued at (or below) the level that just rolled back.
    const surviving = this.transactionLevel
    this.afterCommitCallbacks = this.afterCommitCallbacks.filter(
      (entry) => entry.level <= surviving,
    )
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
      const surviving = this.transactionLevel
      this.afterCommitCallbacks = this.afterCommitCallbacks.filter(
        (entry) => entry.level <= surviving,
      )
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
