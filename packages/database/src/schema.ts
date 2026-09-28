/**
 * `Schema` / `Blueprint` / `SchemaGrammar` — the `Illuminate\Database\Schema` equivalent for the
 * SQLite dialect. A `Blueprint` collects the columns, indexes, and foreign keys for a table; the
 * `SchemaGrammar` compiles a blueprint into CREATE/ALTER/DROP DDL; the `Schema` facade runs that
 * DDL through a {@link Connection}.
 */
import { Str } from '@mason/support'

import { SchemaInspector } from './introspection'

import type { Connection } from './connection'
import type { ColumnInfo, ForeignKeyInfo, IndexInfo, TableInfo, ViewInfo } from './introspection'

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

/** A referential action for `ON DELETE` / `ON UPDATE` clauses (the Laravel foreign-key action). */
export type ForeignAction = 'cascade' | 'restrict' | 'set null' | 'no action'

/** A literal SQL-safe value usable as a column `DEFAULT`. */
export type DefaultValue = string | number | bigint | boolean | null

/** Type-specific column metadata: string length, decimal precision/scale, enum/set members. */
export interface ColumnParameters {
  length?: number
  precision?: number
  scale?: number
  allowed?: readonly string[]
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

  /** Add a UNIQUE constraint (the `->unique()` equivalent). */
  unique(): this {
    this.isUnique = true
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
}

/** A pending foreign-key definition collected by a {@link Blueprint}. */
export interface ForeignKeyDefinition {
  column: string
  referencesColumn: string
  onTable: string
  onDeleteAction?: ForeignAction
  onUpdateAction?: ForeignAction
}

/**
 * The fluent builder returned by {@link Blueprint.foreign}: `.references(col).on(table)
 * .onDelete(action).onUpdate(action)` (the `Illuminate\Database\Schema\ForeignKeyDefinition`
 * equivalent), plus Laravel's `cascadeOnDelete()`-style shorthands.
 */
export class ForeignKeyBuilder {
  constructor(private readonly definition: ForeignKeyDefinition) {}

