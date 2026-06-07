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
}

/** A recorded write, so tests can assert that `attach`/`sync` batch their pivot mutations. */
export type Write =
  | { kind: 'insert'; table: string; rows: Row[] }
  | { kind: 'delete'; query: SelectQuery }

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

  /** Number of queries issued so far — handy for N+1 assertions in tests. */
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
