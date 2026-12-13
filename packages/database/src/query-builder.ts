/**
 * `QueryBuilder` - the fluent, chainable query surface. Accumulates a {@link QuerySpec}, compiles it via the connection's
 * {@link Grammar}, and executes through the {@link Connection}.
 */

import { raw } from './expression'
import { Cursor, CursorPaginator, normalizePage, normalizePerPage } from './paginator'
import { emptySpec } from './types'

import type { Binding, Row } from './driver'
import type { CompiledQuery, Grammar } from './grammar'
import type { Bool, Column, DatePart, Direction, Operator, QuerySpec } from './types'

/** Minimal connection surface the builder needs (avoids a hard import cycle). */
export interface QueryExecutor {
  grammar: Grammar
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

/** A subquery argument: a prepared builder or a callback that configures a fresh one. */
export type SubQuery = QueryBuilder | ((query: QueryBuilder) => void)

/**
 * Thrown by {@link QueryBuilder.sole} when no row matches.
 */
export class RecordsNotFoundError extends Error {
  constructor(message = 'No records found.') {
    super(message)
    this.name = 'RecordsNotFoundError'
  }
}

/**
 * Thrown by {@link QueryBuilder.sole} when more than one row matches.
 */
export class MultipleRecordsFoundError extends Error {
  constructor(
    readonly count: number,
    message?: string,
  ) {
    super(message ?? `${String(count)} records were found.`)
    this.name = 'MultipleRecordsFoundError'
  }
}

export class QueryBuilder {
  private readonly spec: QuerySpec
  /** Set on builders handed to subquery callbacks, where terminal aggregates make no sense. */
  private insideSubQuery = false

  constructor(
    private readonly executor: QueryExecutor,
    table: string,
  ) {
    this.spec = emptySpec(table)
  }

  // --- Columns / from --------------------------------------------------------

  /**
   * Choose the selected columns. Calls accumulate (like {@link selectSub}), so a column added by an
   * earlier `selectSub()` survives; call `select()` with no arguments to clear the list.
   */
  select(...columns: Column[]): this {
    this.spec.columns = columns.length > 0 ? [...this.spec.columns, ...columns] : []
    return this
  }

  /** Add a subquery as a selected column - the `Builder::selectSub` equivalent. */
  selectSub(query: SubQuery, as: string): this {
    this.spec.columns.push({ spec: this.subQuerySpec(query), as })
    return this
  }

  /** Set the table the query targets - the `Builder::from` equivalent. */
  from(table: string): this {
    this.spec.table = table
    this.spec.fromSub = null
    return this
  }

  /** Use a subquery (under an alias) as the `from` source - the `Builder::fromSub` equivalent. */
  fromSub(query: SubQuery, as: string): this {
    this.spec.fromSub = { spec: this.subQuerySpec(query), as }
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
    boolean: Bool = 'and',
  ): this {
    if (typeof column === 'function') {
      const nested = new QueryBuilder(this.executor, this.spec.table)
      column(nested)
      this.spec.wheres.push({ type: 'nested', wheres: nested.spec.wheres, boolean, not: false })
      return this
    }

    const [op, val] = normalizeOperator(operator, value)

    // `where('col', null)` → `is null`, matching the conventional convenience.
    if (val === null && (op === '=' || op === '!=' || op === '<>')) {
      return this.whereNull(column, boolean, op !== '=')
    }

    this.spec.wheres.push({ type: 'basic', column, operator: op, value: val, boolean })
    return this
  }

  orWhere(column: Column | WhereCallback, operator?: Binding, value?: Binding): this {
    return this.where(column, operator, value, 'or')
  }

  /**
   * Negate a where (or a whole callback group) - `whereNot('admin', true)` compiles to
   * `not ("admin" = ?)`.
   */
  whereNot(
    column: Column | WhereCallback,
    operator?: Binding,
    value?: Binding,
    boolean: Bool = 'and',
  ): this {
    const nested = new QueryBuilder(this.executor, this.spec.table)
    if (typeof column === 'function') column(nested)
    else nested.where(column, operator, value)
    this.spec.wheres.push({ type: 'nested', wheres: nested.spec.wheres, boolean, not: true })
    return this
  }

