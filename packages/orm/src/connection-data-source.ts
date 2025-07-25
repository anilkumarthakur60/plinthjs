/**
 * `ConnectionDataSource` — implements the ORM's {@link DataSource} seam on top of a
 * `@mason/database` {@link Connection}. This is where the relationship prototype (ADR-0003) stops
 * being a prototype: the same `with`/`load`/`related` API now executes real SQL through the
 * query builder, with the in-memory `ArrayDataSource` reserved for fast unit tests.
 */
import type { Binding, Connection } from '@mason/database'
import type { DataSource, Row, SelectQuery } from './data-source'

export class ConnectionDataSource implements DataSource {
  constructor(private readonly connection: Connection) {}

  async select(query: SelectQuery): Promise<Row[]> {
    let builder = this.connection.table(query.table)
    for (const constraint of query.constraints) {
      builder =
        constraint.kind === 'where'
          ? builder.where(constraint.column, constraint.op, constraint.value as Binding)
          : builder.whereIn(constraint.column, constraint.values as Binding[])
    }
    return (await builder.get()) as Row[]
  }
}
