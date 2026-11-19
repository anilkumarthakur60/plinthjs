/**
 * `ConnectionDataSource` - implements the ORM's {@link DataSource} seam on top of a
 * `@plinthjs/database` {@link Connection}. This is where the relationship prototype (ADR-0003) stops
 * being a prototype: the same `with`/`load`/`related` API now executes real SQL through the
 * query builder, with the in-memory `ArrayDataSource` reserved for fast unit tests.
 */
import type { DataSource, Row, SelectQuery } from './data-source'
import type { Binding, Connection } from '@plinthjs/database'

export class ConnectionDataSource implements DataSource {
  constructor(private readonly connection: Connection) {}

  async select(query: SelectQuery): Promise<Row[]> {
    return await this.constrain(query).get()
  }

  async insert(table: string, rows: Row[]): Promise<void> {
    if (rows.length === 0) return
    await this.connection.table(table).insert(rows)
  }

  async delete(query: SelectQuery): Promise<number> {
    return await this.constrain(query).delete()
  }

  async update(query: SelectQuery, values: Row): Promise<number> {
    return await this.constrain(query).update(values)
  }

  /** Apply a {@link SelectQuery}'s constraints to a fresh builder for `query.table`. */
  private constrain(query: SelectQuery): ReturnType<Connection['table']> {
    let builder = this.connection.table(query.table)
    for (const constraint of query.constraints) {
      if (constraint.kind === 'where') {
        builder = builder.where(constraint.column, constraint.op, constraint.value as Binding)
      } else if (constraint.kind === 'whereIn') {
        builder = builder.whereIn(constraint.column, constraint.values as Binding[])
      } else if (constraint.not === true) {
        builder = builder.whereNotNull(constraint.column)
      } else {
        builder = builder.whereNull(constraint.column)
      }
    }
    return builder
  }
}
