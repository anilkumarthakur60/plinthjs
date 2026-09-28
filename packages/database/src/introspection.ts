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

function toNullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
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
  const normalized = String(raw).toLowerCase().replaceAll('_', ' ').trim()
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
  return POSTGRES_ACTION_CODES[String(raw).toLowerCase()] ?? null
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

const mysqlTablesQuery =
  'select table_name as name, table_schema as `schema`, (data_length + index_length) as size, ' +
  "table_comment as comment from information_schema.tables where table_type in ('BASE TABLE', " +
  "'SYSTEM VERSIONED') and table_schema = database() order by table_schema, table_name"

const mysqlViewsQuery =
  'select table_name as name, table_schema as `schema`, view_definition as definition ' +
  'from information_schema.views where table_schema = database() order by table_schema, table_name'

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
    comment: row['comment'] ? String(row['comment']) : null,
  }))
}

function processMySqlIndexes(rows: Row[]): IndexInfo[] {
  return rows.map((row) => {
    const name = String(row['name']).toLowerCase()
    return {
      name,
      columns: row['columns'] ? String(row['columns']).split(',') : [],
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

const postgresTablesQuery =
  'select c.relname as name, n.nspname as schema, pg_total_relation_size(c.oid) as size, ' +
  "obj_description(c.oid, 'pg_class') as comment from pg_class c, pg_namespace n " +
  "where c.relkind in ('r', 'p') and n.oid = c.relnamespace and n.nspname = current_schema() " +
  'order by n.nspname, c.relname'

const postgresViewsQuery =
  'select viewname as name, schemaname as schema, definition from pg_views ' +
  'where schemaname = current_schema() order by schemaname, viewname'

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
    columns: row['columns'] ? String(row['columns']).split(',') : [],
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

const sqlServerTablesQuery =
  'select t.name as name, schema_name(t.schema_id) as [schema], ' +
  'sum(u.total_pages) * 8 * 1024 as size from sys.tables as t ' +
  'join sys.partitions as p on p.object_id = t.object_id ' +
  'join sys.allocation_units as u on u.container_id = p.hobt_id ' +
  "where t.is_ms_shipped = 0 and t.name <> 'sysdiagrams' " +
  'group by t.name, t.schema_id order by [schema], t.name'

const sqlServerViewsQuery =
  'select v.name as name, schema_name(v.schema_id) as [schema], m.definition as definition ' +
  'from sys.views as v inner join sys.sql_modules as m on v.object_id = m.object_id ' +
  'where v.is_ms_shipped = 0 order by [schema], v.name'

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
    columns: row['columns'] ? String(row['columns']).split(',') : [],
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

/** The catalog queries and row processors for one non-SQLite dialect. */
interface DialectIntrospection {
  tablesQuery: string
  viewsQuery: string
  columnsQuery: string
  indexesQuery: string
  foreignKeysQuery: string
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

async function sqliteTables(driver: Driver): Promise<TableInfo[]> {
  const rows = await driver.select(
    `select "name" from "sqlite_master" where "type" = 'table' and "name" not like 'sqlite\\_%' escape '\\' order by "name"`,
    [],
  )
  return rows.map((row) => ({ name: String(row['name']), schema: null, size: null, comment: null }))
}

async function sqliteViews(driver: Driver): Promise<ViewInfo[]> {
  const rows = await driver.select(
    `select "name", "sql" from "sqlite_master" where "type" = 'view' order by "name"`,
    [],
  )
  return rows.map((row) => ({
    name: String(row['name']),
    schema: null,
    definition: toNullableString(row['sql']) ?? '',
  }))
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
  const primaryKeyColumns = columns
    .filter((row) => Number(row['pk']) > 0)
    .sort((a, b) => Number(a['pk']) - Number(b['pk']))
    .map((row) => String(row['name']))

  const indexes: IndexInfo[] = []
  if (primaryKeyColumns.length > 0) {
    indexes.push({ name: 'primary', columns: primaryKeyColumns, unique: true, primary: true })
  }

  const indexList = await driver.select(`PRAGMA index_list(${quotePragmaArgument(table)})`, [])
  for (const entry of indexList) {
    const name = String(entry['name'])
    const info = await driver.select(`PRAGMA index_info(${quotePragmaArgument(name)})`, [])
    const indexColumns = [...info]
      .sort((a, b) => Number(a['seqno']) - Number(b['seqno']))
      .map((row) => String(row['name']))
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
    const ordered = [...group].sort((a, b) => Number(a['seq']) - Number(b['seq']))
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

  /** The tables visible on this connection (the `Builder::getTables` equivalent). */
  async getTables(): Promise<TableInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteTables(this.driver)
    return processTables(await this.driver.select(dialect.tablesQuery, []))
  }

  /** The views visible on this connection (the `Builder::getViews` equivalent). */
  async getViews(): Promise<ViewInfo[]> {
    const dialect = this.dialectIntrospection()
    if (dialect === null) return sqliteViews(this.driver)
    return processViews(await this.driver.select(dialect.viewsQuery, []))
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
    return (await this.getTables()).some((value) => value.name.toLowerCase() === needle)
  }

  /** Whether `table` has a `column`, case-insensitively (the `Builder::hasColumn` equivalent). */
  async hasColumn(table: string, column: string): Promise<boolean> {
    return this.hasColumns(table, [column])
  }

  /** Whether `table` has every one of `columns` (the `Builder::hasColumns` equivalent). */
  async hasColumns(table: string, columns: readonly string[]): Promise<boolean> {
    const existing = new Set((await this.getColumns(table)).map((c) => c.name.toLowerCase()))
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
}