  orWhereNot(column: Column | WhereCallback, operator?: Binding, value?: Binding): this {
    return this.whereNot(column, operator, value, 'or')
  }

  whereIn(column: Column, values: Binding[], boolean: Bool = 'and', not = false): this {
    this.spec.wheres.push({ type: 'in', column, values, not, boolean })
    return this
  }

  whereNotIn(column: Column, values: Binding[]): this {
    return this.whereIn(column, values, 'and', true)
  }

  orWhereIn(column: Column, values: Binding[]): this {
    return this.whereIn(column, values, 'or')
  }

  /**
   * Constrain a column to a list of integers inlined as literals (no bindings) - the
   * `Builder::whereIntegerInRaw` equivalent. Values are validated as integers, so the inlining is
   * injection-safe and avoids per-value placeholders on huge id lists.
   *
   * @throws TypeError when a value is not an integer.
   */
  whereIntegerInRaw(
    column: Column,
    values: readonly (number | bigint)[],
    boolean: Bool = 'and',
    not = false,
  ): this {
    for (const value of values) {
      if (typeof value !== 'bigint' && !Number.isInteger(value)) {
        throw new TypeError(`whereIntegerInRaw expects integers, received ${String(value)}.`)
      }
    }
    this.spec.wheres.push({ type: 'inRaw', column, values: [...values], not, boolean })
    return this
  }

  /** The negated form of {@link whereIntegerInRaw}. */
  whereIntegerNotInRaw(column: Column, values: readonly (number | bigint)[]): this {
    return this.whereIntegerInRaw(column, values, 'and', true)
  }

  whereNull(column: Column, boolean: Bool = 'and', not = false): this {
    this.spec.wheres.push({ type: 'null', column, not, boolean })
    return this
  }

  whereNotNull(column: Column, boolean: Bool = 'and'): this {
    return this.whereNull(column, boolean, true)
  }

  whereBetween(
    column: Column,
    range: [Binding, Binding],
    boolean: Bool = 'and',
    not = false,
  ): this {
    this.spec.wheres.push({ type: 'between', column, from: range[0], to: range[1], not, boolean })
    return this
  }

  whereColumn(first: Column, operator: Operator, second: Column, boolean: Bool = 'and'): this {
    this.spec.wheres.push({ type: 'column', first, operator, second, boolean })
    return this
  }

  whereRaw(sql: string, bindings: Binding[] = [], boolean: Bool = 'and'): this {
    this.spec.wheres.push({ type: 'raw', sql, bindings, boolean })
    return this
  }

  /**
   * A LIKE with an explicit case-sensitivity flag. Defaults to case-insensitive, whatever the dialect's native `like` does.
   */
  whereLike(
    column: Column,
    value: string,
    caseSensitive = false,
    boolean: Bool = 'and',
    not = false,
  ): this {
    this.spec.wheres.push({ type: 'like', column, value, caseSensitive, not, boolean })
    return this
  }

  orWhereLike(column: Column, value: string, caseSensitive = false): this {
    return this.whereLike(column, value, caseSensitive, 'or')
  }

  /** The negated `whereLike`. */
  whereNotLike(column: Column, value: string, caseSensitive = false): this {
    return this.whereLike(column, value, caseSensitive, 'and', true)
  }

  orWhereNotLike(column: Column, value: string, caseSensitive = false): this {
    return this.whereLike(column, value, caseSensitive, 'or', true)
  }

  /**
   * Require *any* of `columns` to satisfy the condition - `("a" = ? or "b" = ?)`.
   */
  whereAny(columns: Column[], operator?: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.columnGroupWhere(columns, operator, value, boolean, 'or', false)
  }

  /** Require *all* of `columns` to satisfy the condition - the `Builder::whereAll` equivalent. */
  whereAll(columns: Column[], operator?: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.columnGroupWhere(columns, operator, value, boolean, 'and', false)
  }

