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
}

/**
 * In-memory data source backed by plain arrays. Records every `select` in {@link queries} so
 * tests can assert that eager loading issues one query per relation (no N+1).
 */
export class ArrayDataSource implements DataSource {
  readonly queries: SelectQuery[] = []

  constructor(private readonly tables: Record<string, Row[]> = {}) {}

  async select(query: SelectQuery): Promise<Row[]> {
    this.queries.push({ table: query.table, constraints: query.constraints.map((c) => ({ ...c })) })
    const rows = this.tables[query.table] ?? []
    return rows
      .filter((row) => query.constraints.every((c) => matches(row, c)))
      .map((r) => ({ ...r }))
  }

  /** Number of queries issued so far — handy for N+1 assertions in tests. */
  get queryCount(): number {
    return this.queries.length
  }

  resetLog(): void {
    this.queries.length = 0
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
