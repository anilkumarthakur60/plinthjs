/**
 * `SchemaInspector` — reads a live schema back (the `Illuminate\Database\Schema\Builder`
 * introspection surface: `hasTable`, `hasColumn`, `hasColumns`, `hasIndex`, `getTables`,
 * `getColumns`, `getIndexes`, `getForeignKeys`, `getViews`). One normalised result shape per
 * concept, across MySQL/MariaDB, Postgres, SQLite and SQL Server — a caller never branches on
 * dialect, even though the four engines expose wildly different catalogs (`information_schema`,
 * `pg_catalog`, SQLite's `PRAGMA`s, and SQL Server's `sys.*` views).
 */
import type { Driver, Row } from './driver'

/** A table (or table-like relation) the connection can see — the `getTables()` row shape. */
export interface TableInfo {
  name: string
  /** The schema/namespace the table lives in; `null` where the dialect has no such concept. */
  schema: string | null
  /** Size on disk in bytes, where the catalog reports it; `null` on SQLite. */
  size: number | null
  /** A table comment (MySQL/Postgres); `null` where unsupported or unset. */
  comment: string | null
}

/** A view — the `getViews()` row shape. */
export interface ViewInfo {
  name: string
  schema: string | null
  /** The view's defining `SELECT`, as the catalog stores it. */
  definition: string
}

/**
 * One or more schema/namespace names to narrow {@link SchemaInspector.getTables}/
 * {@link SchemaInspector.getViews} to (the `Builder::getTables($schema)`/`getViews($schema)`
 * equivalent). Omitting it keeps each method's existing "current schema/database" default
 * unchanged from before this filter existed.
 */
export type SchemaFilter = string | readonly string[]

/**
 * A schema/catalog the connection can see — the `getSchemas()` row shape (`Builder::getSchemas`).
 * Real on MySQL/MariaDB (a "schema" there is a database), Postgres and SQL Server; on SQLite it
 * lists the attached databases (`main`, `temp`, and anything `ATTACH`ed), which is the closest
 * analogous concept.
 */
export interface SchemaInfo {
  name: string
  /** SQLite's attached-database file path; `null` on every other dialect. */
  path: string | null
  /** Whether this is the connection's default/current schema. */
  default: boolean
}

/** A column — the `getColumns()` row shape. */
export interface ColumnInfo {
  name: string
  /** The dialect's native type text (e.g. `varchar(255)`, `INTEGER`, `character varying`). */
  type: string
  nullable: boolean
  /** The column's `DEFAULT`, as the raw SQL expression text the catalog stores; `null` for none. */
  default: string | null
  autoIncrement: boolean
  /** A column comment (MySQL/Postgres/SQL Server); `null` where unsupported or unset. */
  comment: string | null
}

/** A table-level index (including the primary key) — the `getIndexes()` row shape. */
export interface IndexInfo {
  name: string
  /** The indexed columns, in index order. */
  columns: string[]
  unique: boolean
  primary: boolean
}

/** The four referential actions every dialect here can express for `ON DELETE`/`ON UPDATE`. */
export type ForeignKeyAction = 'cascade' | 'restrict' | 'set null' | 'set default' | 'no action'

/** A foreign-key constraint — the `getForeignKeys()` row shape. */
export interface ForeignKeyInfo {
  /** The constraint's name; SQLite foreign keys are unnamed, so this is `null` there. */
  name: string | null
  columns: string[]
  foreignTable: string
  foreignColumns: string[]
  onDelete: ForeignKeyAction | null
  onUpdate: ForeignKeyAction | null
}

// --- Shared helpers --------------------------------------------------------------

/**
 * Stringify a raw driver value. Catalog rows are untyped (`unknown`), so this is the one place
 * that turns one into text: strings pass through untouched, anything else goes through `String()`.
 */
function toText(value: unknown): string {
  return typeof value === 'string' ? value : String(value)
}

function toNullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : toText(value)
}

function toNullableNumber(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value)
}

const FOREIGN_KEY_ACTIONS: ReadonlySet<string> = new Set([
  'cascade',
  'restrict',
  'set null',
  'set default',
  'no action',
])

/**
 * Normalise a dialect's human-readable referential-action text (MySQL/SQLite's `CASCADE`,
 * `SET NULL`, …; SQL Server's underscored `SET_NULL`, `NO_ACTION`) to a {@link ForeignKeyAction}.
 * Postgres alone reports single-letter codes and uses {@link foreignActionFromPostgresCode}.
 */
function normalizeForeignActionText(raw: unknown): ForeignKeyAction | null {
  if (raw === null || raw === undefined) return null
  const normalized = toText(raw).toLowerCase().replaceAll('_', ' ').trim()
  return FOREIGN_KEY_ACTIONS.has(normalized) ? (normalized as ForeignKeyAction) : null
}

/** Postgres' `pg_constraint.confupdtype`/`confdeltype` single-letter action codes. */
const POSTGRES_ACTION_CODES: Record<string, ForeignKeyAction> = {
  a: 'no action',
  r: 'restrict',
  c: 'cascade',
  n: 'set null',
  d: 'set default',
}

function foreignActionFromPostgresCode(raw: unknown): ForeignKeyAction | null {
  if (raw === null || raw === undefined) return null
  return POSTGRES_ACTION_CODES[toText(raw).toLowerCase()] ?? null
}