  /**
   * Require *none* of `columns` to satisfy the condition - `not ("a" = ? or "b" = ?)`. The
   * `Builder::whereNone` equivalent.
   */
  whereNone(columns: Column[], operator?: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.columnGroupWhere(columns, operator, value, boolean, 'or', true)
  }

  /** Shared engine of `whereAny`/`whereAll`/`whereNone`: a (possibly negated) column group. */
  private columnGroupWhere(
    columns: Column[],
    operator: Binding | undefined,
    value: Binding | undefined,
    boolean: Bool,
    inner: Bool,
    not: boolean,
  ): this {
    const [op, val] = normalizeOperator(operator, value)
    const nested = new QueryBuilder(this.executor, this.spec.table)
    for (const column of columns) nested.where(column, op, val, inner)
    this.spec.wheres.push({ type: 'nested', wheres: nested.spec.wheres, boolean, not })
    return this
  }

  // --- Date-based wheres -----------------------------------------------------

  /** Compare the date part of a column (`Y-m-d`) - the `Builder::whereDate` equivalent. */
  whereDate(column: Column, operator: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.addDateBasedWhere('date', column, operator, value, boolean)
  }

  orWhereDate(column: Column, operator: Binding, value?: Binding): this {
    return this.whereDate(column, operator, value, 'or')
  }

  /** Compare the day-of-month of a column - the `Builder::whereDay` equivalent. */
  whereDay(column: Column, operator: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.addDateBasedWhere('day', column, operator, value, boolean)
  }

  orWhereDay(column: Column, operator: Binding, value?: Binding): this {
    return this.whereDay(column, operator, value, 'or')
  }

  /** Compare the month of a column - the `Builder::whereMonth` equivalent. */
  whereMonth(column: Column, operator: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.addDateBasedWhere('month', column, operator, value, boolean)
  }

  orWhereMonth(column: Column, operator: Binding, value?: Binding): this {
    return this.whereMonth(column, operator, value, 'or')
  }

  /** Compare the year of a column - the `Builder::whereYear` equivalent. */
  whereYear(column: Column, operator: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.addDateBasedWhere('year', column, operator, value, boolean)
  }

  orWhereYear(column: Column, operator: Binding, value?: Binding): this {
    return this.whereYear(column, operator, value, 'or')
  }

  /** Compare the time part of a column (`H:i:s`) - the `Builder::whereTime` equivalent. */
  whereTime(column: Column, operator: Binding, value?: Binding, boolean: Bool = 'and'): this {
    return this.addDateBasedWhere('time', column, operator, value, boolean)
  }

  orWhereTime(column: Column, operator: Binding, value?: Binding): this {
    return this.whereTime(column, operator, value, 'or')
  }

  private addDateBasedWhere(
    part: DatePart,
    column: Column,
    operator: Binding | undefined,
    value: Binding | undefined,
    boolean: Bool,
  ): this {
    const [op, val] = normalizeOperator(operator, value)
    this.spec.wheres.push({
      type: 'date',
      part,
      column,
      operator: op,
      value: formatDateValue(part, val),
      boolean,
    })
    return this
  }

  // --- Exists / JSON wheres ----------------------------------------------------

  /** Constrain on a correlated subquery existing - the `Builder::whereExists` equivalent. */
  whereExists(query: SubQuery, boolean: Bool = 'and', not = false): this {
    this.spec.wheres.push({ type: 'exists', spec: this.subQuerySpec(query), not, boolean })
    return this
  }

  whereNotExists(query: SubQuery): this {
    return this.whereExists(query, 'and', true)
  }

  orWhereExists(query: SubQuery, not = false): this {
    return this.whereExists(query, 'or', not)
  }

  orWhereNotExists(query: SubQuery): this {
    return this.whereExists(query, 'or', true)
  }

