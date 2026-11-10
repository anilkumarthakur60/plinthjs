/**
 * `Schema` / `Blueprint` / `SchemaGrammar` — the `Illuminate\Database\Schema` equivalent for the
 * SQLite dialect. A `Blueprint` collects the columns, indexes, and foreign keys for a table; the
 * `SchemaGrammar` compiles a blueprint into CREATE/ALTER/DROP DDL; the `Schema` facade runs that
 * DDL through a {@link Connection}.
 */
import { Str } from '@plinthjs/support'

import { isExpression } from './expression'
import { SchemaInspector } from './introspection'

import type { Connection } from './connection'
import type { Expression } from './expression'
import type {
  ColumnInfo,
  ForeignKeyInfo,
  IndexInfo,
  SchemaFilter,
  SchemaInfo,
  TableInfo,
  ViewInfo,
} from './introspection'

/** The logical column types a {@link Blueprint} understands (the Laravel column-type set). */
export type ColumnType =
  | 'integer'
  | 'bigInteger'
  | 'tinyInteger'
  | 'smallInteger'
  | 'mediumInteger'
  | 'increments'
  | 'boolean'
  | 'string'
  | 'char'
  | 'text'
  | 'tinyText'
  | 'mediumText'
  | 'longText'
  | 'uuid'
  | 'ulid'
  | 'json'
  | 'jsonb'
  | 'date'
  | 'dateTime'
  | 'timestamp'
  | 'time'
  | 'year'
  | 'binary'
  | 'float'
  | 'double'
  | 'decimal'
  | 'ipAddress'
  | 'macAddress'
  | 'enum'
  | 'set'
  // The increments family (Blueprint.php 764-819): `increments()`/`integerIncrements()` share the
  // existing `increments` type (a 4-byte auto-increment, matching Laravel's `unsignedInteger(...,
  // true)`); these four cover the sizes `increments` alone couldn't express — `tinyIncrements` for
  // TINYINT, up through `bigIncrements` for the 8-byte key `id()` now delegates to.
  | 'tinyIncrements'
  | 'smallIncrements'
  | 'mediumIncrements'
  | 'bigIncrements'
  // Timezone-aware twins of dateTime/timestamp/time. Distinct types (not aliases) so a grammar can
  // tell them apart — see dateTimeTz()/timestampTz()/timeTz() below for why that distinction is
  // the whole point.
  | 'dateTimeTz'
  | 'timestampTz'
  | 'timeTz'
  // Spatial/vector types (Blueprint.php 1477-1527). `geometry`/`geography` need PostGIS on
  // Postgres and MySQL's/MariaDB's native spatial extensions elsewhere; `vector` needs pgvector
  // on Postgres — see each grammar's `columnType()` class docs for what this port does, and does
  // not do, about the extension itself (an `ensureExtensionExists`-style helper vs. documenting
  // that installing it is the operator's job).
  | 'geometry'
  | 'geography'
  | 'vector'
  | 'tsvector'

/** A referential action for `ON DELETE` / `ON UPDATE` clauses (the Laravel foreign-key action). */
export type ForeignAction = 'cascade' | 'restrict' | 'set null' | 'no action'

/** A literal SQL-safe value usable as a column `DEFAULT`. */
export type DefaultValue = string | number | bigint | boolean | null | Expression

/** Type-specific column metadata: string length, decimal precision/scale, enum/set members. */
export interface ColumnParameters {
  length?: number
  precision?: number
  scale?: number
  allowed?: readonly string[]
  /** Whether a `binary()` column is fixed-length (`BINARY`) rather than variable (`VARBINARY`). */
  fixed?: boolean
  /** A `geometry()`/`geography()` column's spatial subtype (`point`, `polygon`, …). */
  subtype?: string
  /** A `geometry()`/`geography()` column's spatial reference system id. */
  srid?: number
  /** A `vector()` column's fixed dimension count. */
  dimensions?: number
}

/**
 * `ColumnDefinition` — the fluent, chainable column (the `Illuminate\Database\Schema\ColumnDefinition`
 * equivalent). Each modifier mutates the definition and returns `this` so calls chain.
 */
export class ColumnDefinition {
  /** Whether the column accepts NULL. */
  isNullable = false
  /** A literal DEFAULT value, or `undefined` for none. */
  defaultValue: DefaultValue | undefined
  /** Whether the column carries a UNIQUE constraint. */
  isUnique = false
  /** Whether the column is the table's PRIMARY KEY. */
  isPrimary = false
  /** Whether the column is marked UNSIGNED (a no-op marker on SQLite/Postgres). */
  isUnsigned = false
  /** Whether the integer primary key auto-increments. */
  isAutoIncrement = false
  /** Whether the column defaults to `CURRENT_TIMESTAMP` (the `->useCurrent()` modifier). */
  isUseCurrent = false
  /** Whether MySQL refreshes the column on update (`ON UPDATE CURRENT_TIMESTAMP`). */
  isUseCurrentOnUpdate = false
  /** A column comment (MySQL only; a documented no-op on SQLite). */
  commentText: string | undefined
  /** Position the column after another (MySQL only). */
  afterColumn: string | undefined
  /** Position the column first (MySQL only). */
  isFirst = false
  /** A per-column character set (MySQL only). */
  charsetValue: string | undefined
  /** A per-column collation (MySQL only). */
  collationValue: string | undefined
  /** A stored generated-column expression (`->storedAs()`). */
  storedAsExpression: string | undefined
  /** A virtual generated-column expression (`->virtualAs()`). */
  virtualAsExpression: string | undefined
  /** Whether this definition alters an existing column (`->change()`). */
  isChange = false
  /** A requested single-column index: `true` for a default name, a string for an explicit one. */
  indexRequested: string | boolean = false
  /**
   * An explicitly *named* UNIQUE request (the `->unique(name)` form) — compiled as its own named
   * table-level unique index (see `Blueprint.collectIndexes`), not the inline, unnamed `UNIQUE`
   * constraint `isUnique` above still drives. `undefined` means bare `->unique()` was used (or
   * unique() was never called), which stays the existing inline behaviour untouched.
   */
  uniqueIndexRequested: string | undefined
  /** A requested column-level FULLTEXT index: `true` for a default name, a string for an explicit one. */
  fullTextIndexRequested: string | boolean = false
  /** A requested column-level SPATIAL index: `true` for a default name, a string for an explicit one. */
  spatialIndexRequested: string | boolean = false
  /**
   * A verbatim SQL type/definition for the column (`->rawColumn()`) — bypasses the grammar's type
   * map entirely; the safety valve for a vendor-specific column type the fluent API doesn't model.
   */
  rawDefinition: string | undefined
  /**
   * A generated column with no declared base type (`->computed()`) — SQL Server's `AS (expr)`
   * form. Every other dialect requires a real column type for a generated column instead (see
   * `storedAs()`/`virtualAs()`), matching Laravel, where only `SqlServerGrammar::typeComputed()`
   * is implemented and every other grammar's throws.
   */
  computedExpression: string | undefined
  /** Whether the column is hidden from `SELECT *` (MySQL only; the `->invisible()` equivalent). */
  isInvisible = false
  /** The DDL lock mode for this column operation (`'none'|'shared'|'default'|'exclusive'`; MySQL only — the `->lock()` equivalent). */
  lockMode: string | undefined
  /** Use MySQL's instant-DDL algorithm for this column operation (the `->instant()` equivalent). */
  isInstant = false
  /** Mark a virtual generated column as persisted on disk (SQL Server only; the `->persisted()` equivalent). */
  isPersisted = false
  /**
   * A Postgres identity-column expression (`->generatedAs()`): `true` for a bare
   * `GENERATED ... AS IDENTITY`, or a sequence-option string (e.g. `'increment by 10'`) for
   * `GENERATED ... AS IDENTITY (...)`.
   */
  generatedAsExpression: string | boolean | undefined
  /** Whether {@link generatedAsExpression} is `GENERATED ALWAYS` rather than `BY DEFAULT` (the `->always()` equivalent). */
  isAlways = false
  /** Seed an auto-incrementing/identity column's next value (MySQL/Postgres; the `->startingValue()`/`->from()` equivalent). */
  startingValueNumber: number | undefined

  constructor(
    readonly name: string,
    readonly type: ColumnType,
    /** Type-specific metadata: string length, decimal precision/scale, enum/set members. */
    readonly parameters: ColumnParameters = {},
  ) {}

  /** Mark the column NULL-able (the `->nullable()` equivalent). */
  nullable(value = true): this {
    this.isNullable = value
    return this
  }

  /** Set the column's literal DEFAULT (the `->default()` equivalent). */
  default(value: DefaultValue): this {
    this.defaultValue = value
    return this
  }

  /**
   * Add a UNIQUE constraint (the `->unique()` equivalent). Bare, this stays the existing inline,
   * unnamed `UNIQUE` column constraint — every dialect's `compileColumn` still special-cases
   * `isUnique` exactly as before, so nothing already relying on that inline SQL changes. Given a
   * name, it instead becomes a genuinely named table-level unique index (see
   * `Blueprint.collectIndexes`): the gap this closes is that `t.string('email').unique()` used to
   * create an inline constraint under a dialect-assigned name, while `dropUnique('email')` compiled
   * a `DROP INDEX` for Laravel's generated `{table}_{column}_unique` name — which never existed, so
   * the drop failed. Naming it here makes the create and the drop agree.
   */
  unique(name?: string): this {
    if (name === undefined) {
      this.isUnique = true
    } else {
      this.uniqueIndexRequested = name
    }
    return this
  }

  /** Mark the column as the PRIMARY KEY (the `->primary()` equivalent). */
  primary(): this {
    this.isPrimary = true
    return this
  }

  /** Request an index on this column (the `->index()` modifier); compiled with the blueprint. */
  index(name?: string): this {
    this.indexRequested = name ?? true
    return this
  }

  /**
   * Request a FULLTEXT index on this column (the column-level `->fulltext()` equivalent); compiled
   * with the blueprint like {@link index}. MySQL/Postgres only — other grammars throw at compile
   * time, same as the table-level {@link Blueprint.fullText}.
   */
  fullText(name?: string): this {
    this.fullTextIndexRequested = name ?? true
    return this
  }

  /**
   * Request a SPATIAL index on this column (the column-level `->spatialIndex()` equivalent); same
   * dialect support as the table-level {@link Blueprint.spatialIndex}.
   */
  spatialIndex(name?: string): this {
    this.spatialIndexRequested = name ?? true
    return this
  }

  /** Mark the column UNSIGNED — a no-op on SQLite/Postgres (the `->unsigned()` equivalent). */
  unsigned(): this {
    this.isUnsigned = true
    return this
  }

  /** Mark the integer primary key as AUTOINCREMENT (the `->autoIncrement()` equivalent). */
  autoIncrement(): this {
    this.isAutoIncrement = true
    return this
  }

  /** Default the column to `CURRENT_TIMESTAMP` (the `->useCurrent()` equivalent). */
  useCurrent(): this {
    this.isUseCurrent = true
    return this
  }

  /**
   * Refresh the column to `CURRENT_TIMESTAMP` on row update — MySQL's
   * `ON UPDATE CURRENT_TIMESTAMP`; a documented no-op on SQLite/Postgres.
   */
  useCurrentOnUpdate(): this {
    this.isUseCurrentOnUpdate = true
    return this
  }

  /** Attach a comment to the column (MySQL only; a documented no-op on SQLite/Postgres). */
  comment(text: string): this {
    this.commentText = text
    return this
  }

  /** Place the column after another (MySQL only; ignored elsewhere). */
  after(column: string): this {
    this.afterColumn = column
    return this
  }

  /** Place the column first in the table (MySQL only; ignored elsewhere). */
  first(): this {
    this.isFirst = true
    return this
  }

  /** Set a per-column character set (MySQL only; ignored elsewhere). */
  charset(value: string): this {
    this.charsetValue = value
    return this
  }

  /** Set a per-column collation (MySQL only; ignored elsewhere). */
  collation(value: string): this {
    this.collationValue = value
    return this
  }

  /** Make this a *stored* generated column computed from `expression` (`->storedAs()`). */
  storedAs(expression: string): this {
    this.storedAsExpression = expression
    return this
  }

  /** Make this a *virtual* generated column computed from `expression` (`->virtualAs()`). */
  virtualAs(expression: string): this {
    this.virtualAsExpression = expression
    return this
  }

  /**
   * Alter the existing column to this definition (the `->change()` equivalent). Compiles to
   * `ALTER TABLE … MODIFY` on MySQL; SQLite cannot alter columns and throws a clear error.
   */
  change(): this {
    this.isChange = true
    return this
  }

  /** Hide the column from `SELECT *` (MySQL only; the `->invisible()` equivalent; a documented no-op elsewhere). */
  invisible(): this {
    this.isInvisible = true
    return this
  }

  /** Set the DDL lock mode for this column operation (MySQL only; the `->lock()` equivalent; a documented no-op elsewhere). */
  lock(mode: string): this {
    this.lockMode = mode
    return this
  }

  /**
   * Use MySQL's instant-DDL algorithm for this column operation (the `->instant()` equivalent) —
   * the knob for altering a large production table without an exclusive, table-rewriting lock. A
   * documented no-op elsewhere.
   */
  instant(): this {
    this.isInstant = true
    return this
  }

  /**
   * Mark a {@link virtualAs} generated column as persisted on disk, matching {@link storedAs}'s
   * behaviour (SQL Server only; the `->persisted()` equivalent) — a documented no-op elsewhere,
   * where a virtual/stored distinction already exists independently of this flag.
   */
  persisted(): this {
    this.isPersisted = true
    return this
  }

  /**
   * Make this a SQL-standard IDENTITY column (Postgres only; the `->generatedAs()` equivalent).
   * Bare (`true`, the default) compiles to `GENERATED {ALWAYS|BY DEFAULT} AS IDENTITY`; a string
   * supplies sequence options (`GENERATED ... AS IDENTITY (start with 1000)`). Pair with
   * {@link always} to choose `ALWAYS` over the default `BY DEFAULT`.
   */
  generatedAs(expression: string | boolean = true): this {
    this.generatedAsExpression = expression
    return this
  }

  /**
   * Modifier for {@link generatedAs}: `GENERATED ALWAYS AS IDENTITY` instead of the default
   * `GENERATED BY DEFAULT AS IDENTITY` (Postgres only; the `->always()` equivalent).
   */
  always(value = true): this {
    this.isAlways = value
    return this
  }

  /**
   * Seed an auto-incrementing (MySQL) or identity (Postgres) column's next value — the
   * `->startingValue()` equivalent; what seeding an id at 1000, or realigning ids after a data
   * migration, actually calls. See {@link MySqlSchemaGrammar.compileAutoIncrementStartingValues}/
   * {@link PostgresSchemaGrammar.compileAutoIncrementStartingValues}.
   */
  startingValue(value: number): this {
    this.startingValueNumber = value
    return this
  }

  /** Alias for {@link startingValue} (Laravel's `->from()` name for the same modifier). */
  from(value: number): this {
    return this.startingValue(value)
  }
}

/**
 * A pending foreign-key definition collected by a {@link Blueprint}. `columns`/`referencesColumns`
 * are arrays even for the ordinary single-column case (Laravel's `foreign($columns, $name)` and
 * `references($columns)` always accept an array too, for a composite key) so there is only one
 * shape to compile. `name` is always populated — defaulted the same way {@link IndexDefinition.name}
 * is — since dropping or renaming a constraint later needs a real name to address it by, and SQL
 * Server needs one just to add it in the first place.
 */
export interface ForeignKeyDefinition {
  columns: string[]
  referencesColumns: string[]
  onTable: string
  name: string
  onDeleteAction?: ForeignAction
  onUpdateAction?: ForeignAction
  /** Whether the constraint is DEFERRABLE (Postgres only; the `->deferrable()` equivalent). */
  isDeferrable?: boolean
  /** `INITIALLY IMMEDIATE` (true) vs. `INITIALLY DEFERRED` (false) — meaningful only alongside {@link isDeferrable}. */
  initiallyImmediateValue?: boolean
  /** The DDL lock mode for this constraint operation (MySQL only; the `->lock()` equivalent). */
  lockMode?: string
}

/**
 * The fluent builder returned by {@link Blueprint.foreign}: `.references(col).on(table)
 * .onDelete(action).onUpdate(action)` (the `Illuminate\Database\Schema\ForeignKeyDefinition`
 * equivalent), plus Laravel's `cascadeOnDelete()`-style shorthands — all eight of them (four
 * `onDelete` shorthands, four `onUpdate`; the port used to have only four between the two).
 */
export class ForeignKeyBuilder {
  constructor(private readonly definition: ForeignKeyDefinition) {}

  /** Set the referenced column(s) on the foreign table — an array for a composite key. */
  references(columns: string | string[]): this {
    this.definition.referencesColumns = typeof columns === 'string' ? [columns] : columns
    return this
  }

  /** Set the foreign (referenced) table. */
  on(table: string): this {
    this.definition.onTable = table
    return this
  }

  /** Set the `ON DELETE` referential action (defaults to `cascade` when called bare). */
  onDelete(action: ForeignAction = 'cascade'): this {
    this.definition.onDeleteAction = action
    return this
  }

  /** Set the `ON UPDATE` referential action (defaults to `cascade` when called bare). */
  onUpdate(action: ForeignAction = 'cascade'): this {
    this.definition.onUpdateAction = action
    return this
  }

  /** `ON DELETE cascade` — the `->cascadeOnDelete()` shorthand. */
  cascadeOnDelete(): this {
    return this.onDelete('cascade')
  }

  /** `ON DELETE restrict` — the `->restrictOnDelete()` shorthand. */
  restrictOnDelete(): this {
    return this.onDelete('restrict')
  }

  /** `ON DELETE set null` — the `->nullOnDelete()` shorthand. */
  nullOnDelete(): this {
    return this.onDelete('set null')
  }

  /** `ON DELETE no action` — the `->noActionOnDelete()` shorthand. */
  noActionOnDelete(): this {
    return this.onDelete('no action')
  }

  /** `ON UPDATE cascade` — the `->cascadeOnUpdate()` shorthand. */
  cascadeOnUpdate(): this {
    return this.onUpdate('cascade')
  }

  /** `ON UPDATE restrict` — the `->restrictOnUpdate()` shorthand. */
  restrictOnUpdate(): this {
    return this.onUpdate('restrict')
  }

  /** `ON UPDATE set null` — the `->nullOnUpdate()` shorthand. */
  nullOnUpdate(): this {
    return this.onUpdate('set null')
  }

  /** `ON UPDATE no action` — the `->noActionOnUpdate()` shorthand. */
  noActionOnUpdate(): this {
    return this.onUpdate('no action')
  }

  /**
   * Mark the constraint DEFERRABLE (Postgres only; the `->deferrable()` equivalent) — the check
   * can then be postponed to end-of-transaction via `SET CONSTRAINTS ... DEFERRED`, instead of
   * failing immediately on a statement that momentarily violates it mid-transaction.
   */
  deferrable(value = true): this {
    this.definition.isDeferrable = value
    return this
  }

  /**
   * Set whether a {@link deferrable} constraint checks immediately (`true`) or is deferred to
   * commit by default (`false`) — the `->initiallyImmediate()` equivalent; a no-op unless
   * {@link deferrable} was also called.
   */
  initiallyImmediate(value = true): this {
    this.definition.initiallyImmediateValue = value
    return this
  }

  /** Set the DDL lock mode for this constraint operation (MySQL only; the `->lock()` equivalent). */
  lock(mode: string): this {
    this.definition.lockMode = mode
    return this
  }
}

/**
 * The column returned by {@link Blueprint.foreignId} / `foreignUuid` / `foreignUlid` — a
 * {@link ColumnDefinition} that can also declare its foreign key inline via
 * `constrained(table?, column?)` (the `Illuminate\Database\Schema\ForeignIdColumnDefinition`
 * equivalent).
 */
export class ForeignIdColumnDefinition extends ColumnDefinition {
  constructor(
    private readonly blueprint: Blueprint,
    name: string,
    type: ColumnType,
    parameters: ColumnParameters = {},
  ) {
    super(name, type, parameters)
  }

  /**
   * Add a foreign key for this column — `foreignId('user_id').constrained()` references
   * `users.id`. When `table` is omitted it is guessed by pluralising the column name minus its
   * `_id` suffix, matching Laravel. Returns the {@link ForeignKeyBuilder} so
   * `cascadeOnDelete()`-style shorthands chain.
   */
  constrained(table?: string, column = 'id'): ForeignKeyBuilder {
    const base = this.name.endsWith('_id') ? this.name.slice(0, -3) : this.name
    return this.blueprint
      .foreign(this.name)
      .references(column)
      .on(table ?? Str.plural(base))
  }
}

/**
 * The kinds of standalone indexes a {@link Blueprint} can declare. `'primary'` is table-level like
 * the rest, but is compiled separately — see `Blueprint.primaryKeys`/`collectIndexes`.
 */
export type IndexType = 'index' | 'unique' | 'fullText' | 'spatialIndex' | 'primary' | 'vectorIndex'