/** Whether two column lists name the same columns in the same order (`hasIndex`'s array form). */
function sameColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

// --- MySQL / MariaDB ---------------------------------------------------------------
// `Illuminate\Database\Schema\Grammars\MySqlGrammar::compileTables/compileColumns/…`. MySQL has no
// bind-parameter support in DDL/catalog queries in Laravel, but our `Driver` always takes bound
// parameters, so the table name is passed as a `?` binding rather than interpolated — the query
// text itself needs no `table` argument.

/**
 * Render an optional schema filter as a SQL predicate against `column` (mirrors Laravel's
 * `compileSchemaWhereClause`): one schema compiles to `column = '...'`, several to
 * `column in (...)`, and no schema falls back to whichever "current schema/database" predicate
 * `fallback` names — the dialect's original, unfiltered behaviour, kept byte-for-byte so a call
 * with no `schema` argument compiles the exact same SQL as before {@link SchemaInspector.getTables}/
 * {@link SchemaInspector.getViews} grew this parameter.
 */
function schemaWhereClause(
  schema: SchemaFilter | undefined,
  column: string,
  fallback: string,
): string {
  if (schema === undefined) return fallback
  const names = typeof schema === 'string' ? [schema] : schema
  if (names.length === 0) return fallback
  if (names.length === 1) return `${column} = ${quoteSchemaName(names[0]!)}`
  return `${column} in (${names.map((name) => quoteSchemaName(name)).join(', ')})`
}

