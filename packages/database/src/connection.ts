/**
 * `Connection` - wires a {@link Driver} to a {@link Grammar} and hands out {@link QueryBuilder}s.
 *table('users')`, raw
 * select/statement, transactions (with savepoint nesting and deadlock retry), and an optional
 * read/write driver split.
 *
 * ## Driver seam requirement
 * Transactions are expressed as ordinary statements through the existing {@link Driver.statement}
 * path (`begin` / `commit` / `rollback` / `savepoint` / `release` / `rollback to`). The driver
 * therefore only has to run these as plain SQL - no dedicated transaction methods are added to the
 * {@link Driver} interface, so every existing driver keeps working unchanged. A driver whose
 * underlying engine cannot run `begin`/`commit` as statements (rare) would need to special-case
 * them, but `node:sqlite` and standard SQL drivers handle them natively.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

import { Grammar, MySqlGrammar, PostgresGrammar } from './grammar'
import { QueryBuilder } from './query-builder'

import type { Binding, Driver, ReservedDriver, Row, StatementResult } from './driver'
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
  /** `true` when the query was recorded by {@link Connection.pretend} and never reached the driver. */
  pretended?: boolean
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
   * transactions stay on the write driver - the read/write connection split. Omit it for a
   * single-driver connection where reads and writes share one driver (the default, unchanged).
   */
  read?: Driver
  /**
   * When `true`, the first write on this connection makes subsequent reads "sticky" - they run on
   * the write driver for the rest of the connection's life so they observe just-written rows. The
   * `'sticky' => true` option. Defaults to `false`.
   */
  sticky?: boolean
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let settle: (() => void) | undefined
  const promise = new Promise<void>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: () => settle?.() }
}

/** One open transaction: how deep it is nested, and what to run once it is committed. */
interface TransactionState {
  level: number
  /** Callbacks queued by {@link Connection.afterCommit}, with the level each was queued at. */
  callbacks: { level: number; callback: () => void | Promise<void> }[]
  /** The connection it runs on, when the driver has a pool. */
  driver?: ReservedDriver | undefined
  /** A rollback failed, so the connection must not be used again. */
  broken?: boolean
  ended?: boolean
}

export class Connection implements QueryExecutor, TransactionsAware {
  readonly grammar: Grammar

  /** The driver's grammar dialect (e.g. `'sqlite'`, `'mysql'`), so callers can branch on it. */
  readonly dialect: string

  /** The driver writes and transactions run against. */
  private readonly writeDriver: Driver
  /** The driver reads run against; identical to {@link writeDriver} for a single-driver connection. */
  private readonly readDriver: Driver
  /** Whether reads become sticky to the write driver after the first write. */
  private readonly sticky: boolean

  /** The transaction opened by {@link beginTransaction}, which every caller shares. */
  private readonly shared: TransactionState = { level: 0, callbacks: [] }
  /** The transaction the running code is inside, when {@link transaction} opened it. */
  private readonly scope = new AsyncLocalStorage<TransactionState>()
  /** Settles when the last queued transaction ends; used when the driver has one connection. */
  private turn: Promise<void> = Promise.resolve()
  private turnTaken = false
  /** Once `true` (a write happened on a sticky connection), reads run on the write driver. */
  private readOnWriteDriver = false
  /** When `true`, the *next* read uses the write driver, then this clears - the no-callback override. */
  private writeOverrideOnce = false
  /** Nesting depth of scoped `useWritePdo(callback)` overrides; while `> 0`, every read uses write. */
  private writeOverrideDepth = 0
  /** Subscribers registered through {@link listen}, notified after every executed query. */
  private readonly queryListeners: ((event: QueryExecutedEvent) => void)[] = []
  /** While non-null, queries are recorded here instead of being executed ({@link pretend}). */
  private pretendedQueries: PretendedQuery[] | null = null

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

  /** The first row of a raw select, or `null`. */
  async selectOne(sql: string, bindings: readonly Binding[] = []): Promise<Row | null> {
    const rows = await this.select(sql, bindings)
    return rows[0] ?? null
  }

