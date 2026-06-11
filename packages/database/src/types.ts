/**
 * The query specification — the data the fluent {@link QueryBuilder} accumulates and the
 * {@link Grammar} compiles into SQL. Kept as plain data so the grammar is a pure function of it.
 */
import type { Binding } from './driver'
import type { Expression } from './expression'

export type Bool = 'and' | 'or'
export type Direction = 'asc' | 'desc'
export type Operator = '=' | '!=' | '<>' | '<' | '<=' | '>' | '>=' | 'like' | 'not like'

/** A column reference: an identifier string or a raw expression. */
export type Column = string | Expression

/** The date component a date-based where compares (`whereDate` … `whereTime`). */
export type DatePart = 'date' | 'day' | 'month' | 'year' | 'time'

/** A subquery selected as a column (`selectSub`) — compiled as `(<select>) as "alias"`. */
export interface SubQueryColumn {
  spec: QuerySpec
  as: string
}

/** A selectable column: a plain {@link Column} or a {@link SubQueryColumn}. */
export type SelectColumn = Column | SubQueryColumn

export type WhereClause =
  | { type: 'basic'; column: Column; operator: Operator; value: Binding; boolean: Bool }
  | { type: 'in'; column: Column; values: Binding[]; not: boolean; boolean: Bool }
  // `whereIntegerInRaw` — integer values inlined as literals rather than bound (`in (1, 2, 3)`).
  | { type: 'inRaw'; column: Column; values: (number | bigint)[]; not: boolean; boolean: Bool }
  | { type: 'null'; column: Column; not: boolean; boolean: Bool }
  | { type: 'between'; column: Column; from: Binding; to: Binding; not: boolean; boolean: Bool }
  | { type: 'column'; first: Column; operator: Operator; second: Column; boolean: Bool }
  | { type: 'nested'; wheres: WhereClause[]; boolean: Bool; not: boolean }
  | { type: 'raw'; sql: string; bindings: Binding[]; boolean: Bool }
  // `whereExists` / `whereNotExists` — an `exists (<select>)` against a sub-builder's spec.
  | { type: 'exists'; spec: QuerySpec; not: boolean; boolean: Bool }
  // `whereDate`/`whereDay`/`whereMonth`/`whereYear`/`whereTime` — compiled per dialect.
  | {
      type: 'date'
      part: DatePart
      column: Column
      operator: Operator
      value: string
      boolean: Bool
    }
  // `whereLike` — a LIKE with an explicit case-sensitivity flag (Laravel 11's `whereLike`).
  | {
      type: 'like'
      column: Column
      value: string
      caseSensitive: boolean
      not: boolean
      boolean: Bool
    }
  // `whereJsonContains` / `whereJsonDoesntContain` — per-dialect JSON containment.
  | { type: 'jsonContains'; column: string; value: unknown; not: boolean; boolean: Bool }
  // `whereJsonLength` — per-dialect JSON array length comparison.
  | { type: 'jsonLength'; column: string; operator: Operator; value: number; boolean: Bool }

export type JoinClause =
  // A plain equi-join on two columns.
  | {
      type: 'inner' | 'left' | 'right'
      table: string
      first: Column
      operator: Operator
      second: Column
    }
  // A `cross join` carries no on-clause.
  | { type: 'cross'; table: string }
  // `joinSub` / `leftJoinSub` — joining a subquery under an alias.
  | {
      type: 'sub'
      joinType: 'inner' | 'left'
      spec: QuerySpec
      as: string
      first: Column
      operator: Operator
      second: Column
    }

export type OrderClause =
  | { type: 'basic'; column: Column; direction: Direction }
  | { type: 'raw'; sql: string }

export interface Aggregate {
  fn: 'count' | 'sum' | 'avg' | 'min' | 'max'
  column: Column
}

/** A pessimistic row-lock requested on a `select` — the `lockForUpdate`/`sharedLock` flag. */
export type Lock = 'update' | 'shared'

/** A `union` / `unionAll` of another query, appended after the base select. */
export interface UnionClause {
  spec: QuerySpec
  all: boolean
}

export interface QuerySpec {
  table: string
  /** A subquery used as the `from` source (`fromSub`); when set it replaces `table` in the SQL. */
  fromSub: { spec: QuerySpec; as: string } | null
  columns: SelectColumn[]
  distinct: boolean
  joins: JoinClause[]
  wheres: WhereClause[]
  groups: Column[]
  havings: WhereClause[]
  orders: OrderClause[]
  limit: number | null
  offset: number | null
  aggregate: Aggregate | null
  unions: UnionClause[]
  lock: Lock | null
}

export function emptySpec(table: string): QuerySpec {
  return {
    table,
    fromSub: null,
    columns: [],
    distinct: false,
    joins: [],
    wheres: [],
    groups: [],
    havings: [],
    orders: [],
    limit: null,
    offset: null,
    aggregate: null,
    unions: [],
    lock: null,
  }
}