/** A table-level index declared on a {@link Blueprint}. */
export interface IndexDefinition {
  type: IndexType
  columns: string[]
  name: string
  /**
   * Whether `columns` is a single raw SQL expression (`->rawIndex()`) rather than real column
   * names — the compiler skips identifier-wrapping for it. `undefined`/`false` means ordinary
   * column names, matching every existing index.
   */
  raw?: boolean
  /** The index method/algorithm (`USING btree`/`gin`/`hnsw`/…; MySQL `BTREE`/`HASH`) — the `->index($cols, $name, $algorithm)` third argument. */
  algorithm?: string
  /** The operator class for a spatial/vector index (Postgres `USING gist/hnsw (col opclass)`) — `->spatialIndex()`'s/`->vectorIndex()`'s hidden fourth argument. */
  operatorClass?: string
  /** Build/refresh the index without blocking concurrent reads/writes (Postgres `CONCURRENTLY`; a documented no-op elsewhere). */
  online?: boolean
  /** The full-text search configuration to parse with (Postgres `to_tsvector(language, ...)`; a documented no-op elsewhere). */
  language?: string
  /** `UNIQUE ... NULLS NOT DISTINCT` (Postgres 15+; a documented no-op elsewhere). */
  nullsNotDistinct?: boolean
  /** Whether a unique constraint is DEFERRABLE (Postgres only). */
  deferrable?: boolean
  /** `INITIALLY IMMEDIATE` (true) vs. `INITIALLY DEFERRED` (false) — meaningful only alongside {@link deferrable}. */
  initiallyImmediate?: boolean
}

/**
 * The fluent builder returned by {@link Blueprint.index}/{@link Blueprint.unique}/
 * {@link Blueprint.fullText}/{@link Blueprint.spatialIndex}/{@link Blueprint.vectorIndex} —
 * post-creation index modifiers Laravel attaches to the returned command object rather than
 * passing as constructor arguments (`->online()`, `->language()`, `->nullsNotDistinct()`,
 * `->deferrable()`, `->initiallyImmediate()`).
 */
export class IndexBuilder {
  constructor(private readonly definition: IndexDefinition) {}

  /** Build/refresh the index without blocking concurrent reads/writes (Postgres `CONCURRENTLY`; a documented no-op elsewhere). */
  online(): this {
    this.definition.online = true
    return this
  }

  /** Set the full-text search configuration to parse with (Postgres `to_tsvector`; a documented no-op elsewhere). */
  language(value: string): this {
    this.definition.language = value
    return this
  }

  /** `UNIQUE ... NULLS NOT DISTINCT` (Postgres 15+; a documented no-op elsewhere). */
  nullsNotDistinct(): this {
    this.definition.nullsNotDistinct = true
    return this
  }

  /**
   * Mark a unique index DEFERRABLE (Postgres only) — compiles as a table `CONSTRAINT` instead of
   * a plain index, since only a constraint can be deferred.
   */
  deferrable(value = true): this {
    this.definition.deferrable = value
    return this
  }

  /** Set whether a {@link deferrable} unique constraint checks immediately or at commit; a no-op unless {@link deferrable} was also called. */
  initiallyImmediate(value = true): this {
    this.definition.initiallyImmediate = value
    return this
  }
}

/** A structural change (other than adding columns/indexes) queued by an alter-table blueprint. */
export type SchemaCommand =
  | { type: 'dropColumn'; columns: string[] }
  | { type: 'renameColumn'; from: string; to: string }
  | { type: 'dropIndex'; name: string }
  | { type: 'dropUnique'; name: string }
  | { type: 'dropPrimary'; name: string | null }
  | { type: 'dropForeign'; name: string }
  | { type: 'renameIndex'; from: string; to: string }
  | { type: 'dropFullText'; name: string }
  | { type: 'dropSpatialIndex'; name: string }

/** Laravel's default index naming: `{table}_{col1}_{col2}_{suffix}` with `-`/`.` folded to `_`. */
function defaultIndexName(table: string, columns: readonly string[], suffix: string): string {
  return `${table}_${columns.join('_')}_${suffix}`.replaceAll(/[-.]/g, '_')
}

/**
 * The statements {@link Schema.create} runs for a blueprint, factored out so {@link
 * Blueprint.toSql} can return exactly the same list without a live connection — the SQL a
 * `--pretend`/dry-run migration reports can never drift from what a real run executes, because
 * both paths call this one function.
 */
function compileCreateStatements(
  table: string,
  blueprint: Blueprint,
  grammar: SchemaGrammar,
  ifNotExists = false,
): string[] {
  const statements = [
    ifNotExists
      ? grammar.compileCreateIfNotExists(table, blueprint)
      : grammar.compileCreate(table, blueprint),
    ...grammar.compileIndexes(table, blueprint),
  ]
  if (blueprint.commentText !== undefined) {
    statements.push(grammar.compileTableComment(table, blueprint.commentText))
  }
  // Seeds any `->startingValue()`/`->from()` column's next auto-increment/identity value — a
  // no-op ([]) on every grammar that doesn't override `compileAutoIncrementStartingValues`.
  statements.push(...grammar.compileAutoIncrementStartingValues(table, blueprint))
  return statements
}

/**
 * The statements {@link Schema.table} runs for a blueprint — see {@link compileCreateStatements}.
 *
 * The foreign-key and primary-key loops below are the fix for this port's worst alter-table gap:
 * this function used to read only `blueprint.columns`/`compileIndexes`/`compileCommands` and never
 * `blueprint.foreignKeys` (or a table-level `.primary()`) at all, so
 * `schema.table('posts', t => t.foreignId('user_id').constrained())` added the column, threw
 * nothing, and created no constraint — the orphan rows only showed up months later. The rename (if
 * any) runs first, since every other statement here addresses the table by name and, once renamed,
 * that is its new one.
 */
function compileTableStatements(
  table: string,
  blueprint: Blueprint,
  grammar: SchemaGrammar,
): string[] {
  const statements: string[] = []

  // The rename goes first, and everything after it must address the NEW name. Without rebinding,
  // `table('posts', t => { t.rename('articles'); t.string('slug') })` renamed the table and then
  // tried to ALTER a table that no longer existed under that name.
  if (blueprint.renameToTable !== undefined) {
    statements.push(grammar.compileRename(table, blueprint.renameToTable))
    table = blueprint.renameToTable
  }

  for (const column of blueprint.columns) {
    if (column.isChange) {
      statements.push(...grammar.compileChange(table, column))
      continue
    }
    const single = new Blueprint(table)
    single.columns.push(column)
    statements.push(grammar.compileAdd(table, single))
  }
  for (const foreign of blueprint.foreignKeys) {
    statements.push(grammar.compileAddForeignKey(table, foreign))
  }
  for (const primary of blueprint.primaryKeys()) {
    statements.push(grammar.compileAddPrimaryKey(table, primary))
  }
  statements.push(
    ...grammar.compileIndexes(table, blueprint),
    ...grammar.compileCommands(table, blueprint),
    ...grammar.compileAutoIncrementStartingValues(table, blueprint),
  )
  return statements
}

/**
 * `Blueprint` — collects the columns, foreign keys, indexes, and structural commands for one
 * table (the `Illuminate\Database\Schema\Blueprint` equivalent). Each column method registers and
 * returns a {@link ColumnDefinition} so modifiers chain.
 */
export class Blueprint {
  /** The columns declared on this table, in declaration order. */
  readonly columns: ColumnDefinition[] = []
  /** The foreign-key constraints declared on this table. */
  readonly foreignKeys: ForeignKeyDefinition[] = []
  /** Table-level indexes declared via {@link index}/{@link unique}/{@link fullText}/…. */
  readonly indexes: IndexDefinition[] = []
  /** Structural commands (drop/rename column, drop index, …) queued for an alter. */
  readonly commands: SchemaCommand[] = []
  /** Whether the table is created as TEMPORARY. */
  isTemporary = false
  /** The storage engine (MySQL only). */
  engineName: string | undefined
  /** The default character set (MySQL only). */
  charsetName: string | undefined
  /** The default collation (MySQL only). */
  collationName: string | undefined
  /** The table's comment (`->comment()`) — MySQL/Postgres only; see {@link SchemaGrammar.compileTableComment}. */
  commentText: string | undefined
  /** The new name this table should be renamed to (the `->rename()` equivalent), or `undefined`. */
  renameToTable: string | undefined

  constructor(readonly table: string) {}

  private addColumn(
    name: string,
    type: ColumnType,
    parameters: ColumnParameters = {},
  ): ColumnDefinition {
    const column = new ColumnDefinition(name, type, parameters)
    this.columns.push(column)
    return column
  }

  private addForeignColumn(
    name: string,
    type: ColumnType,
    parameters: ColumnParameters = {},
  ): ForeignIdColumnDefinition {
    const column = new ForeignIdColumnDefinition(this, name, type, parameters)
    this.columns.push(column)
    return column
  }

  // --- Column types ----------------------------------------------------------

  /**
   * A big (8-byte) auto-incrementing primary key column (the `->id()` equivalent) — an alias for
   * {@link bigIncrements}, matching Laravel's own `id() { return $this->bigIncrements($column); }`.
   */
  id(name = 'id'): ColumnDefinition {
    return this.bigIncrements(name)
  }

  /**
   * An auto-incrementing integer primary key, 4-byte (0 to 4,294,967,295) — the `->increments()`
   * equivalent.
   */
  increments(name: string): ColumnDefinition {
    return this.addColumn(name, 'increments').primary().autoIncrement().unsigned()
  }

  /** Alias for {@link increments} (the `->integerIncrements()` equivalent). */
  integerIncrements(name: string): ColumnDefinition {
    return this.increments(name)
  }

  /**
   * An auto-incrementing TINYINT primary key, 1-byte (0 to 255) — the `->tinyIncrements()`
   * equivalent.
   */
  tinyIncrements(name: string): ColumnDefinition {
    return this.addColumn(name, 'tinyIncrements').primary().autoIncrement().unsigned()
  }

  /**
   * An auto-incrementing SMALLINT primary key, 2-byte (0 to 65,535) — the `->smallIncrements()`
   * equivalent.
   */
  smallIncrements(name: string): ColumnDefinition {
    return this.addColumn(name, 'smallIncrements').primary().autoIncrement().unsigned()
  }

  /**
   * An auto-incrementing MEDIUMINT primary key, 3-byte (0 to 16,777,215) — the
   * `->mediumIncrements()` equivalent.
   */
  mediumIncrements(name: string): ColumnDefinition {
    return this.addColumn(name, 'mediumIncrements').primary().autoIncrement().unsigned()
  }

  /**
   * An auto-incrementing BIGINT primary key, 8-byte (0 to 18,446,744,073,709,551,615) — the
   * `->bigIncrements()` equivalent. {@link id} is this with the conventional `id` column name.
   */
  bigIncrements(name: string): ColumnDefinition {
    return this.addColumn(name, 'bigIncrements').primary().autoIncrement().unsigned()
  }

  /** An INTEGER column (the `->integer()` equivalent). */
  integer(name: string): ColumnDefinition {
    return this.addColumn(name, 'integer')
  }

  /** A big INTEGER column (the `->bigInteger()` equivalent). */
  bigInteger(name: string): ColumnDefinition {
    return this.addColumn(name, 'bigInteger')
  }

  /** A TINYINT column (the `->tinyInteger()` equivalent; plain INTEGER affinity on SQLite). */
  tinyInteger(name: string): ColumnDefinition {
    return this.addColumn(name, 'tinyInteger')
  }

  /** A SMALLINT column (the `->smallInteger()` equivalent). */
  smallInteger(name: string): ColumnDefinition {
    return this.addColumn(name, 'smallInteger')
  }

  /** A MEDIUMINT column (the `->mediumInteger()` equivalent; INTEGER on SQLite/Postgres). */
  mediumInteger(name: string): ColumnDefinition {
    return this.addColumn(name, 'mediumInteger')
  }

  /** An unsigned TINYINT (the `->unsignedTinyInteger()` equivalent). */
  unsignedTinyInteger(name: string): ColumnDefinition {
    return this.tinyInteger(name).unsigned()
  }

  /** An unsigned SMALLINT (the `->unsignedSmallInteger()` equivalent). */
  unsignedSmallInteger(name: string): ColumnDefinition {
    return this.smallInteger(name).unsigned()
  }

  /** An unsigned MEDIUMINT (the `->unsignedMediumInteger()` equivalent). */
  unsignedMediumInteger(name: string): ColumnDefinition {
    return this.mediumInteger(name).unsigned()
  }

  /** An unsigned INTEGER (the `->unsignedInteger()` equivalent). */
  unsignedInteger(name: string): ColumnDefinition {
    return this.integer(name).unsigned()
  }

  /** An unsigned BIGINT (the `->unsignedBigInteger()` equivalent). */
  unsignedBigInteger(name: string): ColumnDefinition {
    return this.bigInteger(name).unsigned()
  }

  /** A variable-length string column (the `->string()` equivalent). */
  string(name: string, length = 255): ColumnDefinition {
    return this.addColumn(name, 'string', { length })
  }

  /** A fixed-length CHAR column (the `->char()` equivalent). */
  char(name: string, length = 255): ColumnDefinition {
    return this.addColumn(name, 'char', { length })
  }

  /** A TEXT column (the `->text()` equivalent). */
  text(name: string): ColumnDefinition {
    return this.addColumn(name, 'text')
  }

  /** A TINYTEXT column (the `->tinyText()` equivalent; plain TEXT on SQLite). */
  tinyText(name: string): ColumnDefinition {
    return this.addColumn(name, 'tinyText')
  }

  /** A MEDIUMTEXT column (the `->mediumText()` equivalent; plain TEXT on SQLite). */
  mediumText(name: string): ColumnDefinition {
    return this.addColumn(name, 'mediumText')
  }

  /** A LONGTEXT column (the `->longText()` equivalent; plain TEXT on SQLite). */
  longText(name: string): ColumnDefinition {
    return this.addColumn(name, 'longText')
  }

  /** A BOOLEAN column stored as INTEGER affinity (the `->boolean()` equivalent). */
  boolean(name: string): ColumnDefinition {
    return this.addColumn(name, 'boolean')
  }

  /**
   * A floating-point column with REAL affinity (the `->float()` equivalent). `precision` is a bit
   * precision (MySQL/SQL Server/Postgres `FLOAT(p)`), left unset by default so the column keeps
   * this port's existing plain-`DOUBLE`/`FLOAT` mapping; SQLite ignores it, matching Laravel.
   */
  float(name: string, precision?: number): ColumnDefinition {
    return this.addColumn(name, 'float', precision === undefined ? {} : { precision })
  }

  /** A double-precision column (the `->double()` equivalent). */
  double(name: string): ColumnDefinition {
    return this.addColumn(name, 'double')
  }

  /** A fixed-precision decimal column with REAL affinity (the `->decimal()` equivalent). */
  decimal(name: string, precision = 8, scale = 2): ColumnDefinition {
    return this.addColumn(name, 'decimal', { precision, scale })
  }

  /** An unsigned decimal (the `->unsignedDecimal()` equivalent; `DECIMAL … UNSIGNED` on MySQL). */
  unsignedDecimal(name: string, precision = 8, scale = 2): ColumnDefinition {
    return this.decimal(name, precision, scale).unsigned()
  }

  /** A DATE column stored as TEXT (the `->date()` equivalent). */
  date(name: string): ColumnDefinition {
    return this.addColumn(name, 'date')
  }

  /** A DATETIME column stored as TEXT (the `->dateTime()` equivalent). `precision` is fractional-second digits (`DATETIME(3)`); SQLite ignores it, matching Laravel. */
  dateTime(name: string, precision?: number): ColumnDefinition {
    return this.addColumn(name, 'dateTime', precision === undefined ? {} : { precision })
  }

  /**
   * A timezone-aware DATETIME (the `->dateTimeTz()` equivalent) — a distinct {@link ColumnType}
   * from {@link dateTime}, not an alias of it.
   *
   * This used to call `this.dateTime(name)` directly, which meant every dialect's grammar saw the
   * exact same `'dateTime'` column type and had no way to tell a tz-aware column from a plain one.
   * MySQL/SQLite genuinely have no distinct tz-aware type, so aliasing cost nothing there — but on
   * Postgres, which does (`TIMESTAMP WITH TIME ZONE`), it meant `timestampTz()`/`dateTimeTz()`
   * silently compiled to `TIMESTAMP WITHOUT TIME ZONE`: every value round-tripped through the
   * server's local offset instead of carrying its own, correct right up until a daylight-saving
   * boundary made two rows an hour apart compare equal, or equal rows compare an hour apart.
   */
  dateTimeTz(name: string, precision?: number): ColumnDefinition {
    return this.addColumn(name, 'dateTimeTz', precision === undefined ? {} : { precision })
  }

  /** A TIMESTAMP column stored as TEXT (the `->timestamp()` equivalent). `precision` is fractional-second digits (`TIMESTAMP(3)`); SQLite ignores it, matching Laravel. */
  timestamp(name: string, precision?: number): ColumnDefinition {
    return this.addColumn(name, 'timestamp', precision === undefined ? {} : { precision })
  }

  /**
   * A timezone-aware TIMESTAMP (the `->timestampTz()` equivalent) — a distinct {@link ColumnType}
   * from {@link timestamp}; see {@link dateTimeTz} for why aliasing it was the wrong call on
   * Postgres specifically (`TIMESTAMP(p) WITH TIME ZONE` there, not `WITHOUT`).
   */
  timestampTz(name: string, precision?: number): ColumnDefinition {
    return this.addColumn(name, 'timestampTz', precision === undefined ? {} : { precision })
  }

  /** A TIME column (the `->time()` equivalent; TEXT affinity on SQLite). `precision` is fractional-second digits. */
  time(name: string, precision?: number): ColumnDefinition {
    return this.addColumn(name, 'time', precision === undefined ? {} : { precision })
  }

  /**
   * A timezone-aware TIME (the `->timeTz()` equivalent) — `TIME(p) WITH TIME ZONE` on Postgres;
   * elsewhere a distinct type that still maps to the same keyword as {@link time} (no dialect here
   * other than Postgres has a tz-aware TIME), matching Laravel.
   */
  timeTz(name: string, precision?: number): ColumnDefinition {
    return this.addColumn(name, 'timeTz', precision === undefined ? {} : { precision })
  }

  /** A YEAR column (the `->year()` equivalent; plain INTEGER outside MySQL). */
  year(name: string): ColumnDefinition {
    return this.addColumn(name, 'year')
  }

  /**
   * A binary/BLOB column (the `->binary()` equivalent). With `length`, MySQL/SQL Server emit a
   * sized `VARBINARY(length)` (or `BINARY(length)` when `fixed` is set); Postgres/SQLite have no
   * sized binary type and ignore both, matching Laravel.
   */
  binary(name: string, length?: number, fixed = false): ColumnDefinition {
    return this.addColumn(name, 'binary', length === undefined ? {} : { length, fixed })
  }

  /** A JSON column stored as TEXT (the `->json()` equivalent). */
  json(name: string): ColumnDefinition {
    return this.addColumn(name, 'json')
  }

  /** A JSONB column (the `->jsonb()` equivalent; native on Postgres, JSON/TEXT elsewhere). */
  jsonb(name: string): ColumnDefinition {
    return this.addColumn(name, 'jsonb')
  }

  /** A UUID column stored as TEXT (the `->uuid()` equivalent). */
  uuid(name: string): ColumnDefinition {
    return this.addColumn(name, 'uuid')
  }

  /** A ULID column — a 26-character string (the `->ulid()` equivalent). */
  ulid(name = 'ulid'): ColumnDefinition {
    return this.addColumn(name, 'ulid', { length: 26 })
  }

  /** An IP-address column (the `->ipAddress()` equivalent; `VARCHAR(45)` on MySQL, INET on PG). */
  ipAddress(name = 'ip_address'): ColumnDefinition {
    return this.addColumn(name, 'ipAddress')
  }

  /** A MAC-address column (the `->macAddress()` equivalent). */
  macAddress(name = 'mac_address'): ColumnDefinition {
    return this.addColumn(name, 'macAddress')
  }

  /**
   * A spatial GEOMETRY column (the `->geometry()` equivalent). `subtype` restricts it to one
   * spatial subtype (`point`, `linestring`, `polygon`, …) on MySQL/MariaDB/Postgres; `srid` sets
   * its spatial reference system (defaults to `0`, "unspecified", matching Laravel). Needs PostGIS
   * on Postgres — see {@link PostgresSchemaGrammar}'s class docs for what this port does about it.
   */
  geometry(name: string, subtype?: string, srid = 0): ColumnDefinition {
    return this.addColumn(name, 'geometry', subtype === undefined ? { srid } : { subtype, srid })
  }

  /**
   * A spatial GEOGRAPHY column (the `->geography()` equivalent) — see {@link geometry}. `srid`
   * defaults to `4326` (WGS 84, plain lat/long), matching Laravel.
   */
  geography(name: string, subtype?: string, srid = 4326): ColumnDefinition {
    return this.addColumn(name, 'geography', subtype === undefined ? { srid } : { subtype, srid })
  }

  /**
   * A fixed-dimension VECTOR column for embeddings (the `->vector()` equivalent) — Postgres only,
   * via pgvector; MySQL/MariaDB/SQL Server/SQLite have no equivalent here and throw at compile
   * time (see each grammar's `columnType()`).
   */
  vector(name: string, dimensions?: number): ColumnDefinition {
    return this.addColumn(name, 'vector', dimensions === undefined ? {} : { dimensions })
  }

  /** A Postgres TSVECTOR column for full-text search (the `->tsvector()` equivalent). */
  tsvector(name: string): ColumnDefinition {
    return this.addColumn(name, 'tsvector')
  }

  /**
   * An ENUM column restricted to `values` (the `->enum()` equivalent). Native `ENUM(...)` on
   * MySQL; `TEXT CHECK (col IN (...))` on SQLite.
   */
  enum(name: string, values: readonly string[]): ColumnDefinition {
    return this.addColumn(name, 'enum', { allowed: values })
  }

  /**
   * A SET column allowing combinations of `values` (the `->set()` equivalent). Native `SET(...)`
   * on MySQL; plain TEXT on SQLite (unenforced, as documented).
   */
  set(name: string, values: readonly string[]): ColumnDefinition {
    return this.addColumn(name, 'set', { allowed: values })
  }