  /**
   * The first column of the first row of a raw select.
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
    // On a single connection, a write from elsewhere would become part of the open transaction.
    while (this.turnTaken && this.state === this.shared) await this.turn
    if (this.sticky) this.readOnWriteDriver = true
    const started = performance.now()
    const result = await (this.state.driver ?? this.writeDriver).statement(sql, bindings)
    this.notifyListeners(sql, bindings, performance.now() - started)
    return result
  }

  // --- Query log events / pretending ----------------------------------------

  /**
   * Subscribe to every executed query (`{sql, bindings, durationMs}`) - the
   * `Connection::listen` / `QueryExecuted` event equivalent.
   */
  listen(callback: (event: QueryExecutedEvent) => void): void {
    this.queryListeners.push(callback)
  }

  /**
   * Dry-run `callback`: every query it issues is recorded and *not* executed (selects resolve to
   * `[]`, statements to zero changes). Returns the recorded queries.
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
    this.notifyListeners(sql, bindings, 0, true)
  }

  private notifyListeners(
    sql: string,
    bindings: readonly Binding[],
    durationMs: number,
    pretended = false,
  ): void {
    for (const listener of this.queryListeners) {
      listener(pretended ? { sql, bindings, durationMs, pretended } : { sql, bindings, durationMs })
    }
  }

  // --- Read/write routing --------------------------------------------------

  /**
   * Force the *next* read (or every read produced by `callback`) onto the write driver, the reference framework's
   * `useWritePdo` / `usingWritePdo` equivalent. With no `callback`, the very next {@link select}
   * uses the write driver and the flag then clears. With a `callback`, the override is held for its
   * whole duration - including an async callback's awaited reads - and restored afterwards; the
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
  private readDriverForQuery(): Pick<Driver, 'select'> {
    const { driver, level } = this.state
    if (driver !== undefined) return driver
    // A scoped `useWritePdo(callback)` override applies to every read for its duration.
    if (this.writeOverrideDepth > 0) return this.writeDriver
    // A one-shot `useWritePdo()` override applies to just the next read, then clears.
    if (this.writeOverrideOnce) {
      this.writeOverrideOnce = false
      return this.writeDriver
    }
    // Sticky reads (after a write) and reads inside a transaction read from the write driver.
    if (this.readOnWriteDriver) return this.writeDriver
    if (level > 0) return this.writeDriver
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

  /** The transaction the running code belongs to: its own, or else the shared one. */
  private get state(): TransactionState {
    const own = this.scope.getStore()
    // Work left running after its transaction ended no longer belongs to it.
    return own === undefined || own.ended === true ? this.shared : own
  }

  /** Depth of the currently open transaction; `0` when none is active. */
  transactionCount(): number {
    return this.state.level
  }

  /**
   * Open a transaction, or a savepoint when one is already open. The first call emits `begin`; each
   * nested call emits a `savepoint` named by the new level.
   *
   * Everything using this connection shares a transaction opened this way. Where several requests
   * run at once, use {@link transaction}, which keeps them apart.
   */
  async beginTransaction(): Promise<void> {
    const { state } = this
    if (state.level === 0 && state === this.shared) {
      state.driver = await this.writeDriver.reserve?.()
    }
    try {
      await this.statement(
        state.level === 0 ? 'begin' : `savepoint ${this.savepointName(state.level + 1)}`,
      )
    } catch (error) {
      if (state.level === 0) {
        state.broken = true
        this.releaseShared(true)
      }
      throw error
    }
    state.level += 1
  }

  /** Return the connection {@link beginTransaction} reserved. {@link transaction} returns its own. */
  private releaseShared(broken = false): void {
    if (this.state !== this.shared) return
    this.shared.driver?.release(broken)
    delete this.shared.driver
    delete this.shared.broken
  }

  /**
   * Commit the current transaction, or release the innermost savepoint when nested. The outermost
   * commit emits `commit`; a nested commit emits `release savepoint`.
   *
   * @throws if no transaction is active.
   */
  async commit(): Promise<void> {
    if (this.state.level === 0) {
      throw new Error('Cannot commit: no active transaction.')
    }
    const sql =
      this.state.level === 1
        ? 'commit'
        : `release savepoint ${this.savepointName(this.state.level)}`
    await this.statement(sql)
    this.state.level -= 1
    if (this.state.level === 0) {
      this.releaseShared()
      await this.runAfterCommitCallbacks()
    }
  }