  /** Set the referenced column on the foreign table. */
  references(column: string): this {
    this.definition.referencesColumn = column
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

  /** `ON UPDATE cascade` — the `->cascadeOnUpdate()` shorthand. */
  cascadeOnUpdate(): this {
    return this.onUpdate('cascade')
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

/** The kinds of standalone indexes a {@link Blueprint} can declare. */
export type IndexType = 'index' | 'unique' | 'fullText' | 'spatialIndex'

/** A table-level index declared on a {@link Blueprint}. */
export interface IndexDefinition {
  type: IndexType
  columns: string[]
  name: string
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

/** Laravel's default index naming: `{table}_{col1}_{col2}_{suffix}` with `-`/`.` folded to `_`. */
function defaultIndexName(table: string, columns: readonly string[], suffix: string): string {
  return `${table}_${columns.join('_')}_${suffix}`.replaceAll(/[-.]/g, '_')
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

  /** A big auto-incrementing primary key column (the `->id()` equivalent). */
  id(name = 'id'): ColumnDefinition {
    return this.addColumn(name, 'increments').primary().autoIncrement().unsigned()
  }

  /** An auto-incrementing integer primary key (the `->increments()` equivalent). */
  increments(name: string): ColumnDefinition {
    return this.addColumn(name, 'increments').primary().autoIncrement().unsigned()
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

  /** A floating-point column with REAL affinity (the `->float()` equivalent). */
  float(name: string): ColumnDefinition {
    return this.addColumn(name, 'float')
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

  /** A DATETIME column stored as TEXT (the `->dateTime()` equivalent). */
  dateTime(name: string): ColumnDefinition {
    return this.addColumn(name, 'dateTime')
  }

  /**
   * A timezone-aware DATETIME (the `->dateTimeTz()` equivalent). SQLite and MySQL have no
   * distinct tz-aware type here, so this aliases {@link dateTime}, as documented.
   */
  dateTimeTz(name: string): ColumnDefinition {
    return this.dateTime(name)
  }

  /** A TIMESTAMP column stored as TEXT (the `->timestamp()` equivalent). */
  timestamp(name: string): ColumnDefinition {
    return this.addColumn(name, 'timestamp')
  }

  /**
   * A timezone-aware TIMESTAMP (the `->timestampTz()` equivalent). Aliases {@link timestamp} on
   * these dialects, as documented.
   */
  timestampTz(name: string): ColumnDefinition {
    return this.timestamp(name)
  }

  /** A TIME column (the `->time()` equivalent; TEXT affinity on SQLite). */
  time(name: string): ColumnDefinition {
    return this.addColumn(name, 'time')
  }

  /** A YEAR column (the `->year()` equivalent; plain INTEGER outside MySQL). */
  year(name: string): ColumnDefinition {
    return this.addColumn(name, 'year')
  }

  /** A binary/BLOB column (the `->binary()` equivalent). */
  binary(name: string): ColumnDefinition {
    return this.addColumn(name, 'binary')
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

  // --- Composites -------------------------------------------------------------

  /** Add nullable `created_at` + `updated_at` timestamp columns (the `->timestamps()` equivalent). */
  timestamps(): void {
    this.timestamp('created_at').nullable()
    this.timestamp('updated_at').nullable()
  }

  /** A nullable `deleted_at` timestamp for soft deletes (the `->softDeletes()` equivalent). */
  softDeletes(column = 'deleted_at'): ColumnDefinition {
    return this.timestamp(column).nullable()
  }

  /** The tz-aware twin of {@link softDeletes}; an alias on these dialects, as documented. */
  softDeletesTz(column = 'deleted_at'): ColumnDefinition {
    return this.softDeletes(column)
  }

  /** A nullable `remember_token` VARCHAR(100) (the `->rememberToken()` equivalent). */
  rememberToken(): ColumnDefinition {
    return this.string('remember_token', 100).nullable()
  }

  /** `{name}_type` + `{name}_id` columns with a composite index (the `->morphs()` equivalent). */
  morphs(name: string, indexName?: string): void {
    this.string(`${name}_type`)
    this.unsignedBigInteger(`${name}_id`)
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** The nullable twin of {@link morphs} (the `->nullableMorphs()` equivalent). */
  nullableMorphs(name: string, indexName?: string): void {
    this.string(`${name}_type`).nullable()
    this.unsignedBigInteger(`${name}_id`).nullable()
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** Morphs keyed by UUID (the `->uuidMorphs()` equivalent). */
  uuidMorphs(name: string, indexName?: string): void {
    this.string(`${name}_type`)
    this.uuid(`${name}_id`)
    this.index([`${name}_type`, `${name}_id`], indexName)
  }

  /** Morphs keyed by ULID (the `->ulidMorphs()` equivalent). */
  ulidMorphs(name: string, indexName?: string): void {
    this.string(`${name}_type`)
    this.ulid(`${name}_id`)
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

  /** Begin a foreign-key constraint on `column` (the `->foreign()` equivalent). */
  foreign(column: string): ForeignKeyBuilder {
    const definition: ForeignKeyDefinition = {
      column,
      referencesColumn: 'id',
      onTable: '',
    }
    this.foreignKeys.push(definition)
    return new ForeignKeyBuilder(definition)
  }

  // --- Indexes ---------------------------------------------------------------

  /** Declare a plain index over `columns` (the table-level `->index()` equivalent). */
  index(columns: string | string[], name?: string): void {
    this.addIndex('index', columns, name)
  }

  /** Declare a unique index over `columns` (the table-level `->unique()` equivalent). */
  unique(columns: string | string[], name?: string): void {
    this.addIndex('unique', columns, name)
  }

  /** Declare a FULLTEXT index (MySQL; SQLite throws a clear unsupported error at compile time). */
  fullText(columns: string | string[], name?: string): void {
    this.addIndex('fullText', columns, name)
  }

  /** Declare a SPATIAL index (MySQL only; other dialects throw at compile time). */
  spatialIndex(columns: string | string[], name?: string): void {
    this.addIndex('spatialIndex', columns, name)
  }

  private addIndex(type: IndexType, columns: string | string[], name?: string): void {
    const cols = typeof columns === 'string' ? [columns] : columns
    const suffix = type === 'spatialIndex' ? 'spatialindex' : type.toLowerCase()
    this.indexes.push({
      type,
      columns: cols,
      name: name ?? defaultIndexName(this.table, cols, suffix),
    })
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
    return [...this.indexes, ...fromColumns]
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
      case 'increments': {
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
      case 'timestamp':
      case 'time':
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
    }
  }

  /** Render a literal DEFAULT value into its SQL form (quote strings, 1/0 for booleans). */
  formatDefault(value: DefaultValue): string {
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
    const parts = [`${this.wrap(column.name)} ${this.typeAffinity(column.type)}`]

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
    let clause = `FOREIGN KEY(${this.wrap(foreign.column)}) REFERENCES ${this.wrap(
      foreign.onTable,
    )}(${this.wrap(foreign.referencesColumn)})`
    if (foreign.onDeleteAction) clause += ` ON DELETE ${foreign.onDeleteAction}`
    if (foreign.onUpdateAction) clause += ` ON UPDATE ${foreign.onUpdateAction}`
    return clause
  }

  /** Compile a `CREATE TABLE` statement from a blueprint (the `compileCreate` equivalent). */
  compileCreate(table: string, blueprint: Blueprint): string {
    const definitions = blueprint.columns.map((column) => this.compileColumn(column))
    for (const foreign of blueprint.foreignKeys) {
      definitions.push(this.compileForeignKey(foreign))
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
    const columns = index.columns.map((c) => this.wrap(c)).join(', ')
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
    }
  }
}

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
      case 'increments':
      case 'bigInteger': {
        type = 'BIGINT'
        break
      }
      case 'integer': {
        type = 'INT'
        break
      }
      case 'tinyInteger': {
        type = 'TINYINT'
        break
      }
      case 'smallInteger': {
        type = 'SMALLINT'
        break
      }
      case 'mediumInteger': {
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
      case 'dateTime': {
        type = 'DATETIME'
        break
      }
      case 'timestamp': {
        type = 'TIMESTAMP'
        break
      }
      case 'time': {
        type = 'TIME'
        break
      }
      case 'year': {
        type = 'YEAR'
        break
      }
      case 'binary': {
        type = 'BLOB'
        break
      }
      case 'float': {
        type = 'DOUBLE'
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
    }
    if (column.isUnsigned && this.isNumericType(column.type)) type += ' UNSIGNED'
    return type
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
      type === 'decimal' ||
      type === 'double' ||
      type === 'float'
    )
  }

  /** Compile a single column into its MySQL DDL fragment (concrete type, AUTO_INCREMENT, etc.). */
  override compileColumn(column: ColumnDefinition): string {
    const parts = [`${this.wrap(column.name)} ${this.columnType(column)}`]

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

  /** Compile a `->change()` alteration as `ALTER TABLE … MODIFY <definition>`. */
  override compileChange(table: string, column: ColumnDefinition): string[] {
    return [`ALTER TABLE ${this.wrap(table)} MODIFY ${this.compileColumn(column)}`]
  }

  /** MySQL supports all four index kinds via `CREATE [UNIQUE|FULLTEXT|SPATIAL] INDEX`. */
  override compileIndex(table: string, index: IndexDefinition): string {
    const columns = index.columns.map((c) => this.wrap(c)).join(', ')
    const keyword = {
      index: 'INDEX',
      unique: 'UNIQUE INDEX',
      fullText: 'FULLTEXT INDEX',
      spatialIndex: 'SPATIAL INDEX',
    }[index.type]
    return `CREATE ${keyword} ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
  }

  /** MySQL's structural commands — indexes/keys are dropped through `ALTER TABLE`. */
  override compileCommand(table: string, command: SchemaCommand): string[] {
    switch (command.type) {
      case 'dropIndex':
      case 'dropUnique': {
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
}

/**
 * `PostgresSchemaGrammar` — compiles a {@link Blueprint} into PostgreSQL DDL (the
 * `Illuminate\Database\Schema\Grammars\PostgresGrammar` equivalent). Double-quoted identifiers
 * come from the base; columns use concrete Postgres types (`BIGSERIAL` for increments, `JSONB`,
 * `INET`, `BYTEA`, …). Postgres has no `UNSIGNED`, `AFTER`/`FIRST`, or `ON UPDATE
 * CURRENT_TIMESTAMP`; those modifiers are documented no-ops here.
 */
export class PostgresSchemaGrammar extends SchemaGrammar {
  /** Map a logical {@link ColumnType} (with its parameters) to a concrete Postgres column type. */
  columnType(column: ColumnDefinition): string {
    const { length, precision, scale, allowed } = column.parameters
    switch (column.type) {
      case 'increments': {
        return 'BIGSERIAL'
      }
      case 'bigInteger': {
        return 'BIGINT'
      }
      case 'integer':
      case 'mediumInteger': {
        return 'INTEGER'
      }
      case 'tinyInteger':
      case 'smallInteger': {
        return 'SMALLINT'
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
        return 'TIMESTAMP'
      }
      case 'time': {
        return 'TIME'
      }
      case 'year': {
        return 'INTEGER'
      }
      case 'binary': {
        return 'BYTEA'
      }
      case 'float':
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
    }
  }

  /** Postgres renders boolean defaults as `true`/`false` literals. */
  override formatDefault(value: DefaultValue): string {
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    return super.formatDefault(value)
  }

  /** Compile a single column into its Postgres DDL fragment. */
  override compileColumn(column: ColumnDefinition): string {
    const parts = [`${this.wrap(column.name)} ${this.columnType(column)}`]

    if (column.virtualAsExpression !== undefined) {
      throw new Error('PostgreSQL only supports stored generated columns; use storedAs().')
    }
    if (column.storedAsExpression !== undefined) {
      parts.push(`GENERATED ALWAYS AS (${column.storedAsExpression}) STORED`)
    }

    if (column.isPrimary) parts.push('PRIMARY KEY')
    // BIGSERIAL is implicitly NOT NULL; everything else gets it explicitly.
    if (!column.isNullable && !column.isPrimary && column.type !== 'increments') {
      parts.push('NOT NULL')
    }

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

  /** Postgres indexes: standard B-tree, GIN over `to_tsvector` for fulltext, GIST for spatial. */
  override compileIndex(table: string, index: IndexDefinition): string {
    const columns = index.columns.map((c) => this.wrap(c)).join(', ')
    switch (index.type) {
      case 'index': {
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
      }
      case 'unique': {
        return `CREATE UNIQUE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} (${columns})`
      }
      case 'fullText': {
        const vectors = index.columns
          .map((c) => `to_tsvector('english', ${this.wrap(c)})`)
          .join(' || ')
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} USING GIN ((${vectors}))`
      }
      case 'spatialIndex': {
        return `CREATE INDEX ${this.wrap(index.name)} ON ${this.wrap(table)} USING GIST (${columns})`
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
      case 'dateTime':
      case 'timestamp': {
        return 'DATETIME'
      }
      case 'time': {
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
    const parts = [`${this.wrap(column.name)} ${this.columnType(column)}`]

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
   * Compile a `CREATE TABLE`, adding a table-level `PRIMARY KEY (...)` clause for any
   * non-auto-incrementing primary column (see {@link primaryKeyClause}) after the foreign keys,
   * matching Laravel's `addForeignKeys()` then `addPrimaryKeys()` ordering.
   */
  override compileCreate(table: string, blueprint: Blueprint): string {
    const definitions = blueprint.columns.map((column) => this.compileColumn(column))
    for (const foreign of blueprint.foreignKeys) definitions.push(this.compileForeignKey(foreign))
    const primaryKey = this.primaryKeyClause(blueprint.columns)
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
  compileAddForeignKey(table: string, foreign: ForeignKeyDefinition): never {
    throw new Error(
      `SQLite cannot add a foreign key to an existing table (attempted on "${table}", column ` +
        `"${foreign.column}"); foreign keys must be declared inline when the table is created. ` +
        `Rebuild the table instead via SqliteSchemaGrammar.compileRebuild(table, target).`,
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
    const primaryKey = this.primaryKeyClause(target.columns)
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
 * version. Laravel's other two differences don't survive the port: the pre-10.5.2 `sp_rename`-free
 * `RENAME COLUMN` fallback needs that same version probe (this port always emits the modern form,
 * which is also what `MySqlSchemaGrammar` already does), and its `geometry` subtype/SRID column type
 * has no equivalent `ColumnType` here. Reproducing either would be inventing behaviour this port has
 * no way to select at compile time, so neither is included.
 */
export class MariaDbSchemaGrammar extends MySqlSchemaGrammar {
  /** MariaDB (>= 10.7) has a native `UUID` storage type; MySQL still stores uuid as `CHAR(36)`. */
  override columnType(column: ColumnDefinition): string {
    if (column.type === 'uuid') return 'UUID'
    return super.columnType(column)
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
   * — including numbers and booleans — as a string; SQL Server converts on insert. Only a raw
   * expression (here: {@link useCurrentExpression}'s output) bypasses this and is emitted unquoted.
   */
  override formatDefault(value: DefaultValue): string {
    if (value === null) return 'null'
    if (typeof value === 'boolean') return `'${value ? 1 : 0}'`
    return `'${String(value).replaceAll("'", "''")}'`
  }

  /** Map a logical {@link ColumnType} (with its parameters) to a concrete SQL Server column type. */
  columnType(column: ColumnDefinition): string {
    const { length, precision, scale, allowed } = column.parameters
    switch (column.type) {
      case 'increments':
      case 'bigInteger': {
        return 'BIGINT'
      }
      case 'integer':
      case 'mediumInteger': {
        return 'INT'
      }
      case 'tinyInteger': {
        return 'TINYINT'
      }
      case 'smallInteger': {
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
        return 'DATETIME2'
      }
      case 'time': {
        return 'TIME'
      }
      case 'year': {
        return 'INT'
      }
      case 'binary': {
        return 'VARBINARY(MAX)'
      }
      case 'float': {
        return 'FLOAT'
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
      return `${this.wrap(column.name)} AS (${column.virtualAsExpression})`
    }

    const parts = [`${this.wrap(column.name)} ${this.columnType(column)}`]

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

  /** Compile a `CREATE TABLE`; a temporary table is named with a `#` prefix, not a keyword. */
  override compileCreate(table: string, blueprint: Blueprint): string {
    const name = blueprint.isTemporary ? `#${table}` : table
    const definitions = blueprint.columns.map((column) => this.compileColumn(column))
    for (const foreign of blueprint.foreignKeys) {
      definitions.push(this.compileForeignKey(foreign))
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
    const columns = index.columns.map((c) => this.wrap(c)).join(', ')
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

  /** Create a new table from a blueprint callback (the `Schema::create` equivalent). */
  async create(table: string, callback: (blueprint: Blueprint) => void): Promise<void> {
    const blueprint = new Blueprint(table)
    callback(blueprint)
    await this.connection.statement(this.grammar.compileCreate(table, blueprint))
    for (const sql of this.grammar.compileIndexes(table, blueprint)) {
      await this.connection.statement(sql)
    }
  }

  /** Create a table only when it does not already exist (the `Schema::createIfNotExists` equivalent). */
  async createIfNotExists(table: string, callback: (blueprint: Blueprint) => void): Promise<void> {
    const blueprint = new Blueprint(table)
    callback(blueprint)
    await this.connection.statement(this.grammar.compileCreateIfNotExists(table, blueprint))
  }

  /** Drop a table (the `Schema::drop` equivalent). */
  async drop(table: string): Promise<void> {
    await this.connection.statement(this.grammar.compileDrop(table))
  }

  /** Drop a table only when it exists (the `Schema::dropIfExists` equivalent). */
  async dropIfExists(table: string): Promise<void> {
    await this.connection.statement(this.grammar.compileDropIfExists(table))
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
    for (const column of blueprint.columns) {
      if (column.isChange) {
        for (const sql of this.grammar.compileChange(table, column)) {
          await this.connection.statement(sql)
        }
        continue
      }
      const single = new Blueprint(table)
      single.columns.push(column)
      await this.connection.statement(this.grammar.compileAdd(table, single))
    }
    for (const sql of this.grammar.compileIndexes(table, blueprint)) {
      await this.connection.statement(sql)
    }
    for (const sql of this.grammar.compileCommands(table, blueprint)) {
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

  /** The tables visible on this connection (the `Schema::getTables` equivalent). */
  async getTables(): Promise<TableInfo[]> {
    return new SchemaInspector(this.connection).getTables()
  }

  /** The views visible on this connection (the `Schema::getViews` equivalent). */
  async getViews(): Promise<ViewInfo[]> {
    return new SchemaInspector(this.connection).getViews()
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
}
