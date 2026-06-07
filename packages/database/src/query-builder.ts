/**
 * `QueryBuilder` — the fluent, chainable query surface (the Laravel `Illuminate\Database\Query\
 * Builder` equivalent). Accumulates a {@link QuerySpec}, compiles it via the connection's
 * {@link Grammar}, and executes through the {@link Connection}.
 */

import { Cursor, CursorPaginator } from './paginator'
import { emptySpec } from './types'

import type { Binding, Row } from './driver'
import type { CompiledQuery } from './grammar'
import type { Column, Direction, Operator, QuerySpec } from './types'

/** Minimal connection surface the builder needs (avoids a hard import cycle). */
export interface QueryExecutor {
  grammar: { compileSelect(spec: QuerySpec): CompiledQuery }
  select(sql: string, bindings: readonly Binding[]): Promise<Row[]>
  statement(
    sql: string,
    bindings: readonly Binding[],
  ): Promise<{ changes: number; lastInsertId: number | bigint }>
  compileInsert(table: string, rows: Row[]): CompiledQuery
  compileUpsert(
    table: string,
    rows: Row[],
    uniqueBy: readonly string[],
    update?: readonly string[],
  ): CompiledQuery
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
    this.spec.columns = columns.length > 0 ? columns : []
    return this
  }

  distinct(): this {
    this.spec.distinct = true
    return this
  }

  // --- Where ---------------------------------------------------------------

  where(
    column: Column | WhereCallback,
    operator?: Binding,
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

  orWhere(column: Column | WhereCallback, operator?: Binding, value?: Binding): this {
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

  having(column: Column, operator?: Binding, value?: Binding, boolean: 'and' | 'or' = 'and'): this {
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

  // --- Unions --------------------------------------------------------------

  /** Append a `union` of another query — the Laravel `Builder::union` equivalent. */
  union(other: QueryBuilder, all = false): this {
    this.spec.unions.push({ spec: other.spec, all })
    return this
  }

  /** Append a `union all` of another query — the Laravel `Builder::unionAll` equivalent. */
  unionAll(other: QueryBuilder): this {
    return this.union(other, true)
  }

  // --- Locking -------------------------------------------------------------

  /** Lock the selected rows for update (`for update`) — the `Builder::lockForUpdate` equivalent. */
  lockForUpdate(): this {
    this.spec.lock = 'update'
    return this
  }

  /** Take a shared lock on the selected rows (`for share`) — the `Builder::sharedLock` equivalent. */
  sharedLock(): this {
    this.spec.lock = 'shared'
    return this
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

  /**
   * Paginate using a stable, position-based cursor — the `Builder::cursorPaginate` equivalent.
   * Requires at least one `orderBy`; the cursor encodes the ordering-column values of the boundary
   * row. Fetches `perPage + 1` rows to detect a following page without a `count()`.
   *
   * @throws when the query has no column-based ordering to anchor the cursor.
   */
  async cursorPaginate(
    perPage = 15,
    cursor?: Cursor | string | null,
  ): Promise<CursorPaginator<Row>> {
    const orders = this.cursorOrders()
    const active = typeof cursor === 'string' ? Cursor.fromEncoded(cursor) : (cursor ?? null)

    const query = this.clone()
    // Paging backward reverses the ordering so we can fetch the rows *before* the cursor, then the
    // page is flipped back to the natural order below.
    const reversed = active !== null && !active.pointsToNext()
    if (reversed) query.reverseOrders()
    if (active !== null) applyCursorWheres(query, orders, active, reversed)

    const rows = await query.limit(perPage + 1).get()
    const hasMore = rows.length > perPage
    let items = hasMore ? rows.slice(0, perPage) : rows
    // Backward paging fetched rows in reverse order; flip them back to the natural order.
    if (reversed) items = Array.from(items, (_, i) => items.at(-1 - i)!)

    return buildCursorPaginator(items, perPage, orders, active, reversed, hasMore)
  }

  /** The column-based orderings that anchor a cursor; throws when there are none. */
  private cursorOrders(): { column: string; direction: Direction }[] {
    const orders = this.spec.orders.flatMap((order) =>
      order.type === 'basic' && typeof order.column === 'string'
        ? [{ column: order.column, direction: order.direction }]
        : [],
    )
    if (orders.length === 0) {
      throw new Error('cursorPaginate requires at least one column-based orderBy clause.')
    }
    return orders
  }

  /** Flip every order direction in place — used to fetch the page preceding a backward cursor. */
  private reverseOrders(): void {
    this.spec.orders = this.spec.orders.map((order) =>
      order.type === 'basic'
        ? { ...order, direction: order.direction === 'asc' ? 'desc' : 'asc' }
        : order,
    )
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
    const value = rows[0]?.['aggregate']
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

  /**
   * Insert rows, updating existing ones on a unique-constraint conflict — the `Builder::upsert`
   * equivalent. `uniqueBy` names the column(s) that determine a conflict; `update` (when omitted)
   * defaults to every inserted column not in `uniqueBy`. Returns the number of affected rows.
   */
  async upsert(
    values: Row | Row[],
    uniqueBy: string | readonly string[],
    update?: readonly string[],
  ): Promise<number> {
    const rows = Array.isArray(values) ? values : [values]
    if (rows.length === 0) return 0
    const columns = typeof uniqueBy === 'string' ? [uniqueBy] : uniqueBy
    const { sql, bindings } = this.executor.compileUpsert(this.spec.table, rows, columns, update)
    const result = await this.executor.statement(sql, bindings)
    return result.changes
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
    copy.spec.unions = [...this.spec.unions]
    copy.spec.lock = this.spec.lock
    return copy
  }
}

/** Normalise `where`/`having` overloads: `(value)` → `('=', value)`, else `(op, value)`. */
function normalizeOperator(
  operator: Binding | undefined,
  value: Binding | undefined,
): [Operator, Binding] {
  if (value === undefined) {
    return ['=', operator ?? null]
  }
  return [operator as Operator, value]
}

interface CursorOrder {
  column: string
  direction: Direction
}

/**
 * Constrain `query` to the rows strictly beyond `cursor` in the ordering — the lexicographic
 * `(c1 op v1) or (c1 = v1 and c2 op v2) or ...` predicate Laravel's `Builder::ensureOrderForCursor`
 * + cursor where-clauses produce. `op` is `>` for an effectively-ascending column, `<` otherwise.
 */
function applyCursorWheres(
  query: QueryBuilder,
  orders: CursorOrder[],
  cursor: Cursor,
  reversed: boolean,
): void {
  query.where((outer) => {
    for (const [depth, order] of orders.entries()) {
      const ascending = (order.direction === 'asc') !== reversed
      outer.orWhere((group) => {
        // Tie every earlier ordering column to its cursor value, then compare the current one.
        for (const earlier of orders.slice(0, depth)) {
          group.where(earlier.column, '=', cursor.parameter(earlier.column))
        }
        group.where(order.column, ascending ? '>' : '<', cursor.parameter(order.column))
      })
    }
  })
}

/** Assemble a {@link CursorPaginator} and its next/previous {@link Cursor}s from a fetched page. */
function buildCursorPaginator(
  items: Row[],
  perPage: number,
  orders: CursorOrder[],
  active: Cursor | null,
  reversed: boolean,
  hasMore: boolean,
): CursorPaginator<Row> {
  const first = items[0]
  const last = items.at(-1)
  const cursorFor = (row: Row | undefined, pointsToNext: boolean): Cursor | null => {
    if (row === undefined) return null
    const parameters: Record<string, Binding> = {}
    for (const order of orders) parameters[order.column] = row[order.column] as Binding
    return new Cursor(parameters, pointsToNext)
  }

  // When paging backward there is always a next page (the one we came from); when paging forward a
  // next page exists only if the extra row was fetched. The reverse holds for the previous cursor.
  const hasNext = reversed ? true : hasMore
  const hasPrevious = reversed ? hasMore : active !== null
  return new CursorPaginator(
    items,
    perPage,
    hasNext ? cursorFor(last, true) : null,
    hasPrevious ? cursorFor(first, false) : null,
  )
}