  /**
   * Queue `callback` to run after the *outermost* commit; discarded when the enclosing
   * transaction (or savepoint level) rolls back. Outside a transaction it runs immediately. The
   * `DatabaseTransactionsManager::addCallback` / `afterCommit` behaviour.
   */
  async afterCommit(callback: () => void | Promise<void>): Promise<void> {
    if (this.state.level === 0) {
      await callback()
      return
    }
    this.state.callbacks.push({ level: this.state.level, callback })
  }

  /** Drain and run the queued after-commit callbacks (the outermost commit just succeeded). */
  private async runAfterCommitCallbacks(): Promise<void> {
    const callbacks = this.state.callbacks
    this.state.callbacks = []
    for (const { callback } of callbacks) await callback()
  }

  /**
   * Roll the current transaction back, or roll back to the innermost savepoint when nested. The
   * outermost rollback emits `rollback`; a nested rollback emits `rollback to savepoint` (and keeps
   * the level - the savepoint still exists).
   *
   * @throws if no transaction is active.
   */
  async rollBack(): Promise<void> {
    if (this.state.level === 0) {
      throw new Error('Cannot roll back: no active transaction.')
    }
    if (this.state.level === 1) {
      await this.statement('rollback')
      this.state.level = 0
      this.releaseShared()
    } else {
      await this.statement(`rollback to savepoint ${this.savepointName(this.state.level)}`)
      this.state.level -= 1
    }
    // Discard after-commit work queued at (or below) the level that just rolled back.
    const surviving = this.state.level
    this.state.callbacks = this.state.callbacks.filter((entry) => entry.level <= surviving)
  }

  /**
   * Run `callback` inside a transaction, committing on success and rolling back on a thrown error.
   * Nested calls use savepoints, so `transaction` composes with itself. On a deadlock-ish error
   * (see {@link causedByConcurrencyError}) at the *outermost* level the whole callback is retried up
   * to `attempts` times before the error is rethrown.
   *
   * @param callback Receives this connection; its return value is the transaction's result.
   * @param attempts How many times to run the callback in total on a deadlock. Defaults to `1`.
   */
  async transaction<T>(callback: (tx: Connection) => Promise<T>, attempts?: number): Promise<T> {
    // Inside a transaction already, or in what runs after its commit: stay on its connection.
    if (this.state !== this.shared || this.state.level > 0 || this.pretendedQueries !== null) {
      return this.attempt(callback, attempts)
    }
    const driver = await this.writeDriver.reserve?.()
    if (driver === undefined) return this.takeTurn(() => this.isolated(callback, attempts))
    return this.isolated(callback, attempts, driver)
  }

  /** Run a transaction whose state only `callback`, and what it calls, can see. */
  private async isolated<T>(
    callback: (tx: Connection) => Promise<T>,
    attempts: number | undefined,
    driver?: ReservedDriver,
  ): Promise<T> {
    const state: TransactionState = {
      level: 0,
      callbacks: [],
      ...(driver === undefined ? {} : { driver }),
    }
    try {
      return await this.scope.run(state, () => this.attempt(callback, attempts))
    } finally {
      state.ended = true
      driver?.release(state.broken === true)
    }
  }

  /** Wait for the transactions before this one: they share a single connection. */
  private async takeTurn<T>(run: () => Promise<T>): Promise<T> {
    const before = this.turn
    const { promise, resolve } = deferred()
    this.turn = promise
    await before
    this.turnTaken = true
    try {
      return await run()
    } finally {
      this.turnTaken = false
      resolve()
    }
  }

  private async attempt<T>(
    callback: (tx: Connection) => Promise<T>,
    attempts?: number,
  ): Promise<T> {
    const maxAttempts = Math.max(attempts ?? DEFAULT_TRANSACTION_ATTEMPTS, 1)
    for (let attempt = 1; ; attempt += 1) {
      await this.beginTransaction()
      try {
        const result = await callback(this)
        await this.commit()
        return result
      } catch (error) {
        await this.rollBackAfterFailure()
        if (this.state.level === 0 && attempt < maxAttempts && causedByConcurrencyError(error)) {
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
      this.state.level = Math.max(this.state.level - 1, 0)
      this.state.broken = true
      if (this.state.level === 0) this.releaseShared(true)
      const surviving = this.state.level
      this.state.callbacks = this.state.callbacks.filter((entry) => entry.level <= surviving)
    }
  }

  /** The savepoint identifier for a given nesting level - the `trans{N}` naming. */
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