  /**
   * Constrain a JSON column (optionally a `col->path`) to contain `value` - the
   * `Builder::whereJsonContains` equivalent (per-dialect compilation).
   */
  whereJsonContains(column: string, value: unknown, boolean: Bool = 'and', not = false): this {
    this.spec.wheres.push({ type: 'jsonContains', column, value, not, boolean })
    return this
  }

  whereJsonDoesntContain(column: string, value: unknown): this {
    return this.whereJsonContains(column, value, 'and', true)
  }

  /** Compare a JSON array's length - the `Builder::whereJsonLength` equivalent. */
  whereJsonLength(column: string, operator: Binding, value?: Binding, boolean: Bool = 'and'): this {
    const [op, val] = normalizeOperator(operator, value)
    this.spec.wheres.push({ type: 'jsonLength', column, operator: op, value: Number(val), boolean })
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

  /** A `cross join` (cartesian product) - the `Builder::crossJoin` equivalent. */
  crossJoin(table: string): this {
    this.spec.joins.push({ type: 'cross', table })
    return this
  }

  /** Join a subquery under an alias - the `Builder::joinSub` equivalent. */
  joinSub(query: SubQuery, as: string, first: Column, operator: Operator, second: Column): this {
    this.spec.joins.push({
      type: 'sub',
      joinType: 'inner',
      spec: this.subQuerySpec(query),
      as,
      first,
      operator,
      second,
    })
    return this
  }

  /** Left-join a subquery under an alias - the `Builder::leftJoinSub` equivalent. */
  leftJoinSub(
    query: SubQuery,
    as: string,
    first: Column,
    operator: Operator,
    second: Column,
  ): this {
    this.spec.joins.push({
      type: 'sub',
      joinType: 'left',
      spec: this.subQuerySpec(query),
      as,
      first,
      operator,
      second,
    })
    return this
  }

  // --- Conditionals ----------------------------------------------------------

  /**
   * Apply `callback` when `value` is truthy, else `defaultCallback` - the
   * `Conditionable::when` equivalent. Both receive the builder and the value.
   */
  when<T>(
    value: T,
    callback: (query: QueryBuilder, value: T) => unknown,
    defaultCallback?: (query: QueryBuilder, value: T) => unknown,
  ): this {
    if (value) callback(this, value)
    else if (defaultCallback) defaultCallback(this, value)
    return this
  }

  /** The inverse of {@link when}: apply `callback` when `value` is falsy. */
  unless<T>(
    value: T,
    callback: (query: QueryBuilder, value: T) => unknown,
    defaultCallback?: (query: QueryBuilder, value: T) => unknown,
  ): this {
    if (!value) callback(this, value)
    else if (defaultCallback) defaultCallback(this, value)
    return this
  }

  /** Pass the builder through `callback` and keep chaining - the `tap` equivalent. */
  tap(callback: (query: QueryBuilder) => unknown): this {
    callback(this)
    return this
  }

  // --- Grouping / ordering / limits ---------------------------------------

  groupBy(...columns: Column[]): this {
    this.spec.groups.push(...columns)
    return this
  }

  having(column: Column, operator?: Binding, value?: Binding, boolean: Bool = 'and'): this {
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

  /** Window to one page; `page`/`perPage` are normalised like {@link normalizePage} (never a negative offset). */
  forPage(page: number, perPage = 15): this {
    const size = normalizePerPage(perPage)
    return this.offset((normalizePage(page) - 1) * size).limit(size)
  }

  // --- Unions --------------------------------------------------------------

  /** Append a `union` of another query. */
  union(other: QueryBuilder, all = false): this {
    this.spec.unions.push({ spec: other.spec, all })
    return this
  }

  /** Append a `union all` of another query. */
  unionAll(other: QueryBuilder): this {
    return this.union(other, true)
  }

  // --- Locking -------------------------------------------------------------

  /** Lock the selected rows for update (`for update`) - the `Builder::lockForUpdate` equivalent. */
  lockForUpdate(): this {
    this.spec.lock = 'update'
    return this
  }

  /** Take a shared lock on the selected rows (`for share`) - the `Builder::sharedLock` equivalent. */
  sharedLock(): this {
    this.spec.lock = 'shared'
    return this
  }

  // --- Terminal: reads -----------------------------------------------------

  toSql(): CompiledQuery {
    return this.executor.grammar.compileSelect(this.spec)
  }

  /**
   * The compiled SQL with bindings interpolated as quoted literals - the `Builder::toRawSql`
   * equivalent. For debugging/logging; always execute with bindings instead.
   */
  toRawSql(): string {
    const { sql, bindings } = this.toSql()
    return this.executor.grammar.substituteBindings(sql, bindings)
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

  /**
   * Fetch exactly one row, throwing when none or several match - the `Builder::sole` equivalent.
   *
   * @throws {RecordsNotFoundError} when no row matches.
   * @throws {MultipleRecordsFoundError} when more than one row matches.
   */
  async sole(): Promise<Row> {
    const rows = await this.clone().limit(2).get()
    const first = rows[0]
    if (first === undefined) throw new RecordsNotFoundError()
    if (rows.length > 1) throw new MultipleRecordsFoundError(rows.length)
    return first
  }

  /** The single matching row's value for `column` - the `Builder::soleValue` equivalent. */
  async soleValue<T = unknown>(column: string): Promise<T> {
    const row = await this.clone().select(column).sole()
    return row[column] as T
  }

  async value<T = unknown>(column: string): Promise<T | undefined> {
    const row = await this.clone().select(column).first()
    return row?.[column] as T | undefined
  }

  async pluck<T = unknown>(column: string): Promise<T[]> {
    const rows = await this.clone().select(column).get()
    return rows.map((row) => row[column] as T)
  }

  // --- Iteration -------------------------------------------------------------

  /**
   * Process the results in pages of `count` rows - the `Builder::chunk` equivalent. The callback
   * may return `false` to stop early; `chunk` then returns `false`. Requires an `orderBy` so the
   * pagination is deterministic.
   */
  async chunk(count: number, callback: (rows: Row[], page: number) => unknown): Promise<boolean> {
    this.enforceOrderBy()
    for (let page = 1; ; page += 1) {
      const rows = await this.clone().forPage(page, count).get()
      if (rows.length === 0) break
      if ((await callback(rows, page)) === false) return false
      if (rows.length < count) break
    }
    return true
  }

  /**
   * Chunk by comparing an always-increasing id column instead of offsets - stable while rows are
   * being deleted/modified between chunks. The `Builder::chunkById` equivalent.
   */
  async chunkById(
    count: number,
    callback: (rows: Row[], page: number) => unknown,
    column = 'id',
  ): Promise<boolean> {
    let lastId: Binding | null = null
    for (let page = 1; ; page += 1) {
      const query = this.clone().orderBy(column, 'asc').limit(count)
      if (lastId !== null) query.where(column, '>', lastId)
      const rows = await query.get()
      if (rows.length === 0) break
      if ((await callback(rows, page)) === false) return false
      lastId = rows.at(-1)![column] as Binding
      if (rows.length < count) break
    }
    return true
  }

  /**
   * Run `callback` once per row, chunking under the hood - the `Builder::each` equivalent. The
   * callback may return `false` to stop early; the row index is global across chunks.
   */
  async each(callback: (row: Row, index: number) => unknown, count = 1000): Promise<boolean> {
    let index = 0
    return this.chunk(count, async (rows) => {
      for (const row of rows) {
        if ((await callback(row, index)) === false) return false
        index += 1
      }
      return true
    })
  }

  /**
   * Iterate the results lazily, fetching `chunkSize` rows per query - the `Builder::lazy`
   * equivalent (an `AsyncGenerator` instead of a `LazyCollection`). Requires an `orderBy`.
   */
  async *lazy(chunkSize = 1000): AsyncGenerator<Row, void, undefined> {
    this.enforceOrderBy()
    for (let page = 1; ; page += 1) {
      const rows = await this.clone().forPage(page, chunkSize).get()
      yield* rows
      if (rows.length < chunkSize) return
    }
  }

  /** The id-anchored variant of {@link lazy} - the `Builder::lazyById` equivalent. */
  async *lazyById(chunkSize = 1000, column = 'id'): AsyncGenerator<Row, void, undefined> {
    let lastId: Binding | null = null
    for (;;) {
      const query = this.clone().orderBy(column, 'asc').limit(chunkSize)
      if (lastId !== null) query.where(column, '>', lastId)
      const rows = await query.get()
      if (rows.length === 0) return
      yield* rows
      lastId = rows.at(-1)![column] as Binding
      if (rows.length < chunkSize) return
    }
  }

  /**
   * Yield the results one row at a time - the `Builder::cursor` equivalent. Runs a single query
   * (the driver seam has no row streaming yet) and hands rows to the consumer lazily.
   */
  async *cursor(): AsyncGenerator<Row, void, undefined> {
    yield* await this.get()
  }

  /** Throw unless the query carries an order - offset chunking needs a deterministic order. */
  private enforceOrderBy(): void {
    if (this.spec.orders.length === 0) {
      throw new Error('You must specify an orderBy clause when using this function.')
    }
  }

  /**
   * Paginate using a stable, position-based cursor - the `Builder::cursorPaginate` equivalent.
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
    // `null`/`undefined` mean "first page"; a malformed string throws instead of silently restarting.
    const active =
      typeof cursor === 'string' ? (cursor === '' ? null : Cursor.decode(cursor)) : (cursor ?? null)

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

  /** Flip every order direction in place - used to fetch the page preceding a backward cursor. */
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

  /** The inverse of {@link exists} - the `Builder::doesntExist` equivalent. */
  async doesntExist(): Promise<boolean> {
    return !(await this.exists())
  }

  count(column: Column = '*'): Promise<number> {
    return this.aggregate('count', column)
  }

  /**
   * The row total a paginator reports. A grouped query returns one row per group, so its total is
   * the number of groups (counted through a wrapping subquery), not the first group's count.
   */
  async countForPagination(): Promise<number> {
    if (this.spec.groups.length === 0) return this.count()
    const inner = this.clone()
    inner.spec.columns = [...this.spec.groups]
    inner.spec.orders = []
    inner.spec.limit = null
    inner.spec.offset = null
    const wrapper = new QueryBuilder(this.executor, this.spec.table)
    wrapper.spec.fromSub = { spec: inner.spec, as: 'pagination_groups' }
    return wrapper.count()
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

  private aggregate(fn: 'count' | 'sum' | 'avg' | 'min' | 'max', column: Column): Promise<number> {
    // Throw synchronously: a subquery callback does not await, so a rejection would go unhandled.
    if (this.insideSubQuery) {
      throw new Error(
        `${fn}() runs a query immediately, so it cannot be used inside a subquery callback. ` +
          `Use select(raw('${fn}(...) as alias')) to select an aggregate, ` +
          'or whereExists() to test for rows.',
      )
    }
    return this.runAggregate(fn, column)
  }

  private async runAggregate(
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

  async insertGetId(values: Row, sequence = 'id'): Promise<number | bigint> {
    const { sql, bindings } = this.executor.grammar.compileInsertGetId(
      this.spec.table,
      values,
      sequence,
    )
    const result = await this.executor.statement(sql, bindings)
    return result.lastInsertId
  }

  /**
   * Insert rows, silently skipping any that hit a unique-constraint conflict - the
   * `Builder::insertOrIgnore` equivalent (`insert or ignore` / `insert ignore` /
   * `on conflict do nothing` per dialect). Returns the number of rows actually inserted.
   */
  async insertOrIgnore(values: Row | Row[]): Promise<number> {
    const rows = Array.isArray(values) ? values : [values]
    if (rows.length === 0) return 0
    const { sql, bindings } = this.executor.grammar.compileInsertOrIgnore(this.spec.table, rows)
    const result = await this.executor.statement(sql, bindings)
    return result.changes
  }

  /**
   * Insert rows produced by a subquery - `insert into t (cols) select …` - the
   * `Builder::insertUsing` equivalent. Returns the number of rows inserted.
   */
  async insertUsing(columns: readonly string[], query: SubQuery): Promise<number> {
    const { sql, bindings } = this.executor.grammar.compileInsertUsing(
      this.spec.table,
      columns,
      this.subQuerySpec(query),
    )
    const result = await this.executor.statement(sql, bindings)
    return result.changes
  }

  /**
   * Insert rows, updating existing ones on a unique-constraint conflict - the `Builder::upsert`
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

  /**
   * Update the first row matching `attributes`, inserting `{...attributes, ...values}` when none
   * exists - the `Builder::updateOrInsert` equivalent.
   */
  async updateOrInsert(attributes: Row, values: Row = {}): Promise<boolean> {
    const query = this.clone()
    for (const [column, value] of Object.entries(attributes)) {
      query.where(column, '=', value as Binding)
    }
    if (await query.doesntExist()) {
      return this.insert({ ...attributes, ...values })
    }
    if (Object.keys(values).length === 0) return true
    await query.limit(1).update(values)
    return true
  }

  /**
   * Increment several columns by their own amounts in one update - the `Builder::incrementEach`
   * equivalent. `extra` columns are set verbatim alongside. Returns affected rows.
   */
  async incrementEach(columns: Record<string, number>, extra: Row = {}): Promise<number> {
    return this.update(this.stepEach(columns, '+', extra))
  }

  /** The decrementing twin of {@link incrementEach}. */
  async decrementEach(columns: Record<string, number>, extra: Row = {}): Promise<number> {
    return this.update(this.stepEach(columns, '-', extra))
  }

  /** Build the `col = col ± amount` raw assignments for `incrementEach`/`decrementEach`. */
  private stepEach(columns: Record<string, number>, sign: '+' | '-', extra: Row): Row {
    const values: Row = { ...extra }
    for (const [column, amount] of Object.entries(columns)) {
      if (!Number.isFinite(amount)) {
        throw new TypeError(`Non-numeric amount passed for column "${column}".`)
      }
      values[column] = raw(`${this.executor.grammar.wrap(column)} ${sign} ${String(amount)}`)
    }
    return values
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
    copy.spec.fromSub = this.spec.fromSub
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

  /** Resolve a {@link SubQuery} (builder or callback) to its spec. */
  private subQuerySpec(query: SubQuery): QuerySpec {
    if (typeof query === 'function') {
      const sub = new QueryBuilder(this.executor, this.spec.table)
      sub.insideSubQuery = true
      query(sub)
      return sub.spec
    }
    return query.spec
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

/**
 * Normalise a date-based where's value to the text the grammars compare against: `YYYY-MM-DD`
 * dates, zero-padded 2-digit days/months, 4-digit years, `HH:MM:SS` times. `Date` instances use
 * their UTC fields, matching the driver's `toISOString()` storage of bound dates.
 */
function formatDateValue(part: DatePart, value: Binding): string {
  if (value instanceof Date) {
    switch (part) {
      case 'date': {
        return value.toISOString().slice(0, 10)
      }
      case 'day': {
        return String(value.getUTCDate()).padStart(2, '0')
      }
      case 'month': {
        return String(value.getUTCMonth() + 1).padStart(2, '0')
      }
      case 'year': {
        return String(value.getUTCFullYear())
      }
      case 'time': {
        return value.toISOString().slice(11, 19)
      }
    }
  }
  const text = String(value)
  if (part === 'day' || part === 'month') return text.padStart(2, '0')
  return text
}

interface CursorOrder {
  column: string
  direction: Direction
}

/**
 * Constrain `query` to the rows strictly beyond `cursor` in the ordering - the lexicographic
 * `(c1 op v1) or (c1 = v1 and c2 op v2) or ...` predicate the conventional `Builder::ensureOrderForCursor`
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
