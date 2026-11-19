/**
 * Resolve the {@link DataSource} a model reads through. An explicit `Model.dataSource` always wins;
 * otherwise one is derived from `Model.connection`, so setting the connection alone is enough. Lives
 * in its own module (like `resolve-relation`) so `model.ts` and `relations.ts` can both use it
 * without an import cycle.
 */
import { ConnectionDataSource } from './connection-data-source'

import type { DataSource } from './data-source'
import type { Connection } from '@plinthjs/database'

/** One derived source per connection, so every model sharing a connection shares a source. */
const derived = new WeakMap<Connection, ConnectionDataSource>()

/**
 * The data source for `klass`: its explicit `dataSource`, else a {@link ConnectionDataSource} over
 * its `connection`.
 *
 * @throws when neither is configured, naming what to set.
 */
export function dataSourceFor(klass: {
  name: string
  dataSource: DataSource
  connection: Connection | undefined
}): DataSource {
  // `dataSource` is declared non-optional for ergonomic reads but is undefined until assigned.
  const explicit = klass.dataSource as DataSource | undefined
  if (explicit !== undefined) return explicit
  const connection = klass.connection
  if (connection !== undefined) {
    let source = derived.get(connection)
    if (source === undefined) {
      source = new ConnectionDataSource(connection)
      derived.set(connection, source)
    }
    return source
  }
  throw new Error(
    `Model [${klass.name}] has no data source. Set \`Model.connection\` to a @plinthjs/database ` +
      'Connection (a ConnectionDataSource is derived from it), or set `Model.dataSource` to a ' +
      'ConnectionDataSource or another DataSource.',
  )
}
