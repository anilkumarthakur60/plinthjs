/**
 * `QueryBuilder` — the fluent, chainable query surface (the Laravel `Illuminate\Database\Query\
 * Builder` equivalent). Accumulates a {@link QuerySpec}, compiles it via the connection's
 * {@link Grammar}, and executes through the {@link Connection}.
 */

import type { Binding, Row } from './driver'
import type { CompiledQuery } from './grammar'
import type { Column, Direction, Operator, QuerySpec } from './types'
import { emptySpec } from './types'

/** Minimal connection surface the builder needs (avoids a hard import cycle). */
export interface QueryExecutor {
  grammar: { compileSelect(spec: QuerySpec): CompiledQuery }
  select(sql: string, bindings: readonly Binding[]): Promise<Row[]>
  statement(
    sql: string,
    bindings: readonly Binding[],
  ): Promise<{ changes: number; lastInsertId: number | bigint }>
  compileInsert(table: string, rows: Row[]): CompiledQuery
  compileUpdate(spec: QuerySpec, values: Row): CompiledQuery
  compileDelete(spec: QuerySpec): CompiledQuery
}

export type WhereCallback = (query: QueryBuilder) => void

export class QueryBuilder {
  private readonly spec: QuerySpec

  constructor(
    private readonly executor: QueryExecutor,
    table: string,
  ) {
    this.spec = emptySpec(table)
  }

  // --- Columns -------------------------------------------------------------

  select(...columns: Column[]): this {
    this.spec.columns = columns.length ? columns : []
    return this
  }

  distinct(): this {
    this.spec.distinct = true
    return this
  }

  // --- Where ---------------------------------------------------------------

  where(
    column: Column | WhereCallback,
    operator?: Operator | Binding,
    value?: Binding,
    boolean: 'and' | 'or' = 'and',
  ): this {
    if (typeof column === 'function') {
      const nested = new QueryBuilder(this.executor, this.spec.table)
      column(nested)
      this.spec.wheres.push({ type: 'nested', wheres: nested.spec.wheres, boolean })
      return this
    }

    const [op, val] = normalizeOperator(operator, value)

    // `where('col', null)` → `is null`, matching Laravel's convenience.
    if (val === null && (op === '=' || op === '!=' || op === '<>')) {
      return this.whereNull(column, boolean, op !== '=')
    }

    this.spec.wheres.push({ type: 'basic', column, operator: op, value: val, boolean })
    return this
  }

  orWhere(column: Column | WhereCallback, operator?: Operator | Binding, value?: Binding): this {
    return this.where(column, operator, value, 'or')
  }

  whereIn(column: Column, values: Binding[], boolean: 'and' | 'or' = 'and', not = false): this {
    this.spec.wheres.push({ type: 'in', column, values, not, boolean })
    return this
  }

  whereNotIn(column: Column, values: Binding[]): this {
    return this.whereIn(column, values, 'and', true)
  }

  orWhereIn(column: Column, values: Binding[]): this {
    return this.whereIn(column, values, 'or')
  }

  whereNull(column: Column, boolean: 'and' | 'or' = 'and', not = false): this {
    this.spec.wheres.push({ type: 'null', column, not, boolean })
    return this
  }

  whereNotNull(column: Column, boolean: 'and' | 'or' = 'and'): this {
    return this.whereNull(column, boolean, true)
  }

  whereBetween(
    column: Column,
    range: [Binding, Binding],
    boolean: 'and' | 'or' = 'and',
    not = false,
  ): this {
    this.spec.wheres.push({ type: 'between', column, from: range[0], to: range[1], not, boolean })
    return this
  }

  whereColumn(
    first: Column,
    operator: Operator,
    second: Column,
    boolean: 'and' | 'or' = 'and',
  ): this {
    this.spec.wheres.push({ type: 'column', first, operator, second, boolean })
    return this
  }

  whereRaw(sql: string, bindings: Binding[] = [], boolean: 'and' | 'or' = 'and'): this {
    this.spec.wheres.push({ type: 'raw', sql, bindings, boolean })
    return this
  }

  // --- Joins ---------------------------------------------------------------

  join(table: string, first: Column, operator: Operator, second: Column): this {
    this.spec.joins.push({ type: 'inner', table, first, operator, second })
    return this
  }

  leftJoin(table: string, first: Column, operator: Operator, second: Column): this {
    this.spec.joins.push({ type: 'left', table, first, operator, second })
    return this
  }

  rightJoin(table: string, first: Column, operator: Operator, second: Column): this {
    this.spec.joins.push({ type: 'right', table, first, operator, second })
    return this
  }

  // --- Grouping / ordering / limits ---------------------------------------

  groupBy(...columns: Column[]): this {
    this.spec.groups.push(...columns)
    return this
  }

  having(
    column: Column,
    operator?: Operator | Binding,
    value?: Binding,
    boolean: 'and' | 'or' = 'and',
  ): this {
    const [op, val] = normalizeOperator(operator, value)
    this.spec.havings.push({ type: 'basic', column, operator: op, value: val, boolean })
    return this
  }