  /**
   * A column whose entire type/definition is emitted verbatim (the `->rawColumn()` equivalent,
   * Blueprint.php:1707) — the escape hatch for a vendor-specific column type or anything else the
   * fluent API doesn't model. `definition` is trusted, raw SQL — the same trust boundary as
   * `virtualAs()`/`storedAs()`/`default(raw(...))`. The placeholder `'string'` type tag is never
   * consulted: every grammar's `compileColumn` checks `rawDefinition` before it would call
   * `columnType()`/`typeAffinity()`.
   */
  rawColumn(name: string, definition: string): ColumnDefinition {
    const column = this.addColumn(name, 'string')
    column.rawDefinition = definition
    return column
  }

  /**
   * A generated column with no declared base type (the `->computed()` equivalent,
   * Blueprint.php:1502) — SQL Server's `AS (expr)` form. Every other dialect requires a real
   * column type for a generated column (see {@link storedAs}/{@link virtualAs} via a normal
   * column-type method), so this throws there at compile time rather than silently doing nothing —
   * matching Laravel, where only `SqlServerGrammar::typeComputed()` is implemented.
   */
  computed(name: string, expression: string): ColumnDefinition {
    const column = this.addColumn(name, 'string')
    column.computedExpression = expression
    return column
  }

  // --- Composites -------------------------------------------------------------

  /** Add nullable `created_at` + `updated_at` timestamp columns (the `->timestamps()` equivalent). */
  timestamps(precision?: number): void {
    this.timestamp('created_at', precision).nullable()
    this.timestamp('updated_at', precision).nullable()
  }

  /** Alias for {@link timestamps} (the `->nullableTimestamps()` equivalent). */
  nullableTimestamps(precision?: number): void {
    this.timestamps(precision)
  }

  /** Add nullable, timezone-aware `created_at` + `updated_at` columns (the `->timestampsTz()` equivalent). */
  timestampsTz(precision?: number): void {
    this.timestampTz('created_at', precision).nullable()
    this.timestampTz('updated_at', precision).nullable()
  }

  /** Alias for {@link timestampsTz} (the `->nullableTimestampsTz()` equivalent). */
  nullableTimestampsTz(precision?: number): void {
    this.timestampsTz(precision)
  }

  /** Add nullable `created_at` + `updated_at` DATETIME columns (the `->datetimes()` equivalent). */
  datetimes(precision?: number): void {
    this.dateTime('created_at', precision).nullable()
    this.dateTime('updated_at', precision).nullable()
  }

  /** A nullable `deleted_at` timestamp for soft deletes (the `->softDeletes()` equivalent). */
  softDeletes(column = 'deleted_at', precision?: number): ColumnDefinition {
    return this.timestamp(column, precision).nullable()
  }

  /**
   * The tz-aware twin of {@link softDeletes} (the `->softDeletesTz()` equivalent) — now backed by
   * {@link timestampTz}'s own column type rather than aliasing {@link softDeletes}, so it carries
   * the same Postgres `WITH TIME ZONE` fix {@link timestampTz} does.
   */
  softDeletesTz(column = 'deleted_at', precision?: number): ColumnDefinition {
    return this.timestampTz(column, precision).nullable()
  }

  /** A nullable `deleted_at` DATETIME column for soft deletes (the `->softDeletesDatetime()` equivalent). */
  softDeletesDatetime(column = 'deleted_at', precision?: number): ColumnDefinition {
    return this.dateTime(column, precision).nullable()
  }

  /** A nullable `remember_token` VARCHAR(100) (the `->rememberToken()` equivalent). */
  rememberToken(): ColumnDefinition {
    return this.string('remember_token', 100).nullable()
  }

  /**
   * `{name}_type` + `{name}_id` columns with a composite index (the `->morphs()` equivalent).
   * `after` (MySQL only elsewhere) positions `{name}_type` after that column and `{name}_id` right
   * after `{name}_type`, matching Laravel; omitted, both columns fall in wherever they were
   * declared, same as before this parameter existed.
   */
  morphs(name: string, indexName?: string, after?: string): void {
    this.numericMorphs(name, indexName, after)
  }

  /** The nullable twin of {@link morphs} (the `->nullableMorphs()` equivalent). */
  nullableMorphs(name: string, indexName?: string, after?: string): void {
    this.nullableNumericMorphs(name, indexName, after)
  }

