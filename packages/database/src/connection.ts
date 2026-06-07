/**
 * `Connection` — wires a {@link Driver} to a {@link Grammar} and hands out {@link QueryBuilder}s.
 * The Laravel `Illuminate\Database\Connection` equivalent: `db.table('users')`, raw
 * select/statement, and transactions.
 */
import { Grammar } from './grammar'
import { QueryBuilder } from './query-builder'

import type { Binding, Driver, Row, StatementResult } from './driver'
import type { CompiledQuery } from './grammar'
import type { QueryExecutor } from './query-builder'
import type { QuerySpec } from './types'

const grammars: Record<string, () => Grammar> = {
  sqlite: () => new Grammar(),
}

export class Connection implements QueryExecutor {
  readonly grammar: Grammar

  constructor(private readonly driver: Driver) {
    const factory = grammars[driver.dialect] ?? (() => new Grammar())
    this.grammar = factory()
  }

  /** Start a fluent query against a table. */
  table(name: string): QueryBuilder {
    return new QueryBuilder(this, name)
  }

  // --- Raw execution -------------------------------------------------------

  select(sql: string, bindings: readonly Binding[] = []): Promise<Row[]> {
    return this.driver.select(sql, bindings)
  }

  statement(sql: string, bindings: readonly Binding[] = []): Promise<StatementResult> {
    return this.driver.statement(sql, bindings)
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

  /**
   * Run `callback` inside a transaction, committing on success and rolling back on a thrown
   * error. Single-level for now (no savepoint nesting — added with the connection manager later).
   */
  async transaction<T>(callback: (tx: Connection) => Promise<T>): Promise<T> {
    await this.statement('begin')
    try {
      const result = await callback(this)
      await this.statement('commit')
      return result
    } catch (error) {
      await this.statement('rollback')
      throw error
    }
  }

  close(): Promise<void> {
    return this.driver.close()
  }
}