  orderBy(column: Column, direction: Direction = 'asc'): this {
    this.spec.orders.push({ type: 'basic', column, direction })
    return this
  }

  orderByDesc(column: Column): this {
    return this.orderBy(column, 'desc')
  }

  orderByRaw(sql: string): this {
    this.spec.orders.push({ type: 'raw', sql })
    return this
  }

  latest(column = 'created_at'): this {
    return this.orderBy(column, 'desc')
  }

  oldest(column = 'created_at'): this {
    return this.orderBy(column, 'asc')
  }

  limit(value: number): this {
    this.spec.limit = value
    return this
  }

  offset(value: number): this {
    this.spec.offset = value
    return this
  }

  take(value: number): this {
    return this.limit(value)
  }

  skip(value: number): this {
    return this.offset(value)
  }

  forPage(page: number, perPage = 15): this {
    return this.offset((page - 1) * perPage).limit(perPage)
  }

  // --- Terminal: reads -----------------------------------------------------

  toSql(): CompiledQuery {
    return this.executor.grammar.compileSelect(this.spec)
  }

  async get(): Promise<Row[]> {
    const { sql, bindings } = this.executor.grammar.compileSelect(this.spec)
    return this.executor.select(sql, bindings)
  }

  async first(): Promise<Row | null> {
    const rows = await this.clone().limit(1).get()
    return rows[0] ?? null
  }

  async find(id: Binding, idColumn = 'id'): Promise<Row | null> {
    return this.where(idColumn, '=', id).first()
  }

  async value<T = unknown>(column: string): Promise<T | undefined> {
    const row = await this.clone().select(column).first()
    return row?.[column] as T | undefined
  }

  async pluck<T = unknown>(column: string): Promise<T[]> {
    const rows = await this.clone().select(column).get()
    return rows.map((row) => row[column] as T)
  }

  async exists(): Promise<boolean> {
    return (await this.count()) > 0
  }

  count(column: Column = '*'): Promise<number> {
    return this.aggregate('count', column)
  }
  sum(column: Column): Promise<number> {
    return this.aggregate('sum', column)
  }
  avg(column: Column): Promise<number> {
    return this.aggregate('avg', column)
  }
  min(column: Column): Promise<number> {
    return this.aggregate('min', column)
  }
  max(column: Column): Promise<number> {
    return this.aggregate('max', column)
  }

  private async aggregate(
    fn: 'count' | 'sum' | 'avg' | 'min' | 'max',
    column: Column,
  ): Promise<number> {
    const query = this.clone()
    query.spec.aggregate = { fn, column }
    query.spec.columns = []
    const rows = await query.get()
    const value = rows[0]?.aggregate
    return value == null ? 0 : Number(value)
  }

  // --- Terminal: writes ----------------------------------------------------

  async insert(values: Row | Row[]): Promise<boolean> {
    const rows = Array.isArray(values) ? values : [values]
    if (rows.length === 0) return true
    const { sql, bindings } = this.executor.compileInsert(this.spec.table, rows)
    await this.executor.statement(sql, bindings)
    return true
  }

  async insertGetId(values: Row): Promise<number | bigint> {
    const { sql, bindings } = this.executor.compileInsert(this.spec.table, [values])
    const result = await this.executor.statement(sql, bindings)
    return result.lastInsertId
  }

  async update(values: Row): Promise<number> {
    const { sql, bindings } = this.executor.compileUpdate(this.spec, values)
    const result = await this.executor.statement(sql, bindings)
    return result.changes
  }

  async delete(): Promise<number> {
    const { sql, bindings } = this.executor.compileDelete(this.spec)
    const result = await this.executor.statement(sql, bindings)
    return result.changes
  }

  // --- Misc ----------------------------------------------------------------

  /** A deep-enough copy to branch a query without mutating the original. */
  clone(): QueryBuilder {
    const copy = new QueryBuilder(this.executor, this.spec.table)
    copy.spec.columns = [...this.spec.columns]
    copy.spec.distinct = this.spec.distinct
    copy.spec.joins = [...this.spec.joins]
    copy.spec.wheres = [...this.spec.wheres]
    copy.spec.groups = [...this.spec.groups]
    copy.spec.havings = [...this.spec.havings]
    copy.spec.orders = [...this.spec.orders]
    copy.spec.limit = this.spec.limit
    copy.spec.offset = this.spec.offset
    copy.spec.aggregate = this.spec.aggregate
    return copy
  }
}

/** Normalise `where`/`having` overloads: `(value)` → `('=', value)`, else `(op, value)`. */
function normalizeOperator(
  operator: Operator | Binding | undefined,
  value: Binding | undefined,
): [Operator, Binding] {
  if (value === undefined) {
    return ['=', (operator ?? null) as Binding]
  }
  return [operator as Operator, value]
}