  /**
   * Morphs keyed by an unsigned big integer — what {@link morphs} itself uses (the
   * `->numericMorphs()` equivalent; Laravel picks this, {@link uuidMorphs}, or {@link ulidMorphs}
   * for `morphs()` based on `Builder::$defaultMorphKeyType`, a global this port has no way to read,
   * so `morphs()` always resolves here, matching the numeric default).
   */
  numericMorphs(name: string, indexName?: string, after?: string): void {
    const typeColumn = this.string(`${name}_type`)
    const idColumn = this.unsignedBigInteger(`${name}_id`)
    if (after !== undefined) {
      typeColumn.after(after)
      idColumn.after(`${name}_type`)
    }
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** The nullable twin of {@link numericMorphs} (the `->nullableNumericMorphs()` equivalent). */
  nullableNumericMorphs(name: string, indexName?: string, after?: string): void {
    const typeColumn = this.string(`${name}_type`).nullable()
    const idColumn = this.unsignedBigInteger(`${name}_id`).nullable()
    if (after !== undefined) {
      typeColumn.after(after)
      idColumn.after(`${name}_type`)
    }
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** Morphs keyed by UUID (the `->uuidMorphs()` equivalent). */
  uuidMorphs(name: string, indexName?: string, after?: string): void {
    const typeColumn = this.string(`${name}_type`)
    const idColumn = this.uuid(`${name}_id`)
    if (after !== undefined) {
      typeColumn.after(after)
      idColumn.after(`${name}_type`)
    }
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** The nullable twin of {@link uuidMorphs} (the `->nullableUuidMorphs()` equivalent). */
  nullableUuidMorphs(name: string, indexName?: string, after?: string): void {
    const typeColumn = this.string(`${name}_type`).nullable()
    const idColumn = this.uuid(`${name}_id`).nullable()
    if (after !== undefined) {
      typeColumn.after(after)
      idColumn.after(`${name}_type`)
    }
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** Morphs keyed by ULID (the `->ulidMorphs()` equivalent). */
  ulidMorphs(name: string, indexName?: string, after?: string): void {
    const typeColumn = this.string(`${name}_type`)
    const idColumn = this.ulid(`${name}_id`)
    if (after !== undefined) {
      typeColumn.after(after)
      idColumn.after(`${name}_type`)
    }
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** The nullable twin of {@link ulidMorphs} (the `->nullableUlidMorphs()` equivalent). */
  nullableUlidMorphs(name: string, indexName?: string, after?: string): void {
    const typeColumn = this.string(`${name}_type`).nullable()
    const idColumn = this.ulid(`${name}_id`).nullable()
    if (after !== undefined) {
      typeColumn.after(after)
      idColumn.after(`${name}_type`)
    }
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** An unsigned big-integer foreign-key column (the `->foreignId()` equivalent). */
  foreignId(name: string): ForeignIdColumnDefinition {
    const column = this.addForeignColumn(name, 'bigInteger')
    column.unsigned()
    return column
  }

  /** A UUID foreign-key column (the `->foreignUuid()` equivalent). */
  foreignUuid(name: string): ForeignIdColumnDefinition {
    return this.addForeignColumn(name, 'uuid')
  }

  /** A ULID foreign-key column (the `->foreignUlid()` equivalent). */
  foreignUlid(name: string): ForeignIdColumnDefinition {
    return this.addForeignColumn(name, 'ulid', { length: 26 })
  }

  /**
   * Begin a foreign-key constraint on `columns` (the `->foreign()` equivalent) — a single column
   * name for the ordinary case, or an array for a composite key, plus an optional explicit
   * constraint `name`. Defaults `references` to `'id'`, same as Laravel's `ForeignKeyDefinition`;
   * call {@link ForeignKeyBuilder.references} to override it.
   */
  foreign(columns: string | string[], name?: string): ForeignKeyBuilder {
    const cols = typeof columns === 'string' ? [columns] : columns
    const definition: ForeignKeyDefinition = {
      columns: cols,
      referencesColumns: ['id'],
      onTable: '',
      name: name ?? defaultIndexName(this.table, cols, 'foreign'),
    }
    this.foreignKeys.push(definition)
    return new ForeignKeyBuilder(definition)
  }

  // --- Indexes ---------------------------------------------------------------

  /**
   * Declare a plain index over `columns` (the table-level `->index()` equivalent). `algorithm`
   * is the index method (MySQL `BTREE`/`HASH`; Postgres `USING gin`/`gist`/…) — the returned
   * {@link IndexBuilder} chains Postgres' `->online()` (`CONCURRENTLY`).
   */
  index(columns: string | string[], name?: string, algorithm?: string): IndexBuilder {
    return new IndexBuilder(this.addIndex('index', columns, name, algorithm))
  }

  /**
   * Declare a unique index over `columns` (the table-level `->unique()` equivalent). The returned
   * {@link IndexBuilder} chains Postgres' `->nullsNotDistinct()`, `->deferrable()` and
   * `->initiallyImmediate()`.
   */
  unique(columns: string | string[], name?: string, algorithm?: string): IndexBuilder {
    return new IndexBuilder(this.addIndex('unique', columns, name, algorithm))
  }

  /** Declare a FULLTEXT index (MySQL/Postgres; SQLite/SQL Server throw a clear unsupported error at compile time). `->language()` sets the Postgres search configuration. */
  fullText(columns: string | string[], name?: string, algorithm?: string): IndexBuilder {
    return new IndexBuilder(this.addIndex('fullText', columns, name, algorithm))
  }

  /** Declare a SPATIAL index (MySQL/Postgres/SQL Server; SQLite throws at compile time). `operatorClass` is Postgres' GiST operator class. */
  spatialIndex(columns: string | string[], name?: string, operatorClass?: string): IndexBuilder {
    return new IndexBuilder(this.addIndex('spatialIndex', columns, name, undefined, operatorClass))
  }

  /**
   * Declare an HNSW approximate-nearest-neighbour index over a {@link Blueprint.vector} column
   * (Postgres/pgvector only; the `->vectorIndex()` equivalent) — defaults to the `hnsw` algorithm
   * and `vector_cosine_ops` operator class, matching Laravel; other dialects throw at compile
   * time (see {@link PostgresSchemaGrammar.compileIndex}).
   */
  vectorIndex(column: string, name?: string): IndexBuilder {
    return new IndexBuilder(this.addIndex('vectorIndex', column, name, 'hnsw', 'vector_cosine_ops'))
  }

  /**
   * Declare a raw-expression index (the `->rawIndex()` equivalent, Blueprint.php:724) — a
   * functional index (`LOWER(email)`) or anything else a plain column list can't express.
   * `expression` is inlined as-is (raw SQL), the same trust boundary as `virtualAs()`/
   * `default(raw(...))`. Always a plain (non-unique) index, matching Laravel's
   * `$this->index([new Expression($expression)], $name)`.
   */
  rawIndex(expression: string, name: string): void {
    this.indexes.push({ type: 'index', columns: [expression], name, raw: true })
  }

  private addIndex(
    type: IndexType,
    columns: string | string[],
    name?: string,
    algorithm?: string,
    operatorClass?: string,
  ): IndexDefinition {
    const cols = typeof columns === 'string' ? [columns] : columns
    const suffix = type === 'spatialIndex' ? 'spatialindex' : type.toLowerCase()
    const definition: IndexDefinition = {
      type,
      columns: cols,
      name: name ?? defaultIndexName(this.table, cols, suffix),
    }
    if (algorithm !== undefined) definition.algorithm = algorithm
    if (operatorClass !== undefined) definition.operatorClass = operatorClass
    this.indexes.push(definition)
    return definition
  }

  /**
   * Declare a table-level (composite, or explicitly-named single-column) primary key — the
   * `->primary()` equivalent. Marking two columns `.primary()` individually instead (the
   * column-level modifier) emits two competing inline `PRIMARY KEY` clauses that every dialect but
   * SQLite rejects outright — a pivot table is the first place anyone hits it; this always
   * compiles to the one `PRIMARY KEY (...)` clause a composite key needs. Compiled separately from
   * {@link collectIndexes} — see {@link primaryKeys} — since, unlike `index()`/`unique()`/etc., a
   * primary key is never its own `CREATE INDEX`-style statement in any dialect.
   */
  primary(columns: string | string[], name?: string): void {
    this.addIndex('primary', columns, name)
  }

  /** Every index to create: explicit table-level ones plus column-level `->index()` requests. */
  collectIndexes(): IndexDefinition[] {
    const fromColumns = this.columns.flatMap((column): IndexDefinition[] => {
      if (column.indexRequested === false) return []
      const name =
        typeof column.indexRequested === 'string'
          ? column.indexRequested
          : defaultIndexName(this.table, [column.name], 'index')
      return [{ type: 'index', columns: [column.name], name }]
    })
    // A table-level `.primary()` is excluded here: unlike every other index kind, it is never a
    // standalone `CREATE INDEX`-style statement — see `primaryKeys()`.
    const tableIndexes = this.indexes.filter((index) => index.type !== 'primary')
    return [...tableIndexes, ...fromColumns, ...this.collectNamedColumnIndexes()]
  }

  /**
   * Table-level primary keys declared via {@link primary} — compiled separately from
   * {@link collectIndexes} (see `SchemaGrammar.compileCreate`/`compileAddPrimaryKey`).
   */
  primaryKeys(): IndexDefinition[] {
    return this.indexes.filter((index) => index.type === 'primary')
  }

  /**
   * Column-level `unique(name)`/`fullText(name)`/`spatialIndex(name)` requests — collected
   * separately from {@link collectIndexes}'s `fromColumns` above, which only ever handles
   * `->index()`. A bare, unnamed `.unique()` is deliberately left OUT of this list: it stays the
   * existing inline `UNIQUE` column constraint (`ColumnDefinition.isUnique`, compiled inline by
   * every grammar's `compileColumn`), so every already-passing test asserting that inline SQL
   * keeps compiling unchanged. `fullText`/`spatialIndex` have no inline column-level form on any
   * grammar here, so a bare call (`true`) is always folded in with a generated default name —
   * there is no existing inline behaviour of theirs to preserve.
   */
  private collectNamedColumnIndexes(): IndexDefinition[] {
    const entries: IndexDefinition[] = []
    for (const column of this.columns) {
      if (typeof column.uniqueIndexRequested === 'string') {
        entries.push({
          type: 'unique',
          columns: [column.name],
          name: column.uniqueIndexRequested,
        })
      }
      if (column.fullTextIndexRequested !== false) {
        const name =
          typeof column.fullTextIndexRequested === 'string'
            ? column.fullTextIndexRequested
            : defaultIndexName(this.table, [column.name], 'fulltext')
        entries.push({ type: 'fullText', columns: [column.name], name })
      }
      if (column.spatialIndexRequested !== false) {
        const name =
          typeof column.spatialIndexRequested === 'string'
            ? column.spatialIndexRequested
            : defaultIndexName(this.table, [column.name], 'spatialindex')
        entries.push({ type: 'spatialIndex', columns: [column.name], name })
      }
    }
    return entries
  }

  // --- Structural commands ------------------------------------------------------

  /** Drop one or more columns (the `->dropColumn()` equivalent). */
  dropColumn(columns: string | string[]): void {
    this.commands.push({
      type: 'dropColumn',
      columns: typeof columns === 'string' ? [columns] : columns,
    })
  }

  /** Rename a column (the `->renameColumn()` equivalent; both dialects support RENAME COLUMN). */
  renameColumn(from: string, to: string): void {
    this.commands.push({ type: 'renameColumn', from, to })
  }

  /** Drop an index by name, or by columns using the default naming (the `->dropIndex()` equivalent). */
  dropIndex(index: string | string[]): void {
    this.commands.push({ type: 'dropIndex', name: this.resolveIndexName(index, 'index') })
  }

  /** Drop a unique index by name or columns (the `->dropUnique()` equivalent). */
  dropUnique(index: string | string[]): void {
    this.commands.push({ type: 'dropUnique', name: this.resolveIndexName(index, 'unique') })
  }

  /** Drop the primary key (MySQL; SQLite throws at compile time) — the `->dropPrimary()` equivalent. */
  dropPrimary(name?: string): void {
    this.commands.push({ type: 'dropPrimary', name: name ?? null })
  }

  /** Drop a foreign key by name or columns (MySQL; SQLite throws) — the `->dropForeign()` equivalent. */
  dropForeign(index: string | string[]): void {
    this.commands.push({ type: 'dropForeign', name: this.resolveIndexName(index, 'foreign') })
  }

  /** Rename an index (MySQL `RENAME INDEX`; SQLite throws) — the `->renameIndex()` equivalent. */
  renameIndex(from: string, to: string): void {
    this.commands.push({ type: 'renameIndex', from, to })
  }

  private resolveIndexName(index: string | string[], suffix: string): string {
    return typeof index === 'string' ? index : defaultIndexName(this.table, index, suffix)
  }

  // --- Table options -----------------------------------------------------------

  /** Create the table as TEMPORARY (the `->temporary()` equivalent). */
  temporary(): void {
    this.isTemporary = true
  }

  /** Set the storage engine (MySQL only) — the `$table->engine` equivalent. */
  engine(name: string): void {
    this.engineName = name
  }

  /** Set the default character set (MySQL only) — the `$table->charset` equivalent. */
  charset(name: string): void {
    this.charsetName = name
  }

  /** Set the default collation (MySQL only) — the `$table->collation` equivalent. */
  collation(name: string): void {
    this.collationName = name
  }

  /**
   * Rename this table to `to` (the `->rename()` equivalent) — bread-and-butter DDL the port had no
   * workaround for until now. {@link Schema.table} runs the rename first, before any other queued
   * column/foreign-key/index/command work, since those must address the table by whichever name it
   * has at that point and every other queued action here is keyed off the *old* name.
   */
  rename(to: string): void {
    this.renameToTable = to
  }

  // --- Composite drops ---------------------------------------------------------
  // The reversing half of the composite adders above (`timestamps()`, `softDeletes()`,
  // `rememberToken()`, `morphs()`) and of `foreignId().constrained()` — Laravel's
  // `Blueprint.php` lines 512 and 568-622. Without these, a `down()` that undoes one of those
  // composites had to spell out its column names by hand.

  /** Drop the `created_at`/`updated_at` columns (the `->dropTimestamps()` equivalent). */
  dropTimestamps(): void {
    this.dropColumn(['created_at', 'updated_at'])
  }

  /** The tz-aware twin of {@link dropTimestamps}; an alias, as documented. */
  dropTimestampsTz(): void {
    this.dropTimestamps()
  }

  /** Drop the soft-delete column (the `->dropSoftDeletes()` equivalent). */
  dropSoftDeletes(column = 'deleted_at'): void {
    this.dropColumn(column)
  }

  /** The tz-aware twin of {@link dropSoftDeletes}; an alias, as documented. */
  dropSoftDeletesTz(column = 'deleted_at'): void {
    this.dropSoftDeletes(column)
  }

  /** Drop the `remember_token` column (the `->dropRememberToken()` equivalent). */
  dropRememberToken(): void {
    this.dropColumn('remember_token')
  }

  /**
   * Drop the `{name}_type`/`{name}_id` columns and their composite index (the `->dropMorphs()`
   * equivalent). The index is dropped first, matching Laravel: dropping the columns first would
   * leave a dangling index on a name/column-set that no longer exists on some dialects.
   */
  dropMorphs(name: string, indexName?: string): void {
    this.dropIndex(indexName ?? [`${name}_type`, `${name}_id`])
    this.dropColumn([`${name}_type`, `${name}_id`])
  }

  /**
   * Drop a `foreignId()`/`constrained()`-declared column together with its foreign key (the
   * `->dropConstrainedForeignId()` equivalent). The constraint is dropped first and the column
   * second — MySQL, Postgres and SQL Server alike refuse to drop a column a live foreign key
   * still references, so reversing the order here makes the drop fail.
   */
  dropConstrainedForeignId(column: string): void {
    this.dropForeign([column])
    this.dropColumn(column)
  }

  /** Drop a FULLTEXT index by name or columns (MySQL/Postgres; SQLite/SQL Server throw at compile time) — the `->dropFullText()` equivalent. */
  dropFullText(index: string | string[]): void {
    this.commands.push({ type: 'dropFullText', name: this.resolveIndexName(index, 'fulltext') })
  }

  /** Drop a SPATIAL index by name or columns (MySQL/Postgres/SQL Server; SQLite throws) — the `->dropSpatialIndex()` equivalent. */
  dropSpatialIndex(index: string | string[]): void {
    this.commands.push({
      type: 'dropSpatialIndex',
      name: this.resolveIndexName(index, 'spatialindex'),
    })
  }

  /**
   * Set the table's comment (the `->comment()` equivalent) — compiled as its own statement, run
   * right after CREATE (see {@link compileCreateStatements}), on MySQL/Postgres only; every other
   * dialect has no table-comment DDL and throws a clear error at compile time instead of silently
   * doing nothing (see {@link SchemaGrammar.compileTableComment}).
   */
  comment(text: string): void {
    this.commentText = text
  }

  /**
   * Compile every statement this blueprint would run, without executing them (the `->toSql()`
   * equivalent) — what a migration runner's `--pretend`/dry-run mode needs. Shares its
   * compilation with {@link Schema.create}/{@link Schema.table} (via
   * {@link compileCreateStatements}/{@link compileTableStatements}), so a dry run can never list
   * different SQL than a real run would execute.
   *
   * @param mode Whether this blueprint is shaped like a `Schema.create()` call or a `Schema.table()`
   *             call — this port has no single command queue that records which, unlike Laravel's
   *             `creating()` check, so the caller states it explicitly.
   */
  toSql(grammar: SchemaGrammar, mode: 'create' | 'table' = 'create'): string[] {
    return mode === 'create'
      ? compileCreateStatements(this.table, this, grammar)
      : compileTableStatements(this.table, this, grammar)
  }
}

/**
 * `SchemaGrammar` — compiles a {@link Blueprint} into SQLite DDL (the
 * `Illuminate\Database\Schema\Grammars\SQLiteGrammar` equivalent). Pure: it holds no state.
 */
export class SchemaGrammar {
  /** Wrap an identifier in double quotes, escaping embedded quotes. */
  wrap(identifier: string): string {
    return `"${identifier.replaceAll('"', '""')}"`
  }

  /** Map a logical {@link ColumnType} to its SQLite type affinity. */
  typeAffinity(type: ColumnType): 'INTEGER' | 'TEXT' | 'REAL' | 'BLOB' {
    switch (type) {
      case 'integer':
      case 'bigInteger':
      case 'tinyInteger':
      case 'smallInteger':
      case 'mediumInteger':
      case 'boolean':
      case 'year':
      case 'increments':
      case 'tinyIncrements':
      case 'smallIncrements':
      case 'mediumIncrements':
      case 'bigIncrements': {
        return 'INTEGER'
      }
      case 'string':
      case 'char':
      case 'text':
      case 'tinyText':
      case 'mediumText':
      case 'longText':
      case 'uuid':
      case 'ulid':
      case 'json':
      case 'jsonb':
      case 'date':
      case 'dateTime':
      case 'dateTimeTz':
      case 'timestamp':
      case 'timestampTz':
      case 'time':
      case 'timeTz':
      case 'ipAddress':
      case 'macAddress':
      case 'enum':
      case 'set': {
        return 'TEXT'
      }
      case 'float':
      case 'double':
      case 'decimal': {
        return 'REAL'
      }
      case 'binary': {
        return 'BLOB'
      }
      case 'geometry':
      case 'geography':
      case 'vector':
      case 'tsvector': {
        // No affinity of their own — SQLite has no native equivalent for any of the four. A
        // caller that reaches this base-class fallback (bypassing `SqliteSchemaGrammar.columnType`'s
        // explicit per-type handling) gets a plain, unenforced TEXT column rather than a compile
        // error, consistent with how this base class treats everything else it doesn't specialise.
        return 'TEXT'
      }
    }
  }

  /**
   * Render a literal DEFAULT value into its SQL form (quote strings, 1/0 for booleans) — or, for a
   * raw `Expression` (`default(raw('gen_random_uuid()'))`), emit it unquoted verbatim, matching
   * Laravel's grammars, which special-case an `Expression` default the same way.
   */
  formatDefault(value: DefaultValue): string {
    if (isExpression(value)) return value.toString()
    if (value === null) return 'null'
    if (typeof value === 'boolean') return value ? '1' : '0'
    if (typeof value === 'number' || typeof value === 'bigint') return String(value)
    return `'${value.replaceAll("'", "''")}'`
  }

  /** Quote one enum/set member as a SQL string literal. */
  protected quoteValue(value: string): string {
    return `'${value.replaceAll("'", "''")}'`
  }

  /** Compile a single column definition into its DDL fragment (without a trailing comma). */
  compileColumn(column: ColumnDefinition): string {
    // A `computed()` column has no declared base type anywhere but SQL Server (see
    // SqlServerSchemaGrammar.compileColumn's early `AS (expr)` return below) — Laravel's own
    // `typeComputed()` throws on every other grammar too, rather than silently emitting nothing.
    if (column.computedExpression !== undefined) {
      throw new Error(
        `SQLite requires a real column type for a generated column (attempted "computed" on "${column.name}"); use storedAs()/virtualAs() on a normal column type instead — computed() with no declared type is SQL Server only.`,
      )
    }
    const parts = [
      `${this.wrap(column.name)} ${column.rawDefinition ?? this.typeAffinity(column.type)}`,
    ]

    if (column.isPrimary) {
      parts.push('PRIMARY KEY')
      if (column.isAutoIncrement) parts.push('AUTOINCREMENT')
    }

    if (!column.isNullable && !column.isPrimary) parts.push('NOT NULL')

    // A generated column computes its own value, so a DEFAULT on one is rejected outright by
    // SQLite, MySQL and Postgres alike. Guarding here rather than trusting the caller: the two
    // are set through separate fluent methods, so `.default(2).virtualAs('...')` reads perfectly
    // reasonable at the call site and produced DDL no database would accept.
    const isGenerated =
      column.storedAsExpression !== undefined || column.virtualAsExpression !== undefined

    if (!isGenerated) {
      if (column.isUseCurrent) {
        parts.push('DEFAULT CURRENT_TIMESTAMP')
      } else if (column.defaultValue !== undefined) {
        parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
      }
    }

    if (column.isUnique && !column.isPrimary) parts.push('UNIQUE')

    // An enum is TEXT constrained to its members; SQLite has no native ENUM type.
    if (column.type === 'enum' && column.parameters.allowed) {
      const members = column.parameters.allowed.map((v) => this.quoteValue(v)).join(', ')
      parts.push(`CHECK (${this.wrap(column.name)} in (${members}))`)
    }

    if (column.storedAsExpression !== undefined) {
      parts.push(`GENERATED ALWAYS AS (${column.storedAsExpression}) STORED`)
    } else if (column.virtualAsExpression !== undefined) {
      parts.push(`GENERATED ALWAYS AS (${column.virtualAsExpression}) VIRTUAL`)
    }

    return parts.join(' ')
  }

  /** Compile a single foreign-key constraint into a `FOREIGN KEY(...) REFERENCES ...` clause. */
  compileForeignKey(foreign: ForeignKeyDefinition): string {
    const columns = foreign.columns.map((c) => this.wrap(c)).join(', ')
    const references = foreign.referencesColumns.map((c) => this.wrap(c)).join(', ')
    let clause = `FOREIGN KEY(${columns}) REFERENCES ${this.wrap(foreign.onTable)}(${references})`
    if (foreign.onDeleteAction) clause += ` ON DELETE ${foreign.onDeleteAction}`
    if (foreign.onUpdateAction) clause += ` ON UPDATE ${foreign.onUpdateAction}`
    return clause
  }

  /**
   * Compile an `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY (...) REFERENCES ...` for an
   * existing table (the `compileForeign` equivalent) — the alter-time counterpart to
   * {@link compileForeignKey}, which only ever runs inline inside a `CREATE TABLE`. Without this,
   * `Schema.table()` had no way to compile a foreign key added to a live table: it read only
   * `blueprint.columns`/`compileIndexes`/`compileCommands` and never `blueprint.foreignKeys`, so
   * `schema.table('posts', t => t.foreignId('user_id').constrained())` added the column, threw
   * nothing, and created no constraint. MySQL, Postgres and SQL Server all share this exact form
   * (SQL Server has no `compileForeign` override in Laravel either); {@link SqliteSchemaGrammar}
   * overrides this to refuse, since SQLite has no `ALTER TABLE ... ADD CONSTRAINT` of any kind.
   */
  compileAddForeignKey(table: string, foreign: ForeignKeyDefinition): string {
    const columns = foreign.columns.map((c) => this.wrap(c)).join(', ')
    const references = foreign.referencesColumns.map((c) => this.wrap(c)).join(', ')
    let sql =
      `ALTER TABLE ${this.wrap(table)} ADD CONSTRAINT ${this.wrap(foreign.name)} ` +
      `FOREIGN KEY (${columns}) REFERENCES ${this.wrap(foreign.onTable)} (${references})`
    if (foreign.onDeleteAction) sql += ` ON DELETE ${foreign.onDeleteAction}`
    if (foreign.onUpdateAction) sql += ` ON UPDATE ${foreign.onUpdateAction}`
    return sql
  }

  /**
   * Compile a table-level `PRIMARY KEY (...)` clause for a `.primary()` declaration — inlined by
   * {@link compileCreate} at create time. SQL Server overrides this to add a `CONSTRAINT` name,
   * which the base form here (matching MySQL/Postgres) leaves unnamed.
   */
  protected compilePrimaryKeyClause(index: IndexDefinition): string {
    return `PRIMARY KEY (${index.columns.map((c) => this.wrap(c)).join(', ')})`
  }

  /**
   * Compile an `ALTER TABLE ... ADD PRIMARY KEY (...)` for an existing table (the `compilePrimary`
   * equivalent) — the alter-time counterpart to {@link compilePrimaryKeyClause}, which only ever
   * runs inline inside a `CREATE TABLE`. {@link SqliteSchemaGrammar} overrides this to refuse: a
   * SQLite primary key is part of the table's declared shape and can never be added to a live one.
   */
  compileAddPrimaryKey(table: string, index: IndexDefinition): string {
    return `ALTER TABLE ${this.wrap(table)} ADD ${this.compilePrimaryKeyClause(index)}`
  }

  /**
   * Compile a table comment (`Blueprint.comment()`). Only MySQL and Postgres have DDL for a table
   * comment (see their overrides); every other dialect — this base/SQLite class included — has
   * none, so this throws a clear error rather than silently compiling nothing, the same way Laravel
   * itself has no `compileTableComment()` on a grammar that doesn't support one.
   */
  compileTableComment(table: string, comment: string): string {
    throw new Error(
      `This SQL dialect has no table-comment DDL; Blueprint.comment(${JSON.stringify(comment)}) on "${table}" cannot be compiled.`,
    )
  }

  /**
   * Compile the statement(s) that seed each auto-incrementing/identity column's next value from
   * `->startingValue()`/`->from()` (the `compileAutoIncrementStartingValues` equivalent) — an
   * ordinary schema-migration step (seeding an id at 1000, or realigning ids after a data
   * migration), run once per blueprint right after its columns are created/altered. Only MySQL
   * ({@link MySqlSchemaGrammar.compileAutoIncrementStartingValues}) and Postgres
   * ({@link PostgresSchemaGrammar.compileAutoIncrementStartingValues}) override this: SQLite has
   * no portable way to reseed `sqlite_sequence` here, and SQL Server's equivalent
   * (`DBCC CHECKIDENT`) is deliberately not ported (see the package notes) — so the base default
   * is "nothing to run".
   */
  compileAutoIncrementStartingValues(_table: string, _blueprint: Blueprint): string[] {
    return []
  }

  /**
   * Compile `CREATE DATABASE <name>` (the `compileCreateDatabase` equivalent) — an ordinary
   * test-bootstrapping tool (spin up a scratch database, migrate it, tear it down), not part of
   * everyday schema work. This generic form, quoted through the concrete grammar's own
   * {@link wrap}, already produces correct DDL for MySQL/Postgres/SQL Server without any
   * dialect-specific override; {@link SqliteSchemaGrammar} overrides it to refuse instead, since a
   * SQLite "database" is a file the driver opens, not DDL.
   */
  compileCreateDatabase(name: string): string {
    return `CREATE DATABASE ${this.wrap(name)}`
  }

  /** Compile `DROP DATABASE IF EXISTS <name>` (the `compileDropDatabaseIfExists` equivalent) — see {@link compileCreateDatabase}. */
  compileDropDatabaseIfExists(name: string): string {
    return `DROP DATABASE IF EXISTS ${this.wrap(name)}`
  }

  /** Compile a `CREATE TABLE` statement from a blueprint (the `compileCreate` equivalent). */
  compileCreate(table: string, blueprint: Blueprint): string {
    const definitions = blueprint.columns.map((column) => this.compileColumn(column))
    for (const foreign of blueprint.foreignKeys) {
      definitions.push(this.compileForeignKey(foreign))
    }
    for (const primary of blueprint.primaryKeys()) {
      definitions.push(this.compilePrimaryKeyClause(primary))
    }
    const temporary = blueprint.isTemporary ? 'TEMPORARY ' : ''
    return `CREATE ${temporary}TABLE ${this.wrap(table)} (${definitions.join(', ')})`
  }

  /** Compile a `CREATE TABLE IF NOT EXISTS` statement from a blueprint. */
  compileCreateIfNotExists(table: string, blueprint: Blueprint): string {
    return this.compileCreate(table, blueprint).replace('TABLE ', 'TABLE IF NOT EXISTS ')
  }

  /** Compile a `DROP TABLE` statement (the `compileDrop` equivalent). */
  compileDrop(table: string): string {
    return `DROP TABLE ${this.wrap(table)}`
  }

  /** Compile a `DROP TABLE IF EXISTS` statement (the `compileDropIfExists` equivalent). */
  compileDropIfExists(table: string): string {
    return `DROP TABLE IF EXISTS ${this.wrap(table)}`
  }

  /**
   * Compile the statement(s) that drop every one of `tables` (the `compileDropAllTables`
   * equivalent, used by `migrate:fresh`). SQLite has no multi-table `DROP TABLE`, so this is one
   * `DROP TABLE IF EXISTS` per table; MySQL/Postgres override with a single combined statement.
   */
  compileDropAllTables(tables: readonly string[]): string[] {
    return tables.map((table) => this.compileDropIfExists(table))
  }

  /**
   * Compile a table-rename statement (the `compileRename` equivalent). Postgres and SQLite both
   * use this exact `ALTER TABLE ... RENAME TO ...` form (Laravel's `PostgresGrammar`/`SQLiteGrammar`
   * agree letter for letter, so neither overrides this); MySQL and SQL Server do, with their own
   * syntax below.
   */
  compileRename(from: string, to: string): string {
    return `ALTER TABLE ${this.wrap(from)} RENAME TO ${this.wrap(to)}`
  }

  /**
   * Compile the statement that disables foreign-key enforcement (the
   * `compileDisableForeignKeyConstraints` equivalent) — SQLite's `foreign_keys` pragma is
   * connection-scoped and off by default, but a driver may have turned it on, so this is compiled
   * unconditionally rather than assumed.
   */
  compileDisableForeignKeyConstraints(): string {
    return 'PRAGMA foreign_keys = OFF'
  }

  /** Compile the statement that re-enables foreign-key enforcement. */
  compileEnableForeignKeyConstraints(): string {
    return 'PRAGMA foreign_keys = ON'
  }

  /**
   * Compile an `ALTER TABLE ... ADD COLUMN` statement for the single column on `blueprint`
   * (SQLite supports adding one column per statement; the `compileAdd` equivalent).
   */
  compileAdd(table: string, blueprint: Blueprint): string {
    const column = blueprint.columns[0]
    if (!column) throw new Error('compileAdd requires exactly one column on the blueprint.')
    return `ALTER TABLE ${this.wrap(table)} ADD COLUMN ${this.compileColumn(column)}`
  }

  /**
   * Compile a `->change()` column alteration. SQLite cannot alter an existing column in place —
   * Laravel recreates the table through doctrine-style shadow copies; this port throws a clear
   * error instead. MySQL overrides this with `ALTER TABLE … MODIFY`.
   */
  compileChange(table: string, column: ColumnDefinition): string[] {
    throw new Error(
      `SQLite cannot alter existing columns (attempted to change "${column.name}" on "${table}"); recreate the table instead.`,
    )
  }

  /** Compile every index the blueprint declares into `CREATE INDEX`-style statements. */
  compileIndexes(table: string, blueprint: Blueprint): string[] {
    return blueprint.collectIndexes().map((index) => this.compileIndex(table, index))
  }

  /** Compile one index. SQLite supports plain and unique indexes only. */
  compileIndex(table: string, index: IndexDefinition): string {
    // A `->rawIndex()` expression is raw SQL, not an identifier — wrapping it in quotes the way an
    // ordinary column name is wrapped would quote the whole expression as a single (wrong) name.
    const columns = index.raw
      ? index.columns.join(', ')
      : index.columns.map((c) => this.wrap(c)).join(', ')
    switch (index.type) {
      case 'index': {
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
      }
      case 'unique': {
        return `CREATE UNIQUE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
      }
      case 'fullText': {
        throw new Error('SQLite does not support FULLTEXT indexes; use MySQL for fullText().')
      }
      case 'spatialIndex': {
        throw new Error('SQLite does not support SPATIAL indexes; use MySQL for spatialIndex().')
      }
      case 'vectorIndex': {
        throw new Error(
          'SQLite does not support vector indexes; use Postgres with pgvector for vectorIndex().',
        )
      }
      case 'primary': {
        // Never reached: `Blueprint.collectIndexes()` excludes `'primary'` entries — a table-level
        // primary key is compiled separately, via `Blueprint.primaryKeys()` and each grammar's own
        // `compileCreate`/primary-key handling, never as a standalone `CREATE INDEX`.
        throw new Error('Internal error: a primary-key IndexDefinition reached compileIndex().')
      }
    }
  }

  /** Compile every queued structural command into its statements. */
  compileCommands(table: string, blueprint: Blueprint): string[] {
    return blueprint.commands.flatMap((command) => this.compileCommand(table, command))
  }

  /** Compile one structural command — the SQLite forms; MySQL overrides several. */
  compileCommand(table: string, command: SchemaCommand): string[] {
    switch (command.type) {
      case 'dropColumn': {
        return command.columns.map(
          (column) => `ALTER TABLE ${this.wrap(table)} DROP COLUMN ${this.wrap(column)}`,
        )
      }
      case 'renameColumn': {
        return [
          `ALTER TABLE ${this.wrap(table)} RENAME COLUMN ${this.wrap(command.from)} TO ${this.wrap(command.to)}`,
        ]
      }
      case 'dropIndex':
      case 'dropUnique': {
        return [`DROP INDEX ${this.wrap(command.name)}`]
      }
      case 'dropPrimary': {
        throw new Error('SQLite cannot drop a primary key; recreate the table instead.')
      }
      case 'dropForeign': {
        throw new Error('SQLite cannot drop a foreign key; recreate the table instead.')
      }
      case 'renameIndex': {
        throw new Error('SQLite cannot rename an index; drop and recreate it instead.')
      }
      case 'dropFullText': {
        throw new Error('SQLite does not support FULLTEXT indexes; use MySQL for fullText().')
      }
      case 'dropSpatialIndex': {
        throw new Error('SQLite does not support SPATIAL indexes; use MySQL for spatialIndex().')
      }
    }
  }
}

/** The spatial subtypes MySQL/MariaDB recognise as their own column-type keyword (`->geometry($col, $subtype)`). */
const MYSQL_GEOMETRY_SUBTYPES: ReadonlySet<string> = new Set([
  'point',
  'linestring',
  'polygon',
  'geometrycollection',
  'multipoint',
  'multilinestring',
  'multipolygon',
])

/**
 * `MySqlSchemaGrammar` — compiles a {@link Blueprint} into MySQL/MariaDB DDL (the
 * `Illuminate\Database\Schema\Grammars\MySqlGrammar` equivalent). Unlike the SQLite base — which
 * leans on type affinity — MySQL needs concrete column types (`VARCHAR(n)`, `BIGINT`, `TINYINT(1)`,
 * `DATETIME`, …), `AUTO_INCREMENT`, backtick-quoted identifiers, and an `ENGINE`/charset suffix.
 */
export class MySqlSchemaGrammar extends SchemaGrammar {
  /** Wrap an identifier in backticks, escaping any embedded backtick. */
  override wrap(identifier: string): string {
    return `\`${identifier.replaceAll('`', '``')}\``
  }

  /** Map a logical {@link ColumnType} (with its parameters) to a concrete MySQL column type. */
  columnType(column: ColumnDefinition): string {
    const { length, precision, scale, allowed } = column.parameters
    let type: string
    switch (column.type) {
      case 'bigInteger':
      case 'bigIncrements': {
        type = 'BIGINT'
        break
      }
      // `increments()` is Laravel's 4-byte auto-increment — INT, not BIGINT (that's
      // `bigIncrements()`/`id()` above). The two used to share one internal type, mapped to
      // BIGINT, so `increments('code')` silently gave an 8-byte column where a 4-byte one was
      // asked for.
      case 'integer':
      case 'increments': {
        type = 'INT'
        break
      }
      case 'tinyInteger':
      case 'tinyIncrements': {
        type = 'TINYINT'
        break
      }
      case 'smallInteger':
      case 'smallIncrements': {
        type = 'SMALLINT'
        break
      }
      case 'mediumInteger':
      case 'mediumIncrements': {
        type = 'MEDIUMINT'
        break
      }
      case 'boolean': {
        type = 'TINYINT(1)'
        break
      }
      case 'string': {
        type = `VARCHAR(${String(length ?? 255)})`
        break
      }
      case 'char': {
        type = `CHAR(${String(length ?? 255)})`
        break
      }
      case 'text': {
        type = 'TEXT'
        break
      }
      case 'tinyText': {
        type = 'TINYTEXT'
        break
      }
      case 'mediumText': {
        type = 'MEDIUMTEXT'
        break
      }
      case 'longText': {
        type = 'LONGTEXT'
        break
      }
      case 'uuid': {
        type = 'CHAR(36)'
        break
      }
      case 'ulid': {
        type = `CHAR(${String(length ?? 26)})`
        break
      }
      case 'json':
      case 'jsonb': {
        type = 'JSON'
        break
      }
      case 'date': {
        type = 'DATE'
        break
      }
      // MySQL has no timezone-aware date/time type at all, so the Tz forms fall back to their
      // plain twin's keyword — a documented no-op, unlike aliasing them at the Blueprint level
      // (see dateTimeTz()), which broke Postgres for the exact same pair.
      case 'dateTime':
      case 'dateTimeTz': {
        type = precision === undefined ? 'DATETIME' : `DATETIME(${String(precision)})`
        break
      }
      case 'timestamp':
      case 'timestampTz': {
        type = precision === undefined ? 'TIMESTAMP' : `TIMESTAMP(${String(precision)})`
        break
      }
      case 'time':
      case 'timeTz': {
        type = precision === undefined ? 'TIME' : `TIME(${String(precision)})`
        break
      }
      case 'year': {
        type = 'YEAR'
        break
      }
      case 'binary': {
        // Sized only when `length` is given (`->binary($column, $length, $fixed)`); otherwise the
        // existing plain BLOB, unchanged.
        type =
          length === undefined
            ? 'BLOB'
            : column.parameters.fixed
              ? `BINARY(${String(length)})`
              : `VARBINARY(${String(length)})`
        break
      }
      case 'float': {
        // MySQL's FLOAT(p) takes a bit-precision (unlike DECIMAL's total/places), and only applies
        // when one is explicitly requested; otherwise this port's existing DOUBLE mapping stands.
        type = precision === undefined ? 'DOUBLE' : `FLOAT(${String(precision)})`
        break
      }
      case 'double': {
        type = 'DOUBLE'
        break
      }
      case 'decimal': {
        type = `DECIMAL(${String(precision ?? 8)}, ${String(scale ?? 2)})`
        break
      }
      case 'ipAddress': {
        type = 'VARCHAR(45)'
        break
      }
      case 'macAddress': {
        type = 'VARCHAR(17)'
        break
      }
      case 'enum': {
        type = `ENUM(${(allowed ?? []).map((v) => this.quoteValue(v)).join(', ')})`
        break
      }
      case 'set': {
        type = `SET(${(allowed ?? []).map((v) => this.quoteValue(v)).join(', ')})`
        break
      }
      case 'geometry':
      case 'geography': {
        // MySQL/MariaDB have one spatial column family: a bare `geometry` column, or one of its
        // named subtypes (`point`, `polygon`, …) when `subtype` names one MySQL/MariaDB actually
        // has — an unrecognised subtype falls back to plain `geometry`, matching Laravel. There is
        // no separate geography type here (`geography()` compiles identically to `geometry()`).
        const subtypeRaw = column.parameters.subtype?.toLowerCase()
        const subtype =
          subtypeRaw !== undefined && MYSQL_GEOMETRY_SUBTYPES.has(subtypeRaw)
            ? subtypeRaw
            : undefined
        type = (subtype ?? 'geometry') + this.geometrySridSuffix(column.parameters.srid)
        break
      }
      case 'vector': {
        throw new Error(
          'MySQL/MariaDB have no native vector type in this port; use Postgres with pgvector for vector().',
        )
      }
      case 'tsvector': {
        throw new Error(
          'MySQL/MariaDB have no tsvector type; that is Postgres full-text search only.',
        )
      }
    }
    if (column.isUnsigned && this.isNumericType(column.type)) type += ' UNSIGNED'
    return type
  }

  /**
   * The spatial reference system suffix for a `geometry()`/`geography()` column with an `srid` —
   * MySQL's ` srid <n>`; {@link MariaDbSchemaGrammar} overrides this with MariaDB's own
   * ` ref_system_id=<n>` syntax for the same option.
   */
  protected geometrySridSuffix(srid: number | undefined): string {
    return srid ? ` srid ${String(srid)}` : ''
  }

  /** Whether a type accepts MySQL's `UNSIGNED` attribute. */
  protected isNumericType(type: ColumnType): boolean {
    return (
      type === 'integer' ||
      type === 'bigInteger' ||
      type === 'tinyInteger' ||
      type === 'smallInteger' ||
      type === 'mediumInteger' ||
      type === 'increments' ||
      type === 'tinyIncrements' ||
      type === 'smallIncrements' ||
      type === 'mediumIncrements' ||
      type === 'bigIncrements' ||
      type === 'decimal' ||
      type === 'double' ||
      type === 'float'
    )
  }

  /** Compile a single column into its MySQL DDL fragment (concrete type, AUTO_INCREMENT, etc.). */
  override compileColumn(column: ColumnDefinition): string {
    if (column.computedExpression !== undefined) {
      throw new Error(
        `MySQL requires a real column type for a generated column (attempted "computed" on "${column.name}"); use storedAs()/virtualAs() on a normal column type instead — computed() with no declared type is SQL Server only.`,
      )
    }
    const parts = [`${this.wrap(column.name)} ${column.rawDefinition ?? this.columnType(column)}`]

    if (column.charsetValue !== undefined) parts.push(`CHARACTER SET ${column.charsetValue}`)
    if (column.collationValue !== undefined) parts.push(`COLLATE ${column.collationValue}`)

    if (column.storedAsExpression !== undefined) {
      parts.push(`AS (${column.storedAsExpression}) STORED`)
    } else if (column.virtualAsExpression !== undefined) {
      parts.push(`AS (${column.virtualAsExpression}) VIRTUAL`)
    }

    parts.push(column.isNullable ? 'NULL' : 'NOT NULL')

    // A generated column computes its own value, so a DEFAULT on one is rejected outright by
    // SQLite, MySQL and Postgres alike. Guarding here rather than trusting the caller: the two
    // are set through separate fluent methods, so `.default(2).virtualAs('...')` reads perfectly
    // reasonable at the call site and produced DDL no database would accept.
    const isGenerated =
      column.storedAsExpression !== undefined || column.virtualAsExpression !== undefined

    if (!isGenerated) {
      if (column.isUseCurrent) {
        parts.push('DEFAULT CURRENT_TIMESTAMP')
      } else if (column.defaultValue !== undefined) {
        parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
      }
    }
    if (column.isUseCurrentOnUpdate) parts.push('ON UPDATE CURRENT_TIMESTAMP')
    if (column.isInvisible) parts.push('INVISIBLE')

    if (column.isAutoIncrement) parts.push('AUTO_INCREMENT')
    if (column.isPrimary) parts.push('PRIMARY KEY')
    if (column.isUnique && !column.isPrimary) parts.push('UNIQUE')

    if (column.commentText !== undefined) {
      parts.push(`COMMENT ${this.quoteValue(column.commentText)}`)
    }

    if (column.isFirst) parts.push('FIRST')
    else if (column.afterColumn !== undefined) parts.push(`AFTER ${this.wrap(column.afterColumn)}`)

    return parts.join(' ')
  }

  /** Compile a `CREATE TABLE`, appending the engine + charset suffix like Laravel. */
  override compileCreate(table: string, blueprint: Blueprint): string {
    const suffix =
      `ENGINE=${blueprint.engineName ?? 'InnoDB'} ` +
      `DEFAULT CHARSET=${blueprint.charsetName ?? 'utf8mb4'} ` +
      `COLLATE=${blueprint.collationName ?? 'utf8mb4_unicode_ci'}`
    return `${super.compileCreate(table, blueprint)} ${suffix}`
  }

  /** Compile `ALTER TABLE ... COMMENT = '...'` — MySQL's table comment, its own statement run
   * right after CREATE (see {@link compileCreateStatements}). */
  override compileTableComment(table: string, comment: string): string {
    return `ALTER TABLE ${this.wrap(table)} COMMENT = ${this.quoteValue(comment)}`
  }

  // compileChange() lives further down this class, alongside compileAdd()/compileAddForeignKey()
  // — all three share the `->instant()`/`->lock()` DDL-options suffix via `appendDdlOptions()`.

  /**
   * MySQL supports index/unique/fullText/spatialIndex via `CREATE [UNIQUE|FULLTEXT|SPATIAL]
   * INDEX`; `algorithm` (`->index($cols, $name, 'btree'|'hash')`) adds a `USING` clause. There is
   * no pgvector-style vector index and no standalone primary-key index (see the base class'
   * `compileIndex`'s `'primary'` case for why), so both throw.
   */
  override compileIndex(table: string, index: IndexDefinition): string {
    if (index.type === 'vectorIndex') {
      throw new Error(
        'MySQL/MariaDB have no pgvector-style vector index; use Postgres for vectorIndex().',
      )
    }
    if (index.type === 'primary') {
      throw new Error('Internal error: a primary-key IndexDefinition reached compileIndex().')
    }
    const columns = index.raw
      ? index.columns.join(', ')
      : index.columns.map((c) => this.wrap(c)).join(', ')
    const keyword = {
      index: 'INDEX',
      unique: 'UNIQUE INDEX',
      fullText: 'FULLTEXT INDEX',
      spatialIndex: 'SPATIAL INDEX',
    }[index.type]
    const using = index.algorithm ? ` USING ${index.algorithm}` : ''
    return `CREATE ${keyword} ${this.wrap(index.name)}${using} ON ${this.wrap(table)} (${columns})`
  }

  /** MySQL's structural commands — indexes/keys are dropped through `ALTER TABLE`. */
  override compileCommand(table: string, command: SchemaCommand): string[] {
    switch (command.type) {
      // MySQL drops FULLTEXT/SPATIAL indexes the same way as any other index — `ALTER TABLE …
      // DROP INDEX`; there is no separate `DROP FULLTEXT`/`DROP SPATIAL` form.
      case 'dropIndex':
      case 'dropUnique':
      case 'dropFullText':
      case 'dropSpatialIndex': {
        return [`ALTER TABLE ${this.wrap(table)} DROP INDEX ${this.wrap(command.name)}`]
      }
      case 'dropPrimary': {
        return [`ALTER TABLE ${this.wrap(table)} DROP PRIMARY KEY`]
      }
      case 'dropForeign': {
        return [`ALTER TABLE ${this.wrap(table)} DROP FOREIGN KEY ${this.wrap(command.name)}`]
      }
      case 'renameIndex': {
        return [
          `ALTER TABLE ${this.wrap(table)} RENAME INDEX ${this.wrap(command.from)} TO ${this.wrap(command.to)}`,
        ]
      }
      default: {
        return super.compileCommand(table, command)
      }
    }
  }

  /** MySQL drops several tables in one statement (the `compileDropAllTables` equivalent). */
  override compileDropAllTables(tables: readonly string[]): string[] {
    return [`DROP TABLE ${tables.map((table) => this.wrap(table)).join(', ')}`]
  }

  /** Compile `SET FOREIGN_KEY_CHECKS=0` — MySQL's session-scoped FK toggle. */
  override compileDisableForeignKeyConstraints(): string {
    return 'SET FOREIGN_KEY_CHECKS=0'
  }

  /** Compile `SET FOREIGN_KEY_CHECKS=1`. */
  override compileEnableForeignKeyConstraints(): string {
    return 'SET FOREIGN_KEY_CHECKS=1'
  }

  /** MySQL renames a table via `RENAME TABLE ... TO ...`, not `ALTER TABLE ... RENAME TO`. */
  override compileRename(from: string, to: string): string {
    return `RENAME TABLE ${this.wrap(from)} TO ${this.wrap(to)}`
  }

  /**
   * Append `->instant()`/`->lock()`'s DDL knobs to an `ALTER TABLE` statement — MySQL's
   * `ALGORITHM=INSTANT`/`LOCK=<mode>` clauses for altering a large production table without a
   * full table rebuild or a blocking metadata lock. Shared by every MySQL `ALTER TABLE` this
   * grammar compiles for a single column ({@link compileAdd}/{@link compileChange}) or a foreign
   * key ({@link compileAddForeignKey}).
   */
  private appendDdlOptions(sql: string, instant: boolean, lock: string | undefined): string {
    let result = sql
    if (instant) result += ', ALGORITHM=INSTANT'
    if (lock) result += `, LOCK=${lock.toUpperCase()}`
    return result
  }

  /** Compile `ALTER TABLE ... ADD COLUMN`, honouring `->instant()`/`->lock()` (the `compileAdd` equivalent). */
  override compileAdd(table: string, blueprint: Blueprint): string {
    const column = blueprint.columns[0]
    if (!column) throw new Error('compileAdd requires exactly one column on the blueprint.')
    const sql = `ALTER TABLE ${this.wrap(table)} ADD COLUMN ${this.compileColumn(column)}`
    return this.appendDdlOptions(sql, column.isInstant, column.lockMode)
  }

  /** Compile a `->change()` alteration as `ALTER TABLE … MODIFY <definition>`, honouring `->instant()`/`->lock()`. */
  override compileChange(table: string, column: ColumnDefinition): string[] {
    const sql = `ALTER TABLE ${this.wrap(table)} MODIFY ${this.compileColumn(column)}`
    return [this.appendDdlOptions(sql, column.isInstant, column.lockMode)]
  }

  /** Append `->lock()`'s DDL lock mode to an added foreign key, matching Laravel's `MySqlGrammar::compileForeign`. */
  override compileAddForeignKey(table: string, foreign: ForeignKeyDefinition): string {
    const sql = super.compileAddForeignKey(table, foreign)
    return foreign.lockMode ? `${sql}, LOCK=${foreign.lockMode.toUpperCase()}` : sql
  }

  /**
   * Compile `ALTER TABLE ... AUTO_INCREMENT = <n>` for whichever column carries a
   * `->startingValue()`/`->from()` (the `compileAutoIncrementStartingValues` equivalent) — MySQL
   * only ever has one `AUTO_INCREMENT` column per table, so at most one statement comes back.
   */
  override compileAutoIncrementStartingValues(table: string, blueprint: Blueprint): string[] {
    return blueprint.columns.flatMap((column) => {
      if (!column.isAutoIncrement || column.startingValueNumber === undefined) return []
      return [
        `ALTER TABLE ${this.wrap(table)} AUTO_INCREMENT = ${String(column.startingValueNumber)}`,
      ]
    })
  }
}

/**
 * `PostgresSchemaGrammar` — compiles a {@link Blueprint} into PostgreSQL DDL (the
 * `Illuminate\Database\Schema\Grammars\PostgresGrammar` equivalent). Double-quoted identifiers
 * come from the base; columns use concrete Postgres types (`BIGSERIAL` for increments, `JSONB`,
 * `INET`, `BYTEA`, …). Postgres has no `UNSIGNED`, `AFTER`/`FIRST`, or `ON UPDATE
 * CURRENT_TIMESTAMP`; those modifiers are documented no-ops here.
 *
 * `geometry()`/`geography()` compile to PostGIS' `geometry(subtype, srid)`/`geography(...)` types
 * and {@link Blueprint.vectorIndex} to an HNSW pgvector index; `vector()` compiles to pgvector's
 * `vector(dimensions)` type. Neither extension ships with core Postgres. This port takes the
 * documentation route rather than an `ensureExtensionExists()`-style helper that runs
 * `CREATE EXTENSION IF NOT EXISTS postgis`/`vector` on the caller's behalf: installing a native
 * extension is a superuser-ish operation gated by what the *server* has available (a managed
 * Postgres host may not offer it at all, or may offer it only pre-approved through its own
 * tooling), never something a migration should silently attempt and partially succeed at. So —
 * plainly — install PostGIS before using `geometry()`/`geography()`, and pgvector before using
 * `vector()`/`vectorIndex()`; this grammar only ever compiles the DDL that assumes they exist.
 */
export class PostgresSchemaGrammar extends SchemaGrammar {
  /** Map a logical {@link ColumnType} (with its parameters) to a concrete Postgres column type. */
  columnType(column: ColumnDefinition): string {
    const { length, precision, scale, allowed } = column.parameters
    switch (column.type) {
      case 'bigInteger': {
        return 'BIGINT'
      }
      case 'bigIncrements': {
        return 'BIGSERIAL'
      }
      case 'integer':
      case 'mediumInteger': {
        return 'INTEGER'
      }
      // `increments()` is a 4-byte auto-increment — SERIAL, not BIGSERIAL (that belongs to
      // `bigIncrements()`/`id()` above). Both used to share one internal type mapped to BIGSERIAL,
      // so `increments('code')` silently produced an 8-byte key.
      case 'increments':
      case 'mediumIncrements': {
        return 'SERIAL'
      }
      case 'tinyInteger':
      case 'smallInteger': {
        return 'SMALLINT'
      }
      case 'tinyIncrements':
      case 'smallIncrements': {
        return 'SMALLSERIAL'
      }
      case 'boolean': {
        return 'BOOLEAN'
      }
      case 'string': {
        return `VARCHAR(${String(length ?? 255)})`
      }
      case 'char': {
        return `CHAR(${String(length ?? 255)})`
      }
      case 'tinyText': {
        return 'VARCHAR(255)'
      }
      case 'text':
      case 'mediumText':
      case 'longText': {
        return 'TEXT'
      }
      case 'uuid': {
        return 'UUID'
      }
      case 'ulid': {
        return `CHAR(${String(length ?? 26)})`
      }
      case 'json': {
        return 'JSON'
      }
      case 'jsonb': {
        return 'JSONB'
      }
      case 'date': {
        return 'DATE'
      }
      case 'dateTime':
      case 'timestamp': {
        return precision === undefined ? 'TIMESTAMP' : `TIMESTAMP(${String(precision)})`
      }
      // The bug this port shipped with: `dateTimeTz()`/`timestampTz()` used to call straight into
      // `dateTime()`/`timestamp()` at the Blueprint level, so this grammar never saw a type that
      // told the two apart and always compiled `TIMESTAMP` — i.e. `WITHOUT TIME ZONE`. A value
      // written through it kept its wall-clock digits but silently lost its offset, which reads
      // fine right up until a client in a different zone reads it back, or a DST boundary makes an
      // hour of timestamps ambiguous. Now a distinct `ColumnType` reaches here and gets the real
      // `WITH TIME ZONE` form.
      case 'dateTimeTz':
      case 'timestampTz': {
        return precision === undefined
          ? 'TIMESTAMP WITH TIME ZONE'
          : `TIMESTAMP(${String(precision)}) WITH TIME ZONE`
      }
      case 'time': {
        return precision === undefined ? 'TIME' : `TIME(${String(precision)})`
      }
      case 'timeTz': {
        return precision === undefined
          ? 'TIME WITH TIME ZONE'
          : `TIME(${String(precision)}) WITH TIME ZONE`
      }
      case 'year': {
        return 'INTEGER'
      }
      case 'binary': {
        // Postgres' bytea has no length/fixed variant (unlike MySQL/SQL Server); ignored here,
        // matching Laravel's PostgresGrammar::typeBinary.
        return 'BYTEA'
      }
      case 'float': {
        return precision === undefined ? 'DOUBLE PRECISION' : `FLOAT(${String(precision)})`
      }
      case 'double': {
        return 'DOUBLE PRECISION'
      }
      case 'decimal': {
        return `DECIMAL(${String(precision ?? 8)}, ${String(scale ?? 2)})`
      }
      case 'ipAddress': {
        return 'INET'
      }
      case 'macAddress': {
        return 'MACADDR'
      }
      case 'enum': {
        // Laravel's Postgres enum: a varchar constrained to its members.
        const members = (allowed ?? []).map((v) => this.quoteValue(v)).join(', ')
        return `VARCHAR(255) CHECK (${this.wrap(column.name)} IN (${members}))`
      }
      case 'set': {
        throw new Error('PostgreSQL does not support SET columns; use enum() or an array type.')
      }
      case 'geometry': {
        // PostGIS, not core Postgres — see this class' docs for what this port does (and does
        // not do) about installing the extension.
        const subtype = column.parameters.subtype
        if (subtype === undefined) return 'geometry'
        const srid = column.parameters.srid
        return `geometry(${subtype.toLowerCase()}${srid ? `,${String(srid)}` : ''})`
      }
      case 'geography': {
        const subtype = column.parameters.subtype
        if (subtype === undefined) return 'geography'
        const srid = column.parameters.srid
        return `geography(${subtype.toLowerCase()}${srid ? `,${String(srid)}` : ''})`
      }
      case 'vector': {
        // pgvector, not core Postgres — same caveat as `geometry`/`geography` above.
        const dimensions = column.parameters.dimensions
        return dimensions === undefined ? 'vector' : `vector(${String(dimensions)})`
      }
      case 'tsvector': {
        return 'tsvector'
      }
    }
  }

  /** Postgres renders boolean defaults as `true`/`false` literals. */
  override formatDefault(value: DefaultValue): string {
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    return super.formatDefault(value)
  }

  /**
   * Compile `COMMENT ON TABLE ... IS '...'` — Postgres has no inline comment clause (unlike
   * MySQL's `ALTER TABLE ... COMMENT =`), so the comment is always its own statement, run right
   * after CREATE (see {@link compileCreateStatements}).
   */
  override compileTableComment(table: string, comment: string): string {
    return `COMMENT ON TABLE ${this.wrap(table)} IS ${this.quoteValue(comment)}`
  }

  /** Compile a single column into its Postgres DDL fragment. */
  override compileColumn(column: ColumnDefinition): string {
    if (column.computedExpression !== undefined) {
      throw new Error(
        `PostgreSQL requires a real column type for a generated column (attempted "computed" on "${column.name}"); use storedAs() on a normal column type instead — computed() with no declared type is SQL Server only.`,
      )
    }
    const parts = [`${this.wrap(column.name)} ${column.rawDefinition ?? this.columnType(column)}`]

    if (column.virtualAsExpression !== undefined) {
      throw new Error('PostgreSQL only supports stored generated columns; use storedAs().')
    }
    if (column.storedAsExpression !== undefined) {
      parts.push(`GENERATED ALWAYS AS (${column.storedAsExpression}) STORED`)
    }

    if (column.isPrimary) parts.push('PRIMARY KEY')
    // Every SERIAL/BIGSERIAL/SMALLSERIAL flavour (the whole increments family) is implicitly NOT
    // NULL; everything else gets it explicitly.
    const isSerial =
      column.type === 'increments' ||
      column.type === 'tinyIncrements' ||
      column.type === 'smallIncrements' ||
      column.type === 'mediumIncrements' ||
      column.type === 'bigIncrements'
    if (!column.isNullable && !column.isPrimary && !isSerial) {
      parts.push('NOT NULL')
    }

    // A generated column computes its own value, so a DEFAULT on one is rejected outright by
    // SQLite, MySQL and Postgres alike. Guarding here rather than trusting the caller: the two
    // are set through separate fluent methods, so `.default(2).virtualAs('...')` reads perfectly
    // reasonable at the call site and produced DDL no database would accept. (A virtual column
    // was already rejected above, so only a stored expression can make this one generated.)
    const isGenerated = column.storedAsExpression !== undefined

    if (!isGenerated) {
      if (column.isUseCurrent) {
        parts.push('DEFAULT CURRENT_TIMESTAMP')
      } else if (column.defaultValue !== undefined) {
        parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
      }
    }

    if (column.isUnique && !column.isPrimary) parts.push('UNIQUE')

    if (column.generatedAsExpression !== undefined) {
      const kind = column.isAlways ? 'ALWAYS' : 'BY DEFAULT'
      const expression =
        typeof column.generatedAsExpression === 'string' && column.generatedAsExpression.length > 0
          ? ` (${column.generatedAsExpression})`
          : ''
      parts.push(`GENERATED ${kind} AS IDENTITY${expression}`)
    }

    return parts.join(' ')
  }

  /** Postgres alters a column with discrete `ALTER COLUMN` statements (type + nullability). */
  override compileChange(table: string, column: ColumnDefinition): string[] {
    const target = `ALTER TABLE ${this.wrap(table)} ALTER COLUMN ${this.wrap(column.name)}`
    const statements = [
      `${target} TYPE ${this.columnType(column)}`,
      column.isNullable ? `${target} DROP NOT NULL` : `${target} SET NOT NULL`,
    ]
    return statements
  }

  /**
   * Postgres indexes: standard B-tree (optionally another `algorithm`/`CONCURRENTLY`), GIN over
   * `to_tsvector` for fulltext (`language` picks the search configuration), GIST for spatial, and
   * HNSW for a pgvector {@link Blueprint.vectorIndex}. A deferrable unique index compiles as a
   * table `CONSTRAINT` instead — see the `case 'unique'` branch — since only a constraint, not a
   * plain index, can be `DEFERRABLE`.
   */
  override compileIndex(table: string, index: IndexDefinition): string {
    if (index.type === 'primary') {
      throw new Error('Internal error: a primary-key IndexDefinition reached compileIndex().')
    }
    const columns = index.raw
      ? index.columns.join(', ')
      : index.columns.map((c) => this.wrap(c)).join(', ')
    const concurrently = index.online ? 'CONCURRENTLY ' : ''
    const using = index.algorithm ? ` USING ${index.algorithm}` : ''
    switch (index.type) {
      case 'index': {
        return `CREATE INDEX ${concurrently}${this.wrap(index.name)} ON ${this.wrap(table)}${using} (${columns})`
      }
      case 'unique': {
        // Only a table CONSTRAINT — not a plain index — can be DEFERRABLE, so `->deferrable()`
        // switches this to the `ADD CONSTRAINT ... UNIQUE` form Laravel always uses here; without
        // it, this stays the plain `CREATE UNIQUE INDEX` this port already compiled, now also
        // honouring `algorithm`/`online`/`nullsNotDistinct` when given.
        if (index.deferrable !== undefined) {
          let sql = `ALTER TABLE ${this.wrap(table)} ADD CONSTRAINT ${this.wrap(index.name)} UNIQUE (${columns})`
          sql += index.deferrable ? ' DEFERRABLE' : ' NOT DEFERRABLE'
          if (index.deferrable && index.initiallyImmediate !== undefined) {
            sql += index.initiallyImmediate ? ' INITIALLY IMMEDIATE' : ' INITIALLY DEFERRED'
          }
          return sql
        }
        const notDistinct = index.nullsNotDistinct ? ' NULLS NOT DISTINCT' : ''
        return `CREATE UNIQUE INDEX ${concurrently}${this.wrap(index.name)} ON ${this.wrap(table)}${using} (${columns})${notDistinct}`
      }
      case 'fullText': {
        const language = index.language ?? 'english'
        const vectors = index.columns
          .map((c) => `to_tsvector('${language}', ${this.wrap(c)})`)
          .join(' || ')
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} USING GIN ((${vectors}))`
      }
      case 'spatialIndex': {
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} USING GIST (${columns})`
      }
      case 'vectorIndex': {
        // Needs the pgvector extension installed — see the class docs on `columnType()`'s
        // `'vector'` case for what this port does (and does not do) about that.
        const algorithm = index.algorithm ?? 'hnsw'
        const opClass = index.operatorClass ?? 'vector_cosine_ops'
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} USING ${algorithm} (${columns} ${opClass})`
      }
    }
  }

  /** Postgres' structural commands — keys are constraints, indexes are first-class objects. */
  override compileCommand(table: string, command: SchemaCommand): string[] {
    switch (command.type) {
      case 'dropPrimary': {
        const name = command.name ?? `${table}_pkey`
        return [`ALTER TABLE ${this.wrap(table)} DROP CONSTRAINT ${this.wrap(name)}`]
      }
      case 'dropForeign': {
        return [`ALTER TABLE ${this.wrap(table)} DROP CONSTRAINT ${this.wrap(command.name)}`]
      }
      case 'renameIndex': {
        return [`ALTER INDEX ${this.wrap(command.from)} RENAME TO ${this.wrap(command.to)}`]
      }
      // Postgres drops any index — plain, unique, GIN-backed fulltext, or GIST-backed spatial —
      // the same way: it is a first-class catalog object addressed by name alone.
      case 'dropFullText':
      case 'dropSpatialIndex': {
        return [`DROP INDEX ${this.wrap(command.name)}`]
      }
      default: {
        return super.compileCommand(table, command)
      }
    }
  }

  /**
   * Postgres drops several tables in one statement, with `CASCADE` so a foreign key from one
   * dropped table to another doesn't block the drop — the `compileDropAllTables` equivalent.
   * Postgres has no session-wide "ignore FK errors" switch the way MySQL/SQLite do, so `CASCADE`
   * (not the enable/disable pair below) is what actually breaks a cycle between dropped tables.
   */
  override compileDropAllTables(tables: readonly string[]): string[] {
    return [`DROP TABLE ${tables.map((table) => this.wrap(table)).join(', ')} CASCADE`]
  }

  /**
   * Compile `SET CONSTRAINTS ALL DEFERRED` — Postgres defers constraint *checking* to end-of-
   * transaction rather than truly disabling it, kept for interface symmetry with MySQL/SQLite
   * (`Schema::disableForeignKeyConstraints()` still has to compile to *something* here); the
   * actual drop-order problem is solved by `CASCADE` in {@link compileDropAllTables}.
   */
  override compileDisableForeignKeyConstraints(): string {
    return 'SET CONSTRAINTS ALL DEFERRED'
  }

  /** Compile `SET CONSTRAINTS ALL IMMEDIATE`. */
  override compileEnableForeignKeyConstraints(): string {
    return 'SET CONSTRAINTS ALL IMMEDIATE'
  }

  /**
   * Append `->deferrable()`/`->initiallyImmediate()` to an added foreign key (Postgres only),
   * matching Laravel's `PostgresGrammar::compileForeign`.
   */
  override compileAddForeignKey(table: string, foreign: ForeignKeyDefinition): string {
    let sql = super.compileAddForeignKey(table, foreign)
    if (foreign.isDeferrable !== undefined) {
      sql += foreign.isDeferrable ? ' DEFERRABLE' : ' NOT DEFERRABLE'
      if (foreign.isDeferrable && foreign.initiallyImmediateValue !== undefined) {
        sql += foreign.initiallyImmediateValue ? ' INITIALLY IMMEDIATE' : ' INITIALLY DEFERRED'
      }
    }
    return sql
  }

  /**
   * Compile `select setval(pg_get_serial_sequence(...), <n>, false)` for whichever column carries
   * a `->startingValue()`/`->from()` (the `compileAutoIncrementStartingValues` equivalent) —
   * `pg_get_serial_sequence` looks up the sequence backing a `SERIAL`/`BIGSERIAL`/identity column
   * by name, so this works whether the column got there via `increments()` or `->generatedAs()`.
   * `false` (not the 3-arg `true` form) makes `<n>` itself the *next* value `nextval()` returns —
   * `startingValue(1000)` means "the first new row gets 1000", not 1001.
   */
  override compileAutoIncrementStartingValues(table: string, blueprint: Blueprint): string[] {
    return blueprint.columns.flatMap((column) => {
      if (!column.isAutoIncrement || column.startingValueNumber === undefined) return []
      return [
        `select setval(pg_get_serial_sequence(${this.quoteValue(this.wrap(table))}, ${this.quoteValue(column.name)}), ${String(column.startingValueNumber)}, false)`,
      ]
    })
  }
}

/**
 * `SqliteSchemaGrammar` — the real SQLite DDL compiler (the
 * `Illuminate\Database\Schema\Grammars\SQLiteGrammar` equivalent), superseding the base
 * {@link SchemaGrammar} above (which — as its class doc says — is a stand-in that throws on
 * anything SQLite can't express through a plain `ALTER TABLE`). SQLite's `ALTER TABLE` is almost
 * nonexistent: it can `ADD COLUMN`, and, since SQLite 3.35 (2021), `DROP COLUMN` and
 * `RENAME COLUMN` — nothing else. Changing a column's type/nullability/default, dropping a
 * primary key, and dropping a foreign key all have no `ALTER TABLE` form at all. Laravel's fix,
 * ported here as {@link compileRebuild}, is to rebuild the table: create a shadow table shaped
 * like the target state, copy every row across by column name, drop the original, and rename the
 * shadow into place, all with foreign-key checking switched off (SQLite checks FKs eagerly, and
 * the moment both tables hold matching rows mid-copy would otherwise trip a constraint).
 *
 * Unlike {@link MySqlSchemaGrammar}/{@link PostgresSchemaGrammar}, several methods here need more
 * than "the one column/command being compiled" — a rebuild needs the table's *entire* target
 * shape. But `Schema.table()` (below) only ever calls a grammar with one column or one command at
 * a time, and this grammar — like its base class — holds no {@link Connection} to introspect the
 * table's current columns itself. So `compileChange`/`dropPrimary`/`dropForeign` refuse with a
 * clear error pointing at {@link compileRebuild} rather than guessing (or, worse, compiling a
 * rebuild from a single column that would silently drop every other column's data); a caller that
 * has the full target shape in hand — typically a migration that already knows the table's
 * columns, or one that introspected them — calls {@link compileRebuild} directly.
 */
export class SqliteSchemaGrammar extends SchemaGrammar {
  /**
   * Map a logical {@link ColumnType} to the concrete SQLite type keyword Laravel emits for it.
   * SQLite only *cares* about the five affinities {@link typeAffinity} already computes (INTEGER,
   * TEXT, REAL, BLOB, NUMERIC — SQLite has no others), so this only special-cases the handful of
   * types where Laravel's literal keyword differs from that affinity's plain name (a `boolean`
   * column is declared `TINYINT(1)`, not `INTEGER`, for readability, even though both give it
   * INTEGER affinity; `decimal` is declared `NUMERIC`, not `REAL`, so SQLite doesn't silently round
   * it through floating point). Everything else falls through to {@link typeAffinity} unchanged —
   * this is deliberately not a second, parallel type map.
   */
  columnType(column: ColumnDefinition): string {
    switch (column.type) {
      case 'boolean': {
        return 'TINYINT(1)'
      }
      case 'string':
      case 'char':
      case 'uuid':
      case 'ulid':
      case 'ipAddress':
      case 'macAddress':
      case 'enum': {
        // Laravel's SQLite grammar declares all of these `varchar` (length is not meaningful to
        // SQLite's type system, so — matching Laravel — it is not rendered at all).
        return 'VARCHAR'
      }
      case 'date': {
        return 'DATE'
      }
      // SQLite ignores both precision and timezone-awareness for date/time types (there is no
      // SQL-level representation for either), matching Laravel's SQLiteGrammar — which aliases the
      // Tz forms to their plain twin the same way.
      case 'dateTime':
      case 'dateTimeTz':
      case 'timestamp':
      case 'timestampTz': {
        return 'DATETIME'
      }
      case 'time':
      case 'timeTz': {
        return 'TIME'
      }
      case 'float': {
        return 'FLOAT'
      }
      case 'double': {
        return 'DOUBLE'
      }
      case 'decimal': {
        return 'NUMERIC'
      }
      case 'geometry':
      case 'geography': {
        // SQLite has no spatial type system; Laravel's SQLiteGrammar declares a bare `geometry`
        // keyword regardless of subtype/SRID — enforcing either is the SpatiaLite extension's job
        // (if loaded), not this grammar's, matching how `enum`'s CHECK constraint above is the
        // only type here that actually enforces anything.
        return 'geometry'
      }
      case 'vector':
      case 'tsvector': {
        throw new Error(
          `SQLite has no native ${column.type} type (Laravel's own SQLiteGrammar has none either); ` +
            'use Postgres with pgvector/full-text search for vector()/tsvector().',
        )
      }
      default: {
        return this.typeAffinity(column.type)
      }
    }
  }

  /**
   * A table-level `PRIMARY KEY (...)` clause for whichever columns are marked primary, or
   * `undefined` when there is nothing to add. Skipped entirely when a column is both primary and
   * auto-incrementing: that one is declared `INTEGER PRIMARY KEY AUTOINCREMENT` inline on the
   * column itself (see {@link compileColumn}), and a table can only claim the rowid-alias slot
   * once — a second, table-level `PRIMARY KEY` clause alongside it is a syntax error. Shared by
   * {@link compileCreate} and {@link compileRebuild}, which both assemble a full table body.
   */
  private primaryKeyClause(columns: readonly ColumnDefinition[]): string | undefined {
    if (columns.some((c) => c.isPrimary && c.isAutoIncrement)) return undefined
    const primary = columns.filter((c) => c.isPrimary)
    if (primary.length === 0) return undefined
    return `PRIMARY KEY (${primary.map((c) => this.wrap(c.name)).join(', ')})`
  }

  /**
   * Compile a single column into its SQLite DDL fragment, using concrete {@link columnType}
   * keywords in place of the base class's bare affinities.
   *
   * The auto-increment case is the classic SQLite footgun the brief calls out: *only* a column
   * declared exactly `INTEGER PRIMARY KEY AUTOINCREMENT`, inline, aliases SQLite's rowid and hands
   * out ever-increasing ids — not `BIGINT PRIMARY KEY AUTOINCREMENT`, not a separate `PRIMARY KEY`
   * clause plus `AUTOINCREMENT` on the column, and not `AUTOINCREMENT` without `PRIMARY KEY`.
   * {@link columnType} already collapses every integer flavour (`integer`, `bigInteger`,
   * `mediumInteger`, …) down to plain `INTEGER`, so as long as this stays inline the required form
   * falls out automatically regardless of which integer method the column was declared with.
   *
   * A primary key that is *not* auto-incrementing is deliberately left uninlined here — see
   * {@link primaryKeyClause}, which {@link compileCreate}/{@link compileRebuild} append instead.
   */
  override compileColumn(column: ColumnDefinition): string {
    if (column.computedExpression !== undefined) {
      throw new Error(
        `SQLite requires a real column type for a generated column (attempted "computed" on "${column.name}"); use storedAs()/virtualAs() on a normal column type instead — computed() with no declared type is SQL Server only.`,
      )
    }
    const parts = [`${this.wrap(column.name)} ${column.rawDefinition ?? this.columnType(column)}`]

    if (column.isPrimary && column.isAutoIncrement) {
      parts.push('PRIMARY KEY AUTOINCREMENT')
    }

    if (!column.isNullable) parts.push('NOT NULL')

    // A generated column computes its own value, so a DEFAULT on one is rejected outright by
    // SQLite, MySQL and Postgres alike. Guarding here rather than trusting the caller: the two
    // are set through separate fluent methods, so `.default(2).virtualAs('...')` reads perfectly
    // reasonable at the call site and produced DDL no database would accept.
    const isGenerated =
      column.storedAsExpression !== undefined || column.virtualAsExpression !== undefined

    if (!isGenerated) {
      if (column.isUseCurrent) {
        parts.push('DEFAULT CURRENT_TIMESTAMP')
      } else if (column.defaultValue !== undefined) {
        parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
      }
    }

    if (column.isUnique && !column.isPrimary) parts.push('UNIQUE')

    // An enum is a VARCHAR constrained to its members; SQLite has no native ENUM type.
    if (column.type === 'enum' && column.parameters.allowed) {
      const members = column.parameters.allowed.map((v) => this.quoteValue(v)).join(', ')
      parts.push(`CHECK (${this.wrap(column.name)} in (${members}))`)
    }

    if (column.storedAsExpression !== undefined) {
      parts.push(`GENERATED ALWAYS AS (${column.storedAsExpression}) STORED`)
    } else if (column.virtualAsExpression !== undefined) {
      parts.push(`GENERATED ALWAYS AS (${column.virtualAsExpression}) VIRTUAL`)
    }

    return parts.join(' ')
  }

  /**
   * The table-level `.primary()` declaration's clause (see `Blueprint.primaryKeys`), used only when
   * no column already claims the primary-key slot via {@link primaryKeyClause} — i.e. a composite
   * key declared with the newer table-level `.primary(['a', 'b'])` rather than two column-level
   * `.primary()` modifiers, which {@link primaryKeyClause} already merges into one clause.
   */
  private explicitPrimaryKeyClause(blueprint: Blueprint): string | undefined {
    const [primary] = blueprint.primaryKeys()
    return primary && this.compilePrimaryKeyClause(primary)
  }

  /**
   * Compile a `CREATE TABLE`, adding a table-level `PRIMARY KEY (...)` clause for any
   * non-auto-incrementing primary column (see {@link primaryKeyClause}) — or, failing that, an
   * explicit `.primary()` declaration (see {@link explicitPrimaryKeyClause}) — after the foreign
   * keys, matching Laravel's `addForeignKeys()` then `addPrimaryKeys()` ordering.
   */
  override compileCreate(table: string, blueprint: Blueprint): string {
    const definitions = blueprint.columns.map((column) => this.compileColumn(column))
    for (const foreign of blueprint.foreignKeys) definitions.push(this.compileForeignKey(foreign))
    const primaryKey =
      this.primaryKeyClause(blueprint.columns) ?? this.explicitPrimaryKeyClause(blueprint)
    if (primaryKey) definitions.push(primaryKey)
    const temporary = blueprint.isTemporary ? 'TEMPORARY ' : ''
    return `CREATE ${temporary}TABLE ${this.wrap(table)} (${definitions.join(', ')})`
  }

  /**
   * Refuse to alter a column in place. SQLite has no `ALTER TABLE ... ALTER/MODIFY COLUMN` in any
   * version, so changing a column's type, nullability, or default always needs the full-table
   * rebuild in {@link compileRebuild} — which needs the table's *complete* target shape, not the
   * single changed column this method receives (the same constraint documented on the class).
   */
  override compileChange(table: string, column: ColumnDefinition): string[] {
    throw new Error(
      `SQLite cannot alter a column in place (attempted to change "${column.name}" on "${table}"); ` +
        `there is no ALTER TABLE form for it on any SQLite version. Rebuild the table instead via ` +
        `SqliteSchemaGrammar.compileRebuild(table, target), passing "${table}"'s complete target shape.`,
    )
  }

  /**
   * SQLite's structural commands. `dropColumn`/`renameColumn` take the native path — `ALTER TABLE
   * ... DROP COLUMN`/`RENAME COLUMN` have existed since SQLite 3.35 (2021), and `node:sqlite`
   * bundles a current SQLite, so (unlike Laravel, which still falls back to a rebuild below 3.35)
   * this port never needs to. `dropPrimary`/`dropForeign` have no native form on any SQLite
   * version — dropping either changes the table's declared shape, not just its rows — so, like
   * {@link compileChange}, they refuse and point at {@link compileRebuild}.
   */
  override compileCommand(table: string, command: SchemaCommand): string[] {
    if (command.type === 'dropPrimary' || command.type === 'dropForeign') {
      const what = command.type === 'dropPrimary' ? 'primary key' : 'foreign key'
      throw new Error(
        `SQLite cannot drop a ${what} in place (attempted on "${table}"); there is no ALTER TABLE ` +
          `form for it on any SQLite version. Rebuild the table instead via ` +
          `SqliteSchemaGrammar.compileRebuild(table, target), passing "${table}"'s complete target shape.`,
      )
    }
    return super.compileCommand(table, command)
  }

  /**
   * Refuse to add a foreign key to an existing table. Foreign keys are part of a SQLite table's
   * declared shape (`FOREIGN KEY(...) REFERENCES ...`, inline in `CREATE TABLE` — see
   * {@link compileForeignKey}); there is no `ALTER TABLE ... ADD CONSTRAINT`/`ADD FOREIGN KEY` on
   * any SQLite version, so retrofitting one onto a live table always needs a rebuild. Laravel's
   * `SQLiteGrammar` has no alter-time `compileForeign()` for the same reason — it is only ever
   * consulted at create time. This refuses loudly instead of compiling SQL that would silently do
   * nothing, which is the failure mode the brief for this grammar specifically calls out.
   */
  override compileAddForeignKey(table: string, foreign: ForeignKeyDefinition): never {
    throw new Error(
      `SQLite cannot add a foreign key to an existing table (attempted on "${table}", column ` +
        `"${foreign.columns.join(', ')}"); foreign keys must be declared inline when the table is ` +
        `created. Rebuild the table instead via SqliteSchemaGrammar.compileRebuild(table, target).`,
    )
  }

  /**
   * Refuse to add a primary key to an existing table — mirrors {@link compileAddForeignKey} for
   * the same reason: a SQLite primary key is part of the table's declared shape (inline for an
   * auto-incrementing one, or a table-level `PRIMARY KEY (...)` clause otherwise — see
   * {@link primaryKeyClause}/{@link explicitPrimaryKeyClause}), and there is no `ALTER TABLE ... ADD
   * PRIMARY KEY`/`ADD CONSTRAINT` on any SQLite version to retrofit one onto a live table.
   */
  override compileAddPrimaryKey(table: string, index: IndexDefinition): never {
    throw new Error(
      `SQLite cannot add a primary key to an existing table (attempted on "${table}", column(s) ` +
        `"${index.columns.join(', ')}"); primary keys must be declared inline when the table is ` +
        `created. Rebuild the table instead via SqliteSchemaGrammar.compileRebuild(table, target).`,
    )
  }

  /**
   * SQLite has no `CREATE DATABASE` statement — a SQLite "database" is a file the driver opens,
   * not DDL run against a live server (Laravel's own `SQLiteGrammar` has no override here either;
   * calling this through Laravel's SQLite connection just sends `create database "x"` to the
   * driver and fails there). This throws with a clearer message instead, pointing at the real fix.
   */
  override compileCreateDatabase(name: string): never {
    throw new Error(
      `SQLite has no CREATE DATABASE statement (attempted "${name}"); a SQLite "database" is a ` +
        'file the driver opens, not DDL. Open a new connection against that file (or ":memory:") instead.',
    )
  }

  /** See {@link compileCreateDatabase}. */
  override compileDropDatabaseIfExists(name: string): never {
    throw new Error(
      `SQLite has no DROP DATABASE statement (attempted "${name}"); delete the database file ` +
        'instead (or discard the connection, for an in-memory database).',
    )
  }

  /**
   * Compile the full rebuild sequence SQLite requires for a structural change with no `ALTER
   * TABLE` form (the `Illuminate\Database\Schema\Grammars\SQLiteGrammar::compileAlter()`
   * equivalent): disable foreign-key checking, create a `__temp__`-prefixed shadow table shaped
   * like `target`, copy every row across by column name, drop the original, rename the shadow into
   * place, recreate `target`'s indexes, then re-enable foreign-key checking. Every statement runs
   * in this exact order — Laravel's own comments warn this is where a port breaks, since a rebuild
   * that reorders or drops a step can lose rows or leave the table without a name for one moment
   * inside a transaction that then aborts.
   *
   * `target` must carry the table's *complete* desired shape — every column it should end up with
   * (not only the ones changing), every foreign key that should remain, and every index that
   * should exist afterward — because this grammar holds no {@link Connection} and so cannot read
   * the table's current columns itself; the caller (typically a migration, which already knows
   * the table's shape, or one that introspected it via `PRAGMA table_info`) supplies it.
   *
   * Generated columns (`storedAs`/`virtualAs`) are left out of the copied column list: SQLite
   * computes their value from the row itself and rejects an explicit value for them in `INSERT`,
   * for both the `STORED` and `VIRTUAL` forms — matching Laravel's `compileAlter()`, which excludes
   * them from `$columnNames` the same way.
   *
   * The rebuild defers foreign-key enforcement with `PRAGMA defer_foreign_keys` rather than
   * disabling it with `PRAGMA foreign_keys`, because the latter does nothing inside a
   * transaction and this always runs inside one.
   */
  compileRebuild(table: string, target: Blueprint): string[] {
    const tempTable = `__temp__${table}`
    const definitions = target.columns.map((column) => this.compileColumn(column))
    for (const foreign of target.foreignKeys) definitions.push(this.compileForeignKey(foreign))
    const primaryKey =
      this.primaryKeyClause(target.columns) ?? this.explicitPrimaryKeyClause(target)
    if (primaryKey) definitions.push(primaryKey)

    const columnNames = target.columns
      .filter((c) => c.storedAsExpression === undefined && c.virtualAsExpression === undefined)
      .map((c) => this.wrap(c.name))
      .join(', ')

    return [
      // `defer_foreign_keys`, NOT `foreign_keys`.
      //
      // The rebuild runs inside the migration's transaction, and `PRAGMA foreign_keys` is a
      // documented no-op while a transaction is open — SQLite silently ignores it. So the pair
      // this originally emitted did nothing, foreign keys stayed enforced through the DROP and
      // RENAME, and a child row pointing at the table being rebuilt could be deleted by a
      // cascade or block the drop outright. `defer_foreign_keys` is the one that works here: it
      // postpones enforcement to COMMIT, and SQLite clears it automatically at the end of the
      // transaction, so there is nothing to turn back on.
      'PRAGMA defer_foreign_keys = ON',
      `CREATE TABLE ${this.wrap(tempTable)} (${definitions.join(', ')})`,
      `INSERT INTO ${this.wrap(tempTable)} (${columnNames}) SELECT ${columnNames} FROM ${this.wrap(table)}`,
      `DROP TABLE ${this.wrap(table)}`,
      `ALTER TABLE ${this.wrap(tempTable)} RENAME TO ${this.wrap(table)}`,
      ...this.compileIndexes(table, target),
    ]
  }

  // compileEnableForeignKeyConstraints()/compileDisableForeignKeyConstraints() are inherited
  // unchanged: the base SchemaGrammar's `PRAGMA foreign_keys = ON`/`OFF` (added alongside its
  // `SchemaInspector`-backed introspection surface) already is this dialect's pragma toggle.

  /**
   * Compile a partial index: a plain or unique index restricted by a `WHERE` predicate, which
   * SQLite (like Postgres) supports but MySQL does not. {@link IndexDefinition} carries no
   * predicate — Laravel's fluent `Blueprint` has no cross-dialect method for one either — so it is
   * passed explicitly here rather than through the base {@link compileIndex}. `where` is inlined
   * as-is (raw SQL), the same trust boundary every other raw-expression column already has
   * (`virtualAs`, `storedAs`, `default(raw(...))`-style values).
   */
  compilePartialIndex(table: string, index: IndexDefinition, where: string): string {
    return `${this.compileIndex(table, index)} WHERE ${where}`
  }
}

/**
 * `MariaDbSchemaGrammar` — the small MariaDB divergence from MySQL DDL (the
 * `Illuminate\Database\Schema\Grammars\MariaDbGrammar` equivalent, itself a thin `MySqlGrammar`
 * subclass in Laravel). Laravel gates its differences behind a live `$connection->getServerVersion()`
 * check; this grammar is a pure function of a {@link Blueprint} with no connection to probe, so it
 * assumes a modern MariaDB (>= 10.7, which added a native `UUID` type) rather than guessing a
 * version. Laravel's other difference doesn't survive the port: the pre-10.5.2 `sp_rename`-free
 * `RENAME COLUMN` fallback needs that same version probe (this port always emits the modern form,
 * which is also what `MySqlSchemaGrammar` already does) — reproducing it would be inventing
 * behaviour this port has no way to select at compile time. Its `geometry`/`geography` SRID
 * suffix, though, needs no version probe at all (it's a syntax choice, not a version gate) — see
 * {@link geometrySridSuffix} below.
 */
export class MariaDbSchemaGrammar extends MySqlSchemaGrammar {
  /** MariaDB (>= 10.7) has a native `UUID` storage type; MySQL still stores uuid as `CHAR(36)`. */
  override columnType(column: ColumnDefinition): string {
    if (column.type === 'uuid') return 'UUID'
    return super.columnType(column)
  }

  /** MariaDB spells a geometry/geography column's SRID option `ref_system_id=<n>`, not MySQL's `srid <n>`. */
  protected override geometrySridSuffix(srid: number | undefined): string {
    return srid ? ` ref_system_id=${String(srid)}` : ''
  }
}

/**
 * `SqlServerSchemaGrammar` — compiles a {@link Blueprint} into T-SQL DDL (the
 * `Illuminate\Database\Schema\Grammars\SqlServerGrammar` equivalent). SQL Server diverges from the
 * other dialects more than they diverge from each other: `[bracket]`-quoted identifiers,
 * `IDENTITY(1,1)` instead of `AUTO_INCREMENT`, `BIT` instead of a native boolean, a `CHECK`
 * constraint instead of `ENUM`, `NVARCHAR(MAX)` for text/JSON, and — the one every careless port
 * gets wrong — a column default is a separate, independently-named `CONSTRAINT` object, so
 * dropping or changing a defaulted column must first drop that constraint by looking its name up
 * from `sys.default_constraints` (there is no way to address it by the column name alone).
 */
export class SqlServerSchemaGrammar extends SchemaGrammar {
  /**
   * SQL Server has no `PRAGMA`. Inherited from the base, this emitted
   * `PRAGMA foreign_keys = OFF` — a syntax error on SQL Server, so
   * `Schema.disableForeignKeyConstraints()` failed outright on this dialect.
   *
   * `WITH CHECK CHECK` is not a typo: the first `CHECK` re-enables the constraint, the second
   * tells SQL Server to validate the existing rows against it. Without the second, the constraint
   * comes back untrusted and the optimiser ignores it.
   */
  override compileDisableForeignKeyConstraints(): string {
    return 'EXEC sp_MSforeachtable "ALTER TABLE ? NOCHECK CONSTRAINT all"'
  }

  override compileEnableForeignKeyConstraints(): string {
    return 'EXEC sp_MSforeachtable "ALTER TABLE ? WITH CHECK CHECK CONSTRAINT all"'
  }
  /** Wrap an identifier in `[brackets]`, escaping an embedded `]` by doubling it. */
  override wrap(identifier: string): string {
    return `[${identifier.replaceAll(']', ']]')}]`
  }

  /** Quote a string as SQL Server's Unicode `N'...'` literal — used for CHECK/enum members. */
  protected override quoteValue(value: string): string {
    return `N'${value.replaceAll("'", "''")}'`
  }

  /** Quote a plain string as an `N'...'` literal — for the introspection/dynamic-SQL helpers below. */
  private quoteString(value: string): string {
    return this.quoteValue(value)
  }

  /**
   * Render a literal DEFAULT. Laravel's `SqlServerGrammar::getDefaultValue` quotes *every* literal
   * — including numbers and booleans — as a string; SQL Server converts on insert. A raw
   * `Expression` (`default(raw('NEWID()'))`) and {@link useCurrentExpression}'s output are the only
   * two cases that bypass this and are emitted unquoted.
   */
  override formatDefault(value: DefaultValue): string {
    if (isExpression(value)) return value.toString()
    if (value === null) return 'null'
    if (typeof value === 'boolean') return `'${value ? 1 : 0}'`
    return `'${String(value).replaceAll("'", "''")}'`
  }

  /** Map a logical {@link ColumnType} (with its parameters) to a concrete SQL Server column type. */
  columnType(column: ColumnDefinition): string {
    const { length, precision, scale, allowed } = column.parameters
    switch (column.type) {
      case 'bigInteger':
      case 'bigIncrements': {
        return 'BIGINT'
      }
      // SQL Server has no serial/identity-specific type name — IDENTITY(1,1) is a column
      // modifier applied by `isAutoIncrement`, independent of the type keyword — so every
      // increments size just reuses its plain integer type.
      case 'integer':
      case 'mediumInteger':
      case 'increments':
      case 'mediumIncrements': {
        return 'INT'
      }
      case 'tinyInteger':
      case 'tinyIncrements': {
        return 'TINYINT'
      }
      case 'smallInteger':
      case 'smallIncrements': {
        return 'SMALLINT'
      }
      case 'boolean': {
        // SQL Server has no boolean type; BIT is the documented equivalent.
        return 'BIT'
      }
      case 'string': {
        return `NVARCHAR(${String(length ?? 255)})`
      }
      case 'char': {
        return `NCHAR(${String(length ?? 255)})`
      }
      case 'tinyText': {
        return 'NVARCHAR(255)'
      }
      case 'text':
      case 'mediumText':
      case 'longText': {
        return 'NVARCHAR(MAX)'
      }
      case 'uuid': {
        return 'UNIQUEIDENTIFIER'
      }
      case 'ulid': {
        return `NCHAR(${String(length ?? 26)})`
      }
      case 'json':
      case 'jsonb': {
        return 'NVARCHAR(MAX)'
      }
      case 'date': {
        return 'DATE'
      }
      case 'dateTime':
      case 'timestamp': {
        // Never TIMESTAMP: on SQL Server that name means a row-versioning binary type, not a
        // date/time value. DATETIME2 is Laravel's precise, modern replacement.
        return precision === undefined ? 'DATETIME2' : `DATETIME2(${String(precision)})`
      }
      case 'dateTimeTz':
      case 'timestampTz': {
        // SQL Server's actual timezone-aware type — distinct from DATETIME2, which (like MySQL's
        // DATETIME) has no offset at all.
        return precision === undefined ? 'DATETIMEOFFSET' : `DATETIMEOFFSET(${String(precision)})`
      }
      case 'time':
      case 'timeTz': {
        // No distinct tz-aware TIME on SQL Server; matches Laravel's SqlServerGrammar, which
        // aliases typeTimeTz to typeTime.
        return precision === undefined ? 'TIME' : `TIME(${String(precision)})`
      }
      case 'year': {
        return 'INT'
      }
      case 'binary': {
        // Sized only when `length` is given (`->binary($column, $length, $fixed)`); otherwise the
        // existing plain VARBINARY(MAX), unchanged.
        return length === undefined
          ? 'VARBINARY(MAX)'
          : column.parameters.fixed
            ? `BINARY(${String(length)})`
            : `VARBINARY(${String(length)})`
      }
      case 'float': {
        return precision === undefined ? 'FLOAT' : `FLOAT(${String(precision)})`
      }
      case 'double': {
        return 'DOUBLE PRECISION'
      }
      case 'decimal': {
        return `DECIMAL(${String(precision ?? 8)}, ${String(scale ?? 2)})`
      }
      case 'ipAddress': {
        return 'NVARCHAR(45)'
      }
      case 'macAddress': {
        return 'NVARCHAR(17)'
      }
      case 'enum': {
        // No native ENUM: an nvarchar constrained by a CHECK, matching Laravel's SqlServerGrammar.
        const members = (allowed ?? []).map((v) => this.quoteValue(v)).join(', ')
        return `NVARCHAR(255) CHECK (${this.wrap(column.name)} IN (${members}))`
      }
      case 'set': {
        throw new Error('SQL Server has no SET type; use enum() or a normalized table.')
      }
      case 'geometry': {
        // A single CLR type regardless of subtype/SRID — unlike MySQL/Postgres, SQL Server's
        // `geometry` column doesn't parameterise on either, so both are accepted and ignored,
        // matching Laravel's SqlServerGrammar.
        return 'GEOMETRY'
      }
      case 'geography': {
        return 'GEOGRAPHY'
      }
      case 'vector':
      case 'tsvector': {
        throw new Error(
          `SQL Server has no native ${column.type} type; use Postgres for vector()/tsvector().`,
        )
      }
    }
  }

  /**
   * The type-specific `useCurrent()` default expression. Laravel's SqlServerGrammar sets these as
   * raw `Expression`s inside `typeDate`/`typeTimestamp`/`typeYear`; a bare `CURRENT_TIMESTAMP` cast
   * to `DATE` or `INT` would either fail or silently truncate, so each type gets its own cast.
   */
  private useCurrentExpression(column: ColumnDefinition): string {
    if (column.type === 'date') return 'CAST(GETDATE() AS DATE)'
    if (column.type === 'year') return 'CAST(YEAR(GETDATE()) AS INTEGER)'
    return 'CURRENT_TIMESTAMP'
  }

  /** The DEFAULT expression for a column (useCurrent or a literal), or `undefined` for none. */
  private defaultExpression(column: ColumnDefinition): string | undefined {
    if (column.isUseCurrent) return this.useCurrentExpression(column)
    if (column.defaultValue !== undefined) return this.formatDefault(column.defaultValue)
    return undefined
  }

  /** Compile a single column into its SQL Server DDL fragment. */
  override compileColumn(column: ColumnDefinition): string {
    // A generated column declares no base type — SQL Server infers it from the expression, so a
    // type alongside `AS (...)` is a syntax error (unlike MySQL/Postgres, which keep the type).
    if (column.storedAsExpression !== undefined) {
      return `${this.wrap(column.name)} AS (${column.storedAsExpression}) PERSISTED`
    }
    if (column.virtualAsExpression !== undefined) {
      // `->persisted()` upgrades an otherwise-virtual computed column to `PERSISTED` — the same
      // physical storage `storedAs()` always gets above, but reachable from `virtualAs()` too
      // (matching Laravel's `SqlServerGrammar::modifyPersisted`).
      const persisted = column.isPersisted ? ' PERSISTED' : ''
      return `${this.wrap(column.name)} AS (${column.virtualAsExpression})${persisted}`
    }
    // `computed()` — matching Laravel's `SqlServerGrammar::typeComputed()` exactly: no PERSISTED,
    // no modifiers (nullable/default/etc. never applied), same bypass as storedAs/virtualAs above.
    if (column.computedExpression !== undefined) {
      return `${this.wrap(column.name)} AS (${column.computedExpression})`
    }

    const parts = [`${this.wrap(column.name)} ${column.rawDefinition ?? this.columnType(column)}`]

    if (column.collationValue !== undefined) parts.push(`COLLATE ${column.collationValue}`)

    parts.push(column.isNullable ? 'NULL' : 'NOT NULL')

    // A DEFAULT is a separate constraint object here, so `change()` never inlines one — see
    // compileChange, which drops the old constraint and adds the new one as its own statement.
    if (!column.isChange) {
      const expression = this.defaultExpression(column)
      if (expression !== undefined) parts.push(`DEFAULT ${expression}`)
    }

    if (column.isAutoIncrement) parts.push('IDENTITY(1,1)')
    if (column.isPrimary) parts.push('PRIMARY KEY')
    if (column.isUnique && !column.isPrimary) parts.push('UNIQUE')

    return parts.join(' ')
  }

  /**
   * SQL Server names a primary key's `CONSTRAINT` explicitly (unlike MySQL/Postgres, which add an
   * unnamed one), matching `SqlServerGrammar::compilePrimary`'s `add constraint {name} primary key`.
   */
  protected override compilePrimaryKeyClause(index: IndexDefinition): string {
    const columns = index.columns.map((c) => this.wrap(c)).join(', ')
    return `CONSTRAINT ${this.wrap(index.name)} PRIMARY KEY (${columns})`
  }

  /** Compile a `CREATE TABLE`; a temporary table is named with a `#` prefix, not a keyword. */
  override compileCreate(table: string, blueprint: Blueprint): string {
    const name = blueprint.isTemporary ? `#${table}` : table
    const definitions = blueprint.columns.map((column) => this.compileColumn(column))
    for (const foreign of blueprint.foreignKeys) {
      definitions.push(this.compileForeignKey(foreign))
    }
    for (const primary of blueprint.primaryKeys()) {
      definitions.push(this.compilePrimaryKeyClause(primary))
    }
    return `CREATE TABLE ${this.wrap(name)} (${definitions.join(', ')})`
  }

  /**
   * Compile a guarded `CREATE TABLE`. SQL Server has no `CREATE TABLE IF NOT EXISTS`; this mirrors
   * the same `OBJECT_ID(...)` guard Laravel/this grammar already uses for
   * {@link compileDropIfExists}.
   */
  override compileCreateIfNotExists(table: string, blueprint: Blueprint): string {
    const name = blueprint.isTemporary ? `#${table}` : table
    const wrapped = this.wrap(name)
    return `IF OBJECT_ID(${this.quoteString(wrapped)}, 'U') IS NULL ${this.compileCreate(table, blueprint)}`
  }

  /** Compile a guarded `DROP TABLE` via `OBJECT_ID`, matching Laravel's `compileDropIfExists`. */
  override compileDropIfExists(table: string): string {
    const wrapped = this.wrap(table)
    return `IF OBJECT_ID(${this.quoteString(wrapped)}, 'U') IS NOT NULL DROP TABLE ${wrapped}`
  }

  /**
   * Compile a guarded `DROP DATABASE` via `DB_ID`, the same `OBJECT_ID`-style guard
   * {@link compileDropIfExists}/{@link compileCreateIfNotExists} already use — this port never
   * relies on the newer `DROP TABLE IF EXISTS`/`DROP DATABASE IF EXISTS` keyword forms for SQL
   * Server, so the database drop stays consistent with the rest of this grammar rather than being
   * the one exception. The base class' plain `compileCreateDatabase` (`CREATE DATABASE [name]`,
   * via {@link wrap}) already needs no override — there is no "if not exists" form of it to guard.
   */
  override compileDropDatabaseIfExists(name: string): string {
    const wrapped = this.wrap(name)
    return `IF DB_ID(${this.quoteString(name)}) IS NOT NULL DROP DATABASE ${wrapped}`
  }

  /** SQL Server renames a table via `sp_rename`, quoting the old (fully-wrapped) name as a string. */
  override compileRename(from: string, to: string): string {
    return `sp_rename ${this.quoteString(this.wrap(from))}, ${this.wrap(to)}`
  }

  /** Compile an `ALTER TABLE ... ADD` — singular `ADD`, not `ADD COLUMN`. */
  override compileAdd(table: string, blueprint: Blueprint): string {
    const column = blueprint.columns[0]
    if (!column) throw new Error('compileAdd requires exactly one column on the blueprint.')
    return `ALTER TABLE ${this.wrap(table)} ADD ${this.compileColumn(column)}`
  }

  /**
   * Compile a `->change()` alteration. A defaulted column's default lives in its own constraint,
   * so Laravel: (1) drops any existing default constraint on the column, (2) alters the column
   * itself (with no inline DEFAULT — see {@link compileColumn}), then (3) adds the new default, if
   * any, as its own constraint. Each is a separate statement; `Schema.table` runs them in order.
   */
  override compileChange(table: string, column: ColumnDefinition): string[] {
    const statements = [
      this.compileDropDefaultConstraint(table, [column.name]),
      `ALTER TABLE ${this.wrap(table)} ALTER COLUMN ${this.compileColumn(column)}`,
    ]
    const expression = this.defaultExpression(column)
    if (expression !== undefined) {
      statements.push(
        `ALTER TABLE ${this.wrap(table)} ADD DEFAULT ${expression} FOR ${this.wrap(column.name)}`,
      )
    }
    return statements
  }

  /**
   * The dynamic-SQL block that finds and drops a column's default constraint by name — SQL Server
   * has no `DROP DEFAULT` or `DROP COLUMN ... CASCADE`; the constraint's autogenerated name must be
   * looked up from `sys.default_constraints` first. Ported from Laravel's
   * `compileDropDefaultConstraint` (used by both {@link compileChange} and dropping a defaulted
   * column below).
   */
  private compileDropDefaultConstraint(table: string, columns: readonly string[]): string {
    const wrappedTable = this.wrap(table)
    const list = columns.map((c) => `'${c.replaceAll("'", "''")}'`).join(', ')
    return (
      `DECLARE @sql NVARCHAR(MAX) = ''; ` +
      `SELECT @sql += 'ALTER TABLE ${wrappedTable} DROP CONSTRAINT ' + OBJECT_NAME([default_object_id]) + ';' ` +
      `FROM sys.columns ` +
      `WHERE [object_id] = OBJECT_ID(${this.quoteString(wrappedTable)}) AND [name] in (${list}) AND [default_object_id] <> 0; ` +
      `EXEC(@sql)`
    )
  }

  /** SQL Server indexes: standard, unique, and spatial are first-class; fullText needs a catalog. */
  override compileIndex(table: string, index: IndexDefinition): string {
    const columns = index.raw
      ? index.columns.join(', ')
      : index.columns.map((c) => this.wrap(c)).join(', ')
    switch (index.type) {
      case 'index': {
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
      }
      case 'unique': {
        return `CREATE UNIQUE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
      }
      case 'spatialIndex': {
        return `CREATE SPATIAL INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
      }
      case 'fullText': {
        throw new Error(
          'SQL Server full-text search needs a full-text catalog and key index set up first; not supported here.',
        )
      }
      case 'vectorIndex': {
        throw new Error(
          'SQL Server has no pgvector-style vector index in this port; use Postgres for vectorIndex().',
        )
      }
      case 'primary': {
        throw new Error('Internal error: a primary-key IndexDefinition reached compileIndex().')
      }
    }
  }

  /** SQL Server's structural commands — most are `ALTER TABLE ... DROP CONSTRAINT`, or `sp_rename`. */
  override compileCommand(table: string, command: SchemaCommand): string[] {
    switch (command.type) {
      case 'dropColumn': {
        return [
          this.compileDropDefaultConstraint(table, command.columns),
          `ALTER TABLE ${this.wrap(table)} DROP COLUMN ${command.columns.map((c) => this.wrap(c)).join(', ')}`,
        ]
      }
      case 'renameColumn': {
        const from = this.quoteString(`${this.wrap(table)}.${this.wrap(command.from)}`)
        return [`sp_rename ${from}, ${this.wrap(command.to)}, N'COLUMN'`]
      }
      case 'dropIndex':
      case 'dropUnique': {
        // Unlike MySQL/Postgres, an index isn't scoped to a table by name alone here.
        return [`DROP INDEX ${this.wrap(command.name)} ON ${this.wrap(table)}`]
      }
      case 'dropPrimary': {
        if (command.name === null) {
          throw new Error(
            'SQL Server auto-names its primary key constraint; dropPrimary() needs an explicit ' +
              'name here (unlike Postgres/MySQL, this port has no way to look the generated name up).',
          )
        }
        return [`ALTER TABLE ${this.wrap(table)} DROP CONSTRAINT ${this.wrap(command.name)}`]
      }
      case 'dropForeign': {
        return [`ALTER TABLE ${this.wrap(table)} DROP CONSTRAINT ${this.wrap(command.name)}`]
      }
      case 'renameIndex': {
        const from = this.quoteString(`${this.wrap(table)}.${this.wrap(command.from)}`)
        return [`sp_rename ${from}, ${this.wrap(command.to)}, N'INDEX'`]
      }
      case 'dropSpatialIndex': {
        return [`DROP INDEX ${this.wrap(command.name)} ON ${this.wrap(table)}`]
      }
      case 'dropFullText': {
        throw new Error(
          'SQL Server full-text search needs a full-text catalog and key index set up first; not supported here.',
        )
      }
    }
  }
}

/** Schema-grammar factories keyed by driver dialect. */
const schemaGrammars: Record<string, () => SchemaGrammar> = {
  sqlite: () => new SqliteSchemaGrammar(),
  mysql: () => new MySqlSchemaGrammar(),
  mariadb: () => new MariaDbSchemaGrammar(),
  pgsql: () => new PostgresSchemaGrammar(),
  // Both spellings: `sqlsrv` is Laravel's driver name and `mssql` is what most Node drivers
  // report. The grammar was written, exported and tested but reachable from neither, so every
  // SQL Server connection silently fell back to the base grammar and emitted SQLite-flavoured
  // double-quoted DDL.
  sqlsrv: () => new SqlServerSchemaGrammar(),
  mssql: () => new SqlServerSchemaGrammar(),
}

/**
 * `Schema` — the high-level schema facade (the `Illuminate\Support\Facades\Schema` equivalent).
 * Builds blueprints, compiles them via the {@link SchemaGrammar} matching the connection's dialect,
 * and runs the DDL through a {@link Connection}.
 */
export class Schema {
  private readonly grammar: SchemaGrammar
  private readonly dialect: string

  constructor(private readonly connection: Connection) {
    this.dialect = connection.dialect
    this.grammar = (schemaGrammars[this.dialect] ?? (() => new SchemaGrammar()))()
  }

  /**
   * Create a new table from a blueprint callback (the `Schema::create` equivalent). Delegates its
   * statement list to {@link compileCreateStatements} so a real run and {@link Blueprint.toSql}'s
   * dry run never diverge.
   */
  async create(table: string, callback: (blueprint: Blueprint) => void): Promise<void> {
    const blueprint = new Blueprint(table)
    callback(blueprint)
    for (const sql of compileCreateStatements(table, blueprint, this.grammar)) {
      await this.connection.statement(sql)
    }
  }

  /** Create a table only when it does not already exist (the `Schema::createIfNotExists` equivalent). */
  async createIfNotExists(table: string, callback: (blueprint: Blueprint) => void): Promise<void> {
    const blueprint = new Blueprint(table)
    callback(blueprint)
    // Routed through the same helper as create(), with only the first statement differing. It
    // previously ran CREATE and the table comment and nothing else, so a table made this way came
    // out with none of its indexes and no auto-increment seeding — and looked fine until someone
    // queried it.
    for (const sql of compileCreateStatements(table, blueprint, this.grammar, true)) {
      await this.connection.statement(sql)
    }
  }

  /** Drop a table (the `Schema::drop` equivalent). */
  async drop(table: string): Promise<void> {
    await this.connection.statement(this.grammar.compileDrop(table))
  }

  /** Drop a table only when it exists (the `Schema::dropIfExists` equivalent). */
  async dropIfExists(table: string): Promise<void> {
    await this.connection.statement(this.grammar.compileDropIfExists(table))
  }

  /** Rename a table (the `Schema::rename` equivalent). */
  async rename(from: string, to: string): Promise<void> {
    await this.connection.statement(this.grammar.compileRename(from, to))
  }

  /** Every table name on this connection (the `Schema::getTableListing` equivalent). */
  async getAllTables(): Promise<string[]> {
    const tables = await new SchemaInspector(this.connection).getTables()
    return tables.map((table) => table.name)
  }

  /** Disable foreign-key constraint checking (the `Schema::disableForeignKeyConstraints` equivalent). */
  async disableForeignKeyConstraints(): Promise<void> {
    await this.connection.statement(this.grammar.compileDisableForeignKeyConstraints())
  }

  /** Re-enable foreign-key constraint checking (the `Schema::enableForeignKeyConstraints` equivalent). */
  async enableForeignKeyConstraints(): Promise<void> {
    await this.connection.statement(this.grammar.compileEnableForeignKeyConstraints())
  }

  /**
   * Drop every table on this connection (the `Schema::dropAllTables` equivalent) — what
   * `migrate:fresh` uses instead of rolling back one migration at a time. Foreign-key checking is
   * disabled for the drop and restored afterward unconditionally (even if the drop throws), since
   * a schema with a cycle between two tables would otherwise fail partway through in whichever
   * order the tables happen to come back from the catalog.
   *
   * @param tables The tables to drop; defaults to every table {@link getAllTables} finds. A caller
   *               that already has the list (e.g. to keep a real read out of a `pretend` dry run)
   *               passes it explicitly instead of triggering a second lookup.
   */
  async dropAllTables(tables?: readonly string[]): Promise<void> {
    const list = tables ?? (await this.getAllTables())
    if (list.length === 0) return
    await this.disableForeignKeyConstraints()
    try {
      for (const sql of this.grammar.compileDropAllTables(list)) {
        await this.connection.statement(sql)
      }
    } finally {
      await this.enableForeignKeyConstraints()
    }
  }

  /**
   * Alter an existing table: add (or `change()`) each declared column, create declared indexes,
   * and run queued structural commands (the `Schema::table` equivalent).
   */
  async table(table: string, callback: (blueprint: Blueprint) => void): Promise<void> {
    const blueprint = new Blueprint(table)
    callback(blueprint)
    for (const sql of compileTableStatements(table, blueprint, this.grammar)) {
      await this.connection.statement(sql)
    }
  }

  /** Whether a table exists (the `Schema::hasTable` equivalent). */
  async hasTable(table: string): Promise<boolean> {
    if (this.isMysql()) {
      const rows = await this.connection.select(
        `select table_name from information_schema.tables where table_schema = database() and table_name = ?`,
        [table],
      )
      return rows.length > 0
    }
    if (this.dialect === 'pgsql') {
      const rows = await this.connection.select(
        `select table_name from information_schema.tables where table_schema = current_schema() and table_name = ?`,
        [table],
      )
      return rows.length > 0
    }
    const rows = await this.connection.select(
      `select "name" from "sqlite_master" where "type" = ? and "name" = ?`,
      ['table', table],
    )
    return rows.length > 0
  }

  /** Whether a column exists on a table (the `Schema::hasColumn` equivalent). */
  async hasColumn(table: string, column: string): Promise<boolean> {
    if (this.isMysql()) {
      const rows = await this.connection.select(
        `select column_name from information_schema.columns where table_schema = database() and table_name = ? and column_name = ?`,
        [table, column],
      )
      return rows.length > 0
    }
    if (this.dialect === 'pgsql') {
      const rows = await this.connection.select(
        `select column_name from information_schema.columns where table_schema = current_schema() and table_name = ? and column_name = ?`,
        [table, column],
      )
      return rows.length > 0
    }
    const rows = await this.connection.select(`PRAGMA table_info(${this.grammar.wrap(table)})`)
    return rows.some((row) => row['name'] === column)
  }

  /** Whether the bound connection speaks the MySQL/MariaDB dialect. */
  private isMysql(): boolean {
    return this.dialect === 'mysql' || this.dialect === 'mariadb'
  }

  // --- Introspection -----------------------------------------------------------
  // The richer `Illuminate\Database\Schema\Builder` read-back surface, ported onto
  // `SchemaInspector` (see introspection.ts) so a single normalised shape covers all four
  // dialects; `hasTable`/`hasColumn` above predate it and are left as they are.

  /** Whether `table` has every one of `columns` (the `Schema::hasColumns` equivalent). */
  async hasColumns(table: string, columns: readonly string[]): Promise<boolean> {
    return new SchemaInspector(this.connection).hasColumns(table, columns)
  }

  /**
   * Whether `table` has a matching index — by name, or by its exact column list — optionally
   * narrowed to `'primary'`/`'unique'` (the `Schema::hasIndex` equivalent).
   */
  async hasIndex(
    table: string,
    index: string | readonly string[],
    type?: 'primary' | 'unique',
  ): Promise<boolean> {
    return new SchemaInspector(this.connection).hasIndex(table, index, type)
  }

  /**
   * The tables visible on this connection, optionally narrowed to one or more schemas (the
   * `Schema::getTables($schema)` equivalent). Omitting `schema` keeps the existing "current
   * schema/database" default, unchanged from before this parameter existed.
   */
  async getTables(schema?: SchemaFilter): Promise<TableInfo[]> {
    return new SchemaInspector(this.connection).getTables(schema)
  }

  /** The views visible on this connection, optionally narrowed to one or more schemas (the `Schema::getViews($schema)` equivalent). */
  async getViews(schema?: SchemaFilter): Promise<ViewInfo[]> {
    return new SchemaInspector(this.connection).getViews(schema)
  }

  /** The columns on `table`, normalised across dialects (the `Schema::getColumns` equivalent). */
  async getColumns(table: string): Promise<ColumnInfo[]> {
    return new SchemaInspector(this.connection).getColumns(table)
  }

  /** The indexes on `table`, including its primary key (the `Schema::getIndexes` equivalent). */
  async getIndexes(table: string): Promise<IndexInfo[]> {
    return new SchemaInspector(this.connection).getIndexes(table)
  }

  /** The foreign keys declared on `table` (the `Schema::getForeignKeys` equivalent). */
  async getForeignKeys(table: string): Promise<ForeignKeyInfo[]> {
    return new SchemaInspector(this.connection).getForeignKeys(table)
  }

  // --- Builder-level helpers ----------------------------------------------------
  // The rest of the `Illuminate\Database\Schema\Builder` surface this port was missing —
  // `dropColumns`/`dropAllViews`/`hasView`/`getColumnListing`/`getColumnType`/`getIndexListing`,
  // `withoutForeignKeyConstraints`, and the `whenTable*` conditional guards. The read-back ones
  // delegate to {@link SchemaInspector} rather than issuing their own catalog queries.

  /** Whether `view` exists, case-insensitively (the `Schema::hasView` equivalent). */
  async hasView(view: string): Promise<boolean> {
    return new SchemaInspector(this.connection).hasView(view)
  }

  /** The column names on `table`, in declaration order (the `Schema::getColumnListing` equivalent). */
  async getColumnListing(table: string): Promise<string[]> {
    return new SchemaInspector(this.connection).getColumnListing(table)
  }

  /**
   * The dialect's native type text for `column` on `table` (the `Schema::getColumnType`
   * equivalent).
   *
   * @throws if `table` has no column named `column` (case-insensitive), matching Laravel.
   */
  async getColumnType(table: string, column: string): Promise<string> {
    return new SchemaInspector(this.connection).getColumnType(table, column)
  }

  /** The index names on `table`, including its primary key (the `Schema::getIndexListing` equivalent). */
  async getIndexListing(table: string): Promise<string[]> {
    return new SchemaInspector(this.connection).getIndexListing(table)
  }

  /** Drop one or more columns from `table` (the `Schema::dropColumns` equivalent). */
  async dropColumns(table: string, columns: string | string[]): Promise<void> {
    await this.table(table, (blueprint) => {
      blueprint.dropColumn(columns)
    })
  }

  /**
   * Drop every view on this connection (the `Schema::dropAllViews` equivalent). `DROP VIEW IF
   * EXISTS` is standard across all four dialects here, so this needs no per-dialect grammar
   * method the way {@link dropAllTables} does.
   */
  async dropAllViews(): Promise<void> {
    for (const view of await this.getViews()) {
      await this.connection.statement(`DROP VIEW IF EXISTS ${this.grammar.wrap(view.name)}`)
    }
  }

  /**
   * Run `callback` with foreign-key constraint checking disabled, re-enabling it in a `finally`
   * so a callback that throws cannot leave the connection with constraints off (the
   * `Schema::withoutForeignKeyConstraints` equivalent) — what truncating or reordering seed data
   * relies on.
   *
   * On SQLite, inside an open transaction, this defers via `PRAGMA defer_foreign_keys` instead of
   * the plain enable/disable pair: `PRAGMA foreign_keys` is a documented no-op while a
   * transaction is open (see the comment on {@link SqliteSchemaGrammar.compileRebuild}), so the
   * plain pragma would silently do nothing and constraints would stay enforced through the
   * callback.
   */
  async withoutForeignKeyConstraints<T>(callback: () => Promise<T> | T): Promise<T> {
    const deferring = this.dialect === 'sqlite' && this.connection.transactionCount() > 0
    await (deferring
      ? this.connection.statement('PRAGMA defer_foreign_keys = ON')
      : this.disableForeignKeyConstraints())
    try {
      return await callback()
    } finally {
      await (deferring
        ? this.connection.statement('PRAGMA defer_foreign_keys = OFF')
        : this.enableForeignKeyConstraints())
    }
  }

  /**
   * Run a `table()` callback only when `table` already has `column` (the
   * `Schema::whenTableHasColumn` equivalent) — the standard guard for a migration that must stay
   * safe to re-run.
   */
  async whenTableHasColumn(
    table: string,
    column: string,
    callback: (blueprint: Blueprint) => void,
  ): Promise<void> {
    if (await this.hasColumn(table, column)) await this.table(table, callback)
  }

  /** The inverse guard (the `Schema::whenTableDoesntHaveColumn` equivalent). */
  async whenTableDoesntHaveColumn(
    table: string,
    column: string,
    callback: (blueprint: Blueprint) => void,
  ): Promise<void> {
    if (!(await this.hasColumn(table, column))) await this.table(table, callback)
  }

  /**
   * Run `callback` only when `table` has no rows — the same re-run-safe guard
   * {@link whenTableHasColumn} gives for columns, for a migration step that seeds or backfills
   * data and must not double it up on a second run.
   */
  async whenTableEmpty(table: string, callback: () => Promise<void> | void): Promise<void> {
    if ((await this.connection.table(table).count()) === 0) await callback()
  }

  /** The inverse guard. */
  async whenTableNotEmpty(table: string, callback: () => Promise<void> | void): Promise<void> {
    if ((await this.connection.table(table).count()) > 0) await callback()
  }

  // --- Database & multi-schema operations ---------------------------------------
  // The `Illuminate\Database\Schema\Builder` surface at Builder.php 131-156/712-734:
  // `createDatabase`/`dropDatabaseIfExists` (ordinary test-bootstrapping tools — spin up a scratch
  // database, migrate it, tear it down) and `getSchemas`/`getCurrentSchemaName`/
  // `getCurrentSchemaListing`/`parseSchemaAndTable` (multi-schema support). Multiple schemas
  // inside one database/connection is a first-class Postgres/SQL Server concept; MySQL/MariaDB
  // conflate "schema" and "database" into the single active one already named by the connection,
  // and SQLite has no server-wide catalog at all, so the two "current schema" methods are `null`
  // there — matching Laravel's own `Builder`, which only `PostgresBuilder`/`SqlServerBuilder`
  // override. See `SchemaInspector` (introspection.ts), which does the actual introspection work.

  /** Create a new database (the `Schema::createDatabase` equivalent). */
  async createDatabase(name: string): Promise<void> {
    await this.connection.statement(this.grammar.compileCreateDatabase(name))
  }

  /** Drop a database if it exists (the `Schema::dropDatabaseIfExists` equivalent). */
  async dropDatabaseIfExists(name: string): Promise<void> {
    await this.connection.statement(this.grammar.compileDropDatabaseIfExists(name))
  }

  /**
   * Every schema/catalog visible on this connection (the `Schema::getSchemas` equivalent) — real
   * on MySQL/MariaDB (sibling databases), Postgres and SQL Server; on SQLite it lists the attached
   * databases (`main`, `temp`, and anything `ATTACH`ed).
   */
  async getSchemas(): Promise<SchemaInfo[]> {
    return new SchemaInspector(this.connection).getSchemas()
  }

  /**
   * The connection's default schema, or `null` where the dialect has no such concept (the
   * `Schema::getCurrentSchemaName` equivalent) — real on Postgres/SQL Server; `null` on
   * MySQL/MariaDB/SQLite, as described above.
   */
  async getCurrentSchemaName(): Promise<string | null> {
    return new SchemaInspector(this.connection).getCurrentSchemaName()
  }

  /**
   * The connection's schema search order, or `null` where the dialect has no such concept (the
   * `Schema::getCurrentSchemaListing` equivalent) — only Postgres has one (`search_path`); SQL
   * Server has a single default schema, not a search order (see {@link getCurrentSchemaName}).
   */
  async getCurrentSchemaListing(): Promise<string[] | null> {
    return new SchemaInspector(this.connection).getCurrentSchemaListing()
  }

  /**
   * Split a `"schema.table"` (or bare `"table"`) reference into its parts (the
   * `Schema::parseSchemaAndTable` equivalent). `withDefaultSchema` fills in a bare table's schema:
   * a literal string uses it directly, `true` resolves it via {@link getCurrentSchemaName}.
   *
   * Unlike Laravel's synchronous version (which reads the default schema from connection config),
   * this is `async`: this port has no connection config to read a default schema from, only the
   * live connection itself, so resolving `withDefaultSchema: true` means actually asking it —
   * there is no way to do that synchronously.
   */
  async parseSchemaAndTable(
    reference: string,
    withDefaultSchema: string | boolean = false,
  ): Promise<[schema: string | null, table: string]> {
    const segments = reference.split('.')
    if (segments.length > 2) {
      throw new Error(
        `Using three-part references is not supported ("${reference}"); use a separate connection for the schema instead.`,
      )
    }
    const table = segments[1] ?? segments[0]!
    if (segments.length === 2) return [segments[0]!, table]
    if (typeof withDefaultSchema === 'string') return [withDefaultSchema, table]
    if (withDefaultSchema) return [await this.getCurrentSchemaName(), table]
    return [null, table]
  }
}
