/**
 * @plinthjs/database - connections, a fluent query builder, the SQL grammar, and a driver seam.
 *
 * The query builder and grammar are built from scratch, executing
 * through a `Driver`. The first driver is Node's built-in `node:sqlite` - zero native deps. See
 * the amendment in ADR-0002 for why this supersedes wrapping TypeORM.
 */
import { Connection } from './connection'
import { SqliteDriver } from './sqlite-driver'

import type { SqliteDriverOptions } from './sqlite-driver'

export const VERSION = '0.1.0'

/** Convenience: an in-memory (or file) SQLite-backed connection. */
export function sqliteConnection(options: SqliteDriverOptions = {}): Connection {
  return new Connection(new SqliteDriver(options))
}

export {
  type ConnectionSource,
  DatabaseCommand,
  databaseCommands,
  DbQueryCommand,
  DbShowCommand,
  DbTableCommand,
  DbWipeCommand,
  inspectCommands,
  type DatabaseCommandsOptions,
  DbSeedCommand,
  guessTable,
  MakeMigrationCommand,
  MakeSeederCommand,
  migrateCommands,
  seedCommands,
  MigrateCommand,
  MigrateFreshCommand,
  MigrateRefreshCommand,
  MigrateResetCommand,
  MigrateRollbackCommand,
  MigrateStatusCommand,
  MigrationCommand,
} from './commands'
export {
  Connection,
  type ConnectionOptions,
  type PretendedQuery,
  type QueryExecutedEvent,
  type TransactionsAware,
  causedByConcurrencyError,
} from './connection'
export type { Binding, Driver, ReservedDriver, Row, StatementResult } from './driver'
export { Expression, isExpression, raw } from './expression'
export { type CompiledQuery, Grammar, MySqlGrammar, PostgresGrammar } from './grammar'
export {
  type ColumnInfo,
  type ForeignKeyAction,
  type ForeignKeyInfo,
  type IndexInfo,
  SchemaInspector,
  type TableInfo,
  type ViewInfo,
} from './introspection'
export {
  type ConnectionConfig,
  type ConnectionFactory,
  createDatabaseManager,
  DatabaseManager,
  type DatabaseManagerConfig,
} from './manager'
export {
  type FreshOptions,
  loadMigrations,
  Migration,
  type MigrationEntry,
  type MigrationStatusEntry,
  MigrationsTableError,
  Migrator,
  type MigratorOptions,
  type PretendOption,
  type RefreshOptions,
  type ResetOptions,
  type RollbackOptions,
  type RunOptions,
} from './migrations'
export {
  Cursor,
  CursorPaginator,
  type CursorPaginatorJson,
  InvalidCursorError,
  LengthAwarePaginator,
  type LengthAwarePaginatorJson,
  MAX_PAGE,
  normalizePage,
  normalizePerPage,
  Paginator,
  type PaginatorJson,
  type PaginatorLink,
  type PaginatorOptions,
  type PaginatorQuery,
  paginate,
  simplePaginate,
} from './paginator'
export {
  MultipleRecordsFoundError,
  QueryBuilder,
  type QueryExecutor,
  RecordsNotFoundError,
  type SubQuery,
  type WhereCallback,
} from './query-builder'
export {
  type RunSeederOptions,
  Seeder,
  type SeederClass,
  type SeederRef,
  runSeeder,
  runSeeders,
} from './seeder'
export {
  Blueprint,
  ColumnDefinition,
  type ColumnParameters,
  type ColumnType,
  type DefaultValue,
  type ForeignAction,
  ForeignIdColumnDefinition,
  ForeignKeyBuilder,
  type ForeignKeyDefinition,
  type IndexDefinition,
  type IndexType,
  MariaDbSchemaGrammar,
  MySqlSchemaGrammar,
  PostgresSchemaGrammar,
  Schema,
  type SchemaCommand,
  SchemaGrammar,
  SqliteSchemaGrammar,
  SqlServerSchemaGrammar,
} from './schema'
export { SqliteDriver, type SqliteDriverOptions } from './sqlite-driver'
export {
  type Aggregate,
  type Bool,
  type Column,
  type DatePart,
  type Direction,
  emptySpec,
  type JoinClause,
  type Lock,
  type Operator,
  type OrderClause,
  type QuerySpec,
  type SelectColumn,
  type SubQueryColumn,
  type UnionClause,
  type WhereClause,
} from './types'