/** Quote a schema/database name as a single-quoted SQL string literal. */
function quoteSchemaName(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

function mysqlTablesQuery(schema?: SchemaFilter): string {
  const where = schemaWhereClause(schema, 'table_schema', 'table_schema = database()')
  return (
    'select table_name as name, table_schema as `schema`, (data_length + index_length) as size, ' +
    "table_comment as comment from information_schema.tables where table_type in ('BASE TABLE', " +
    `'SYSTEM VERSIONED') and ${where} order by table_schema, table_name`
  )
}

function mysqlViewsQuery(schema?: SchemaFilter): string {
  const where = schemaWhereClause(schema, 'table_schema', 'table_schema = database()')
  return (
    'select table_name as name, table_schema as `schema`, view_definition as definition ' +
    `from information_schema.views where ${where} order by table_schema, table_name`
  )
}

/**
 * Every schema on the MySQL/MariaDB server (`Builder::getSchemas`'s `compileSchemas` equivalent).
 * MySQL/MariaDB conflate "schema" and "database" into one thing, so this is what other dialects'
 * connection-config-driven `getCurrentSchemaListing()`/`getCurrentSchemaName()` would need — but
 * MySQL/MariaDB have only ever had a single active database per connection, never a search order
 * across several, so — matching Laravel's own un-overridden base `Builder` — those two stay `null`
 * here (see {@link SchemaInspector.getCurrentSchemaName}); this query is only for listing.
 */
const mysqlSchemasQuery =
  'select schema_name as name, schema_name = database() as `default` from information_schema.schemata ' +
  "where schema_name not in ('information_schema', 'mysql', 'ndbinfo', 'performance_schema', 'sys') " +
  'order by schema_name'

const mysqlColumnsQuery =
  'select column_name as name, column_type as type, is_nullable as nullable, ' +
  'column_default as `default`, extra as extra, column_comment as comment ' +
  'from information_schema.columns where table_schema = database() and table_name = ? ' +
  'order by ordinal_position asc'

const mysqlIndexesQuery =
  'select index_name as name, group_concat(column_name order by seq_in_index) as columns, ' +
  'not non_unique as `unique` from information_schema.statistics ' +
  'where table_schema = database() and table_name = ? group by index_name, non_unique'

const mysqlForeignKeysQuery =
  'select kc.constraint_name as name, ' +
  'group_concat(kc.column_name order by kc.ordinal_position) as columns, ' +
  'kc.referenced_table_name as foreign_table, ' +
  'group_concat(kc.referenced_column_name order by kc.ordinal_position) as foreign_columns, ' +
  'rc.update_rule as on_update, rc.delete_rule as on_delete ' +
  'from information_schema.key_column_usage kc ' +
  'join information_schema.referential_constraints rc ' +
  'on kc.constraint_schema = rc.constraint_schema and kc.constraint_name = rc.constraint_name ' +
  'where kc.table_schema = database() and kc.table_name = ? and kc.referenced_table_name is not null ' +
  'group by kc.constraint_name, kc.referenced_table_name, rc.update_rule, rc.delete_rule'

function processMySqlColumns(rows: Row[]): ColumnInfo[] {
  return rows.map((row) => ({
    name: String(row['name']),
    type: String(row['type']),
    nullable: row['nullable'] === 'YES',
    default: toNullableString(row['default']),
    autoIncrement: String(row['extra']).includes('auto_increment'),
    // MySQL reports "no comment" as an empty string, not NULL; treat both as absent.
    comment: row['comment'] ? toText(row['comment']) : null,
  }))
}

function processMySqlIndexes(rows: Row[]): IndexInfo[] {
  return rows.map((row) => {
    const name = String(row['name']).toLowerCase()
    return {
      name,
      columns: row['columns'] ? toText(row['columns']).split(',') : [],
      unique: Number(row['unique']) === 1,
      primary: name === 'primary',
    }
  })
}

function processMySqlForeignKeys(rows: Row[]): ForeignKeyInfo[] {
  return rows.map((row) => ({
    name: String(row['name']),
    columns: String(row['columns']).split(','),
    foreignTable: String(row['foreign_table']),
    foreignColumns: String(row['foreign_columns']).split(','),
    onUpdate: normalizeForeignActionText(row['on_update']),
    onDelete: normalizeForeignActionText(row['on_delete']),
  }))
}

// --- Postgres ----------------------------------------------------------------------
// `Illuminate\Database\Schema\Grammars\PostgresGrammar::compileTables/compileColumns/…`.

function postgresTablesQuery(schema?: SchemaFilter): string {
  const where = schemaWhereClause(schema, 'n.nspname', 'n.nspname = current_schema()')
  return (
    'select c.relname as name, n.nspname as schema, pg_total_relation_size(c.oid) as size, ' +
    "obj_description(c.oid, 'pg_class') as comment from pg_class c, pg_namespace n " +
    `where c.relkind in ('r', 'p') and n.oid = c.relnamespace and ${where} ` +
    'order by n.nspname, c.relname'
  )
}

function postgresViewsQuery(schema?: SchemaFilter): string {
  const where = schemaWhereClause(schema, 'schemaname', 'schemaname = current_schema()')
  return (
    'select viewname as name, schemaname as schema, definition from pg_views ' +
    `where ${where} order by schemaname, viewname`
  )
}

/** Every non-system schema on this Postgres connection (`Builder::getSchemas`). */
const postgresSchemasQuery =
  'select nspname as name, nspname = current_schema() as "default" from pg_namespace where ' +
  String.raw`nspname <> 'information_schema' and nspname not like 'pg\_%' order by nspname`

const postgresColumnsQuery =
  'select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, ' +
  'not a.attnotnull as nullable, ' +
  '(select pg_get_expr(adbin, adrelid) from pg_attrdef ' +
  'where c.oid = pg_attrdef.adrelid and pg_attrdef.adnum = a.attnum) as default, ' +
  'a.attgenerated as generated, col_description(c.oid, a.attnum) as comment ' +
  'from pg_attribute a, pg_class c, pg_namespace n ' +
  'where c.relname = ? and n.nspname = current_schema() and a.attnum > 0 and a.attrelid = c.oid ' +
  'and n.oid = c.relnamespace order by a.attnum'

const postgresIndexesQuery =
  "select ic.relname as name, string_agg(a.attname, ',' order by indseq.ord) as columns, " +
  'i.indisunique as "unique", i.indisprimary as "primary" from pg_index i ' +
  'join pg_class tc on tc.oid = i.indrelid join pg_namespace tn on tn.oid = tc.relnamespace ' +
  'join pg_class ic on ic.oid = i.indexrelid ' +
  'join lateral unnest(i.indkey) with ordinality as indseq(num, ord) on true ' +
  'left join pg_attribute a on a.attrelid = i.indrelid and a.attnum = indseq.num ' +
  'where tc.relname = ? and tn.nspname = current_schema() ' +
  'group by ic.relname, i.indisunique, i.indisprimary'

const postgresForeignKeysQuery =
  'select c.conname as name, ' +
  "string_agg(la.attname, ',' order by conseq.ord) as columns, " +
  'fc.relname as foreign_table, ' +
  "string_agg(fa.attname, ',' order by conseq.ord) as foreign_columns, " +
  'c.confupdtype as on_update, c.confdeltype as on_delete from pg_constraint c ' +
  'join pg_class tc on c.conrelid = tc.oid join pg_namespace tn on tn.oid = tc.relnamespace ' +
  'join pg_class fc on c.confrelid = fc.oid ' +
  'join lateral unnest(c.conkey) with ordinality as conseq(num, ord) on true ' +
  'join pg_attribute la on la.attrelid = c.conrelid and la.attnum = conseq.num ' +
  'join pg_attribute fa on fa.attrelid = c.confrelid and fa.attnum = c.confkey[conseq.ord] ' +
  "where c.contype = 'f' and tc.relname = ? and tn.nspname = current_schema() " +
  'group by c.conname, fc.relname, c.confupdtype, c.confdeltype'

function processPostgresColumns(rows: Row[]): ColumnInfo[] {
  return rows.map((row) => {
    // Postgres has no dedicated identity flag here; a `nextval(...)` default is how a
    // `serial`/`bigserial`/`GENERATED ... AS IDENTITY` column's auto-increment shows up.
    const rawDefault = row['default']
    const isGenerated = Boolean(row['generated'])
    const autoIncrement = typeof rawDefault === 'string' && rawDefault.startsWith('nextval(')
    return {
      name: String(row['name']),
      type: String(row['type']),
      nullable: Boolean(row['nullable']),
      default: isGenerated ? null : toNullableString(rawDefault),
      autoIncrement,
      comment: toNullableString(row['comment']),
    }
  })
}

function processPostgresIndexes(rows: Row[]): IndexInfo[] {
  return rows.map((row) => ({
    name: String(row['name']).toLowerCase(),
    columns: row['columns'] ? toText(row['columns']).split(',') : [],
    unique: Boolean(row['unique']),
    primary: Boolean(row['primary']),
  }))
}

function processPostgresForeignKeys(rows: Row[]): ForeignKeyInfo[] {
  return rows.map((row) => ({
    name: String(row['name']),
    columns: String(row['columns']).split(','),
    foreignTable: String(row['foreign_table']),
    foreignColumns: String(row['foreign_columns']).split(','),
    onUpdate: foreignActionFromPostgresCode(row['on_update']),
    onDelete: foreignActionFromPostgresCode(row['on_delete']),
  }))
}

// --- SQL Server --------------------------------------------------------------------
// `Illuminate\Database\Schema\Grammars\SqlServerGrammar::compileTables/compileColumns/…`.

function sqlServerTablesQuery(schema?: SchemaFilter): string {
  const filter = schemaWhereClause(schema, 'schema_name(t.schema_id)', '')
  const clause = filter ? ` and ${filter}` : ''
  return (
    'select t.name as name, schema_name(t.schema_id) as [schema], ' +
    'sum(u.total_pages) * 8 * 1024 as size from sys.tables as t ' +
    'join sys.partitions as p on p.object_id = t.object_id ' +
    'join sys.allocation_units as u on u.container_id = p.hobt_id ' +
    `where t.is_ms_shipped = 0 and t.name <> 'sysdiagrams'${clause} ` +
    'group by t.name, t.schema_id order by [schema], t.name'
  )
}

function sqlServerViewsQuery(schema?: SchemaFilter): string {
  const filter = schemaWhereClause(schema, 'schema_name(v.schema_id)', '')
  const clause = filter ? ` and ${filter}` : ''
  return (
    'select v.name as name, schema_name(v.schema_id) as [schema], m.definition as definition ' +
    'from sys.views as v inner join sys.sql_modules as m on v.object_id = m.object_id ' +
    `where v.is_ms_shipped = 0${clause} order by [schema], v.name`
  )
}

/** Every schema on this SQL Server connection (`Builder::getSchemas`). */
const sqlServerSchemasQuery =
  'select name, iif(schema_id = schema_id(), 1, 0) as [default] from sys.schemas ' +
  "where name not in ('information_schema', 'sys') and name not like 'db[_]%' order by name"

const sqlServerColumnsQuery =
  'select col.name as name, type.name as type_name, col.max_length as length, ' +
  'col.is_nullable as nullable, def.definition as [default], ' +
  'col.is_identity as autoincrement, ' +
  'cast(prop.value as nvarchar(max)) as comment from sys.columns as col ' +
  'join sys.types as type on col.user_type_id = type.user_type_id ' +
  'join sys.objects as obj on col.object_id = obj.object_id ' +
  'join sys.schemas as scm on obj.schema_id = scm.schema_id ' +
  'left join sys.default_constraints def on col.default_object_id = def.object_id ' +
  'and col.object_id = def.parent_object_id ' +
  'left join sys.extended_properties as prop on obj.object_id = prop.major_id ' +
  "and col.column_id = prop.minor_id and prop.name = 'MS_Description' " +
  "where obj.type in ('U', 'V') and obj.name = ? and scm.name = schema_name() " +
  'order by col.column_id'

const sqlServerIndexesQuery =
  "select idx.name as name, string_agg(col.name, ',') within group (order by idxcol.key_ordinal) " +
  'as columns, idx.is_unique as [unique], idx.is_primary_key as [primary] ' +
  'from sys.indexes as idx join sys.tables as tbl on idx.object_id = tbl.object_id ' +
  'join sys.schemas as scm on tbl.schema_id = scm.schema_id ' +
  'join sys.index_columns as idxcol on idx.object_id = idxcol.object_id ' +
  'and idx.index_id = idxcol.index_id ' +
  'join sys.columns as col on idxcol.object_id = col.object_id ' +
  'and idxcol.column_id = col.column_id ' +
  'where tbl.name = ? and scm.name = schema_name() ' +
  'group by idx.name, idx.is_unique, idx.is_primary_key'

const sqlServerForeignKeysQuery =
  "select fk.name as name, string_agg(lc.name, ',') within group " +
  '(order by fkc.constraint_column_id) as columns, ft.name as foreign_table, ' +
  "string_agg(fc.name, ',') within group (order by fkc.constraint_column_id) as foreign_columns, " +
  'fk.update_referential_action_desc as on_update, ' +
  'fk.delete_referential_action_desc as on_delete from sys.foreign_keys as fk ' +
  'join sys.foreign_key_columns as fkc on fkc.constraint_object_id = fk.object_id ' +
  'join sys.tables as lt on lt.object_id = fk.parent_object_id ' +
  'join sys.schemas as ls on lt.schema_id = ls.schema_id ' +
  'join sys.columns as lc on fkc.parent_object_id = lc.object_id ' +
  'and fkc.parent_column_id = lc.column_id ' +
  'join sys.tables as ft on ft.object_id = fk.referenced_object_id ' +
  'join sys.columns as fc on fkc.referenced_object_id = fc.object_id ' +
  'and fkc.referenced_column_id = fc.column_id ' +
  'where lt.name = ? and ls.name = schema_name() ' +
  'group by fk.name, ft.name, fk.update_referential_action_desc, fk.delete_referential_action_desc'

function processSqlServerColumns(rows: Row[]): ColumnInfo[] {
  return rows.map((row) => {
    const typeName = String(row['type_name'])
    const length = Number(row['length'])
    // `nvarchar`/`varchar`/`char` report a meaningful length; other types' `max_length` is a
    // storage size, not a display width, so it is left off the rendered type for those.
    const sized = ['varchar', 'nvarchar', 'char', 'nchar'].includes(typeName)
    return {
      name: String(row['name']),
      type: sized ? `${typeName}(${String(length)})` : typeName,
      nullable: Boolean(row['nullable']),
      default: toNullableString(row['default']),
      autoIncrement: Boolean(row['autoincrement']),
      comment: toNullableString(row['comment']),
    }
  })
}

function processSqlServerIndexes(rows: Row[]): IndexInfo[] {
  return rows.map((row) => ({
    name: String(row['name']).toLowerCase(),
    columns: row['columns'] ? toText(row['columns']).split(',') : [],
    unique: Boolean(row['unique']),
    primary: Boolean(row['primary']),
  }))
}

function processSqlServerForeignKeys(rows: Row[]): ForeignKeyInfo[] {
  return rows.map((row) => ({
    name: String(row['name']),
    columns: String(row['columns']).split(','),
    foreignTable: String(row['foreign_table']),
    foreignColumns: String(row['foreign_columns']).split(','),
    onUpdate: normalizeForeignActionText(row['on_update']),
    onDelete: normalizeForeignActionText(row['on_delete']),
  }))
}

/** `name`/`schema`/`size`/`comment` are aliased identically by every non-SQLite query above. */
function processTables(rows: Row[]): TableInfo[] {
  return rows.map((row) => ({
    name: String(row['name']),
    schema: toNullableString(row['schema']),
    size: toNullableNumber(row['size']),
    comment: toNullableString(row['comment']),
  }))
}

/** `name`/`schema`/`definition` are aliased identically by every non-SQLite view query above. */
function processViews(rows: Row[]): ViewInfo[] {
  return rows.map((row) => ({
    name: String(row['name']),
    schema: toNullableString(row['schema']),
    definition: String(row['definition']),
  }))
}

/**
 * `name`/`default` are aliased identically by every non-SQLite `getSchemas()` query above; `path`
 * is SQLite-only (see {@link sqliteSchemas}), so it is always `null` here.
 */
function processSchemas(rows: Row[]): SchemaInfo[] {
  return rows.map((row) => ({
    name: String(row['name']),
    path: null,
    default: Boolean(row['default']),
  }))
}

/**
 * The catalog queries and row processors for one non-SQLite dialect. `tablesQuery`/`viewsQuery`
 * are functions (rather than the fixed strings the columns/indexes/foreign-keys queries still
 * are) because {@link SchemaInspector.getTables}/{@link SchemaInspector.getViews} can narrow them
 * to an explicit `schema` — see {@link schemaWhereClause}.
 */
interface DialectIntrospection {
  tablesQuery: (schema?: SchemaFilter) => string
  viewsQuery: (schema?: SchemaFilter) => string
  columnsQuery: string
  indexesQuery: string
  foreignKeysQuery: string
  schemasQuery: string
  processColumns: (rows: Row[]) => ColumnInfo[]
  processIndexes: (rows: Row[]) => IndexInfo[]
  processForeignKeys: (rows: Row[]) => ForeignKeyInfo[]
}

const mysqlIntrospection: DialectIntrospection = {
  tablesQuery: mysqlTablesQuery,
  viewsQuery: mysqlViewsQuery,
  columnsQuery: mysqlColumnsQuery,
  indexesQuery: mysqlIndexesQuery,
  foreignKeysQuery: mysqlForeignKeysQuery,
  schemasQuery: mysqlSchemasQuery,
  processColumns: processMySqlColumns,
  processIndexes: processMySqlIndexes,
  processForeignKeys: processMySqlForeignKeys,
}

const postgresIntrospection: DialectIntrospection = {
  tablesQuery: postgresTablesQuery,
  viewsQuery: postgresViewsQuery,
  columnsQuery: postgresColumnsQuery,
  indexesQuery: postgresIndexesQuery,
  foreignKeysQuery: postgresForeignKeysQuery,
  schemasQuery: postgresSchemasQuery,
  processColumns: processPostgresColumns,
  processIndexes: processPostgresIndexes,
  processForeignKeys: processPostgresForeignKeys,
}

const sqlServerIntrospection: DialectIntrospection = {
  tablesQuery: sqlServerTablesQuery,
  viewsQuery: sqlServerViewsQuery,
  columnsQuery: sqlServerColumnsQuery,
  indexesQuery: sqlServerIndexesQuery,
  foreignKeysQuery: sqlServerForeignKeysQuery,
  schemasQuery: sqlServerSchemasQuery,
  processColumns: processSqlServerColumns,
  processIndexes: processSqlServerIndexes,
  processForeignKeys: processSqlServerForeignKeys,
}

/** Introspection dialects keyed by {@link Driver.dialect}; MariaDB reuses the MySQL queries. */
const introspections: Record<string, DialectIntrospection> = {
  mysql: mysqlIntrospection,
  mariadb: mysqlIntrospection,
  pgsql: postgresIntrospection,
  sqlsrv: sqlServerIntrospection,
}

// --- SQLite --------------------------------------------------------------------------
// `Illuminate\Database\Schema\Grammars\SQLiteGrammar::compileTables/compileColumns/…`, but using
// the classic scalar `PRAGMA table_info` / `index_list` / `index_info` / `foreign_key_list` forms
// (rather than Laravel's newer `pragma_table_xinfo(...)`-as-table-valued-function queries, which
// recent SQLite builds require and `node:sqlite` may not ship) — one round trip per table, plus
// one per index, since these classic PRAGMAs report an index's columns and a table's separately.

/** Quote a name as a PRAGMA argument (SQLite accepts a quoted string in place of a bare name). */
function quotePragmaArgument(name: string): string {
  return `'${name.replaceAll("'", "''")}'`
}

/**
 * SQLite has no server-wide catalog the way MySQL/Postgres/SQL Server do — a second "schema" here
 * means another database file the caller has already `ATTACH`ed under an alias (real SQLite; this
 * port does not manage attachments itself, only reads them back). A given alias qualifies the
 * `sqlite_master` lookup as `"alias".sqlite_master`; omitting `schema` stays on `main` exactly as
 * before this qualifier existed (`qualifier` is `''`, so the compiled query is byte-for-byte
 * unchanged). An array is rejected — unlike the `in (...)` form MySQL/Postgres/SQL Server support,
 * SQLite has no single query that unions several attached databases' catalogs together.
 */
function sqliteSchemaQualifier(schema: SchemaFilter | undefined): string {
  if (schema === undefined) return ''
  if (typeof schema !== 'string') {
    throw new TypeError(
      'SQLite can only be queried one attached schema at a time (via ATTACH DATABASE); pass a single alias string, not an array.',
    )
  }
  return `"${schema.replaceAll('"', '""')}".`
}

async function sqliteTables(driver: Driver, schema?: SchemaFilter): Promise<TableInfo[]> {
  const qualifier = sqliteSchemaQualifier(schema)
  const rows = await driver.select(
    String.raw`select "name" from ${qualifier}"sqlite_master" where "type" = 'table' and "name" not like 'sqlite\_%' escape '\' order by "name"`,
    [],
  )
  return rows.map((row) => ({
    name: String(row['name']),
    schema: typeof schema === 'string' ? schema : null,
    size: null,
    comment: null,
  }))
}

async function sqliteViews(driver: Driver, schema?: SchemaFilter): Promise<ViewInfo[]> {
  const qualifier = sqliteSchemaQualifier(schema)
  const rows = await driver.select(
    `select "name", "sql" from ${qualifier}"sqlite_master" where "type" = 'view' order by "name"`,
    [],
  )
  return rows.map((row) => ({
    name: String(row['name']),
    schema: typeof schema === 'string' ? schema : null,
    definition: toNullableString(row['sql']) ?? '',
  }))
}

/**
 * The attached databases on this SQLite connection — `main`, `temp`, and anything the caller has
 * `ATTACH`ed (the `getSchemas()` equivalent; SQLite has no `compileSchemas()` override to port
 * from here since Laravel's own targets the newer `pragma_database_list` table-valued form — see
 * the file-level comment on why this port uses the classic scalar `PRAGMA` instead).
 */
async function sqliteSchemas(driver: Driver): Promise<SchemaInfo[]> {
  const rows = await driver.select('PRAGMA database_list', [])
  return rows.map((row) => {
    const file = row['file']
    return {
      name: String(row['name']),
      path: typeof file === 'string' && file.length > 0 ? file : null,
      default: String(row['name']) === 'main',
    }
  })
}

async function sqliteColumns(driver: Driver, table: string): Promise<ColumnInfo[]> {
  const rows = await driver.select(`PRAGMA table_info(${quotePragmaArgument(table)})`, [])
  // An `INTEGER PRIMARY KEY` column is SQLite's rowid alias and auto-increments implicitly; that is
  // only true for a *single*-column integer primary key, never a composite one.
  const singleIntegerPrimaryKey = rows.filter((row) => Number(row['pk']) > 0).length === 1
  return rows.map((row) => {
    const type = String(row['type'])
    return {
      name: String(row['name']),
      type,
      nullable: Number(row['notnull']) === 0,
      default: toNullableString(row['dflt_value']),
      autoIncrement:
        singleIntegerPrimaryKey && Number(row['pk']) > 0 && type.toUpperCase() === 'INTEGER',
      comment: null,
    }
  })
}

async function sqliteIndexes(driver: Driver, table: string): Promise<IndexInfo[]> {
  const columns = await driver.select(`PRAGMA table_info(${quotePragmaArgument(table)})`, [])
  const primaryKeyRows = columns.filter((row) => Number(row['pk']) > 0)
  primaryKeyRows.sort((a, b) => Number(a['pk']) - Number(b['pk']))
  const primaryKeyColumns = primaryKeyRows.map((row) => String(row['name']))

  const indexes: IndexInfo[] = []
  if (primaryKeyColumns.length > 0) {
    indexes.push({ name: 'primary', columns: primaryKeyColumns, unique: true, primary: true })
  }

  const indexList = await driver.select(`PRAGMA index_list(${quotePragmaArgument(table)})`, [])
  for (const entry of indexList) {
    const name = String(entry['name'])
    const info = await driver.select(`PRAGMA index_info(${quotePragmaArgument(name)})`, [])
    const orderedInfo = [...info]
    orderedInfo.sort((a, b) => Number(a['seqno']) - Number(b['seqno']))
    const indexColumns = orderedInfo.map((row) => String(row['name']))
    indexes.push({
      name: name.toLowerCase(),
      columns: indexColumns,
      unique: Number(entry['unique']) === 1,
      // `index_list`'s `origin` is `'pk'` for the auto-index backing a table-constraint primary
      // key (as opposed to a single-column `INTEGER PRIMARY KEY` rowid alias, which has no index).
      primary: entry['origin'] === 'pk',
    })
  }

  // A table-constraint composite primary key surfaces twice: once synthesized above from
  // `table_info`, once as its `origin = 'pk'` auto-index. Laravel's `SQLiteProcessor` resolves the
  // duplicate by dropping the synthesized `primary` row whenever more than one row claims to be
  // the primary key; ported as-is here.
  const primaryCount = indexes.filter((index) => index.primary).length
  return primaryCount > 1 ? indexes.filter((index) => index.name !== 'primary') : indexes
}

async function sqliteForeignKeys(driver: Driver, table: string): Promise<ForeignKeyInfo[]> {
  const rows = await driver.select(`PRAGMA foreign_key_list(${quotePragmaArgument(table)})`, [])
  const byId = new Map<number, Row[]>()
  for (const row of rows) {
    const id = Number(row['id'])
    const group = byId.get(id)
    if (group) group.push(row)
    else byId.set(id, [row])
  }
  return [...byId.values()].map((group) => {
    const ordered = [...group]
    ordered.sort((a, b) => Number(a['seq']) - Number(b['seq']))
    // Every group came from a real `foreign_key_list` row, so it is never empty.
    const first = ordered[0]!
    return {
      name: null,
      columns: ordered.map((row) => String(row['from'])),
      foreignTable: String(first['table']),
      foreignColumns: ordered.map((row) => String(row['to'])),
      onUpdate: normalizeForeignActionText(first['on_update']),
      onDelete: normalizeForeignActionText(first['on_delete']),
    }
  })
}

// --- The facade ------------------------------------------------------------------------

/**
 * `SchemaInspector` — the `Illuminate\Database\Schema\Builder` introspection methods, bound to a
 * {@link Driver} and dispatching on its {@link Driver.dialect}. Read-only: it never issues DDL.
 */
export class SchemaInspector {
  constructor(private readonly driver: Driver) {}

  /**
   * The tables visible on this connection, optionally narrowed to one or more schemas (the
   * `Builder::getTables($schema)` equivalent). Omitting `schema` keeps each dialect's original
   * "current schema/database" default, unchanged from before this parameter existed.
   */
  async getTables(schema?: SchemaFilter): Promise<TableInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteTables(this.driver, schema)
    return processTables(await this.driver.select(dialect.tablesQuery(schema), []))
  }

  /** The views visible on this connection, optionally narrowed to one or more schemas (the `Builder::getViews($schema)` equivalent). */
  async getViews(schema?: SchemaFilter): Promise<ViewInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteViews(this.driver, schema)
    return processViews(await this.driver.select(dialect.viewsQuery(schema), []))
  }

  /**
   * Every schema/catalog visible on this connection (the `Builder::getSchemas` equivalent) —
   * real on MySQL/MariaDB (where it lists sibling databases), Postgres and SQL Server; on SQLite
   * it lists the attached databases (see {@link sqliteSchemas}).
   */
  async getSchemas(): Promise<SchemaInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteSchemas(this.driver)
    return processSchemas(await this.driver.select(dialect.schemasQuery, []))
  }

  /**
   * The connection's default schema (the `Builder::getCurrentSchemaName` equivalent) — real on
   * Postgres (`current_schema()`, the first entry of {@link getCurrentSchemaListing}'s search
   * path) and SQL Server (whichever {@link getSchemas} row reports `default: true`); `null` on
   * MySQL/MariaDB/SQLite, matching Laravel's own un-overridden base `Builder` (MySQL/MariaDB
   * conflate "schema" and "database" into the single active one already named by the connection,
   * with no separate concept to report here; SQLite has no server-wide catalog at all).
   */
  async getCurrentSchemaName(): Promise<string | null> {
    if (this.driver.dialect === 'pgsql') {
      const listing = await this.getCurrentSchemaListing()
      return listing?.[0] ?? null
    }
    if (this.driver.dialect === 'sqlsrv') {
      const schemas = await this.getSchemas()
      return schemas.find((schema) => schema.default)?.name ?? null
    }
    return null
  }

  /**
   * The connection's schema search order (the `Builder::getCurrentSchemaListing` equivalent) —
   * only Postgres has one (`search_path`); every other dialect resolves to at most a single
   * current schema/database (see {@link getCurrentSchemaName}), so this is `null` there, matching
   * Laravel's own base `Builder` (only `PostgresBuilder` overrides it). `$user` in `search_path`
   * is resolved with a second `current_user` query rather than left as the literal string, since
   * this port has no connection config to read a configured username from the way Laravel's
   * `PostgresBuilder` does.
   */
  async getCurrentSchemaListing(): Promise<string[] | null> {
    if (this.driver.dialect !== 'pgsql') return null
    const rows = await this.driver.select('show search_path', [])
    const names = toText(rows[0]?.['search_path'] ?? '')
      .split(',')
      .map((part) => part.trim().replace(/^"(.*)"$/, '$1'))
    if (!names.includes('$user')) return names
    const userRows = await this.driver.select('select current_user as name', [])
    const username = toText(userRows[0]?.['name'] ?? '')
    return names.map((name) => (name === '$user' ? username : name))
  }

  /** The columns on `table` (the `Builder::getColumns` equivalent). */
  async getColumns(table: string): Promise<ColumnInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteColumns(this.driver, table)
    return dialect.processColumns(await this.driver.select(dialect.columnsQuery, [table]))
  }

  /** The indexes on `table`, including its primary key (the `Builder::getIndexes` equivalent). */
  async getIndexes(table: string): Promise<IndexInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteIndexes(this.driver, table)
    return dialect.processIndexes(await this.driver.select(dialect.indexesQuery, [table]))
  }

  /** The foreign keys declared on `table` (the `Builder::getForeignKeys` equivalent). */
  async getForeignKeys(table: string): Promise<ForeignKeyInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteForeignKeys(this.driver, table)
    return dialect.processForeignKeys(await this.driver.select(dialect.foreignKeysQuery, [table]))
  }

  /** Whether `table` exists, case-insensitively (the `Builder::hasTable` equivalent). */
  async hasTable(table: string): Promise<boolean> {
    const needle = table.toLowerCase()
    const tables = await this.getTables()
    return tables.some((value) => value.name.toLowerCase() === needle)
  }

  /** Whether `table` has a `column`, case-insensitively (the `Builder::hasColumn` equivalent). */
  async hasColumn(table: string, column: string): Promise<boolean> {
    return this.hasColumns(table, [column])
  }

  /** Whether `table` has every one of `columns` (the `Builder::hasColumns` equivalent). */
  async hasColumns(table: string, columns: readonly string[]): Promise<boolean> {
    const tableColumns = await this.getColumns(table)
    const existing = new Set(tableColumns.map((c) => c.name.toLowerCase()))
    return columns.every((column) => existing.has(column.toLowerCase()))
  }

  /**
   * Whether `table` has an index matching `index` — either its name, or (given an array) exactly
   * its columns in order — the `Builder::hasIndex` equivalent. `type` narrows the match to the
   * primary key or a unique index; Laravel also matches an index-kind string (e.g. `'btree'`),
   * which the normalised {@link IndexInfo} shape here does not carry.
   */
  async hasIndex(
    table: string,
    index: string | readonly string[],
    type?: 'primary' | 'unique',
  ): Promise<boolean> {
    const indexes = await this.getIndexes(table)
    return indexes.some((value) => {
      const typeMatches =
        type === undefined ||
        (type === 'primary' && value.primary) ||
        (type === 'unique' && value.unique)
      const nameMatches =
        typeof index === 'string' ? value.name === index : sameColumns(value.columns, index)
      return typeMatches && nameMatches
    })
  }

  /**
   * The non-SQLite dialect's catalog queries, or `null` for SQLite and any unrecognised dialect —
   * both fall back to the PRAGMA-based path, the same "default to SQLite" convention `schema.ts`'s
   * own dialect map uses.
   */
  private dialectIntrospection(): DialectIntrospection | null {
    if (this.driver.dialect === 'sqlite') return null
    return introspections[this.driver.dialect] ?? null
  }

  // --- The remaining `Builder` read-back helpers ---------------------------------
  // These all reuse getViews()/getColumns()/getIndexes() above rather than issuing their own
  // catalog queries — the point of normalising those three in the first place.

  /** Whether `view` exists, case-insensitively (the `Builder::hasView` equivalent). */
  async hasView(view: string): Promise<boolean> {
    const needle = view.toLowerCase()
    const views = await this.getViews()
    return views.some((value) => value.name.toLowerCase() === needle)
  }

  /** The column names on `table`, in declaration order (the `Builder::getColumnListing` equivalent). */
  async getColumnListing(table: string): Promise<string[]> {
    const columns = await this.getColumns(table)
    return columns.map((column) => column.name)
  }

  /**
   * The dialect's native type text for `column` on `table` (the `Builder::getColumnType`
   * equivalent, `$fullDefinition = true` form — this port's {@link ColumnInfo.type} only ever
   * carries the full native type text, so there is no separate short "type name" to return).
   *
   * @throws if `table` has no column named `column` (case-insensitive), matching Laravel.
   */
  async getColumnType(table: string, column: string): Promise<string> {
    const needle = column.toLowerCase()
    const columns = await this.getColumns(table)
    const found = columns.find((c) => c.name.toLowerCase() === needle)
    if (!found) {
      throw new Error(`There is no column with name '${column}' on table '${table}'.`)
    }
    return found.type
  }

  /** The index names on `table`, including its primary key (the `Builder::getIndexListing` equivalent). */
  async getIndexListing(table: string): Promise<string[]> {
    const indexes = await this.getIndexes(table)
    return indexes.map((index) => index.name)
  }
}
