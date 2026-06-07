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

export type WhereClause =
  | { type: 'basic'; column: Column; operator: Operator; value: Binding; boolean: Bool }
  | { type: 'in'; column: Column; values: Binding[]; not: boolean; boolean: Bool }
  | { type: 'null'; column: Column; not: boolean; boolean: Bool }
  | { type: 'between'; column: Column; from: Binding; to: Binding; not: boolean; boolean: Bool }
  | { type: 'column'; first: Column; operator: Operator; second: Column; boolean: Bool }
  | { type: 'nested'; wheres: WhereClause[]; boolean: Bool }
  | { type: 'raw'; sql: string; bindings: Binding[]; boolean: Bool }

export interface JoinClause {
  type: 'inner' | 'left' | 'right'
  table: string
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
  columns: Column[]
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
