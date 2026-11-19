/**
 * The data-source seam. Relations and the query builder talk to a `DataSource`, never to a
 * concrete database. The Tier-2 flagship swaps in a TypeORM-backed implementation; this
 * prototype ships an in-memory `ArrayDataSource` so the relationship API can be validated now.
 */

export type Row = Record<string, unknown>

export type Operator = '=' | '!=' | '<' | '<=' | '>' | '>='

export type Constraint =
  | { kind: 'where'; column: string; op: Operator; value: unknown }
  | { kind: 'whereIn'; column: string; values: unknown[] }
  /** `column is null` (or `is not null` when `not`); the soft-delete filter uses it. */
  | { kind: 'whereNull'; column: string; not?: boolean }

export interface SelectQuery {
  table: string
  constraints: Constraint[]
}

export interface DataSource {
  select(query: SelectQuery): Promise<Row[]>
  /** Insert one or more rows into `table` (relationship mutation writes pivot rows this way). */
  insert(table: string, rows: Row[]): Promise<void>
  /** Delete rows matching `query`; returns how many were removed (pivot detach/sync). */
  delete(query: SelectQuery): Promise<number>
  /**
   * Update rows matching `query` with `values`; returns how many changed. Optional: a source
   * without it makes `sync()` replace a changed pivot row (delete then insert) instead.
   */
  update?(query: SelectQuery, values: Row): Promise<number>
}

/** A recorded write, so tests can assert that `attach`/`sync` batch their pivot mutations. */
export type Write =
  | { kind: 'insert'; table: string; rows: Row[] }
  | { kind: 'delete'; query: SelectQuery }
  | { kind: 'update'; query: SelectQuery; values: Row }

/**
 * In-memory data source backed by plain arrays. Records every `select` in {@link queries} so
 * tests can assert that eager loading issues one query per relation (no N+1).
 */
export class ArrayDataSource implements DataSource {
  readonly queries: SelectQuery[] = []
  readonly writes: Write[] = []

  constructor(private readonly tables: Record<string, Row[]> = {}) {}

  async select(query: SelectQuery): Promise<Row[]> {
    this.queries.push({ table: query.table, constraints: query.constraints.map((c) => ({ ...c })) })
    const rows = this.tables[query.table] ?? []
    return rows
      .filter((row) => query.constraints.every((c) => matches(row, c)))
      .map((r) => ({ ...r }))
  }

  async insert(table: string, rows: Row[]): Promise<void> {
    this.writes.push({ kind: 'insert', table, rows: rows.map((r) => ({ ...r })) })
    const existing = this.tables[table] ?? []
    for (const row of rows) existing.push({ ...row })
    this.tables[table] = existing
  }

  async delete(query: SelectQuery): Promise<number> {
    this.writes.push({
      kind: 'delete',
      query: { table: query.table, constraints: query.constraints.map((c) => ({ ...c })) },
    })
    const rows = this.tables[query.table] ?? []
    const kept = rows.filter((row) => !query.constraints.every((c) => matches(row, c)))
    const removed = rows.length - kept.length
    this.tables[query.table] = kept
    return removed
  }

  async update(query: SelectQuery, values: Row): Promise<number> {
    this.writes.push({
      kind: 'update',
      query: { table: query.table, constraints: query.constraints.map((c) => ({ ...c })) },
      values: { ...values },
    })
    let changed = 0
    for (const row of this.tables[query.table] ?? []) {
      if (!query.constraints.every((c) => matches(row, c))) continue
      Object.assign(row, values)
      changed += 1
    }
    return changed
  }

  /** Number of queries issued so far - handy for N+1 assertions in tests. */
  get queryCount(): number {
    return this.queries.length
  }

  resetLog(): void {
    this.queries.length = 0
    this.writes.length = 0
  }
}

function matches(row: Row, constraint: Constraint): boolean {
  if (constraint.kind === 'whereIn') {
    return constraint.values.includes(row[constraint.column])
  }
  if (constraint.kind === 'whereNull') {
    const isNull = row[constraint.column] === null || row[constraint.column] === undefined
    return constraint.not === true ? !isNull : isNull
  }
  const left = row[constraint.column]
  const right = constraint.value
  switch (constraint.op) {
    case '=': {
      return left === right
    }
    case '!=': {
      return left !== right
    }
    case '<': {
      return (left as number) < (right as number)
    }
    case '<=': {
      return (left as number) <= (right as number)
    }
    case '>': {
      return (left as number) > (right as number)
    }
    case '>=': {
      return (left as number) >= (right as number)
    }
  }
}
