/**
 * `Schema` / `Blueprint` / `SchemaGrammar` — the `Illuminate\Database\Schema` equivalent for the
 * SQLite dialect. A `Blueprint` collects the columns, indexes, and foreign keys for a table; the
 * `SchemaGrammar` compiles a blueprint into CREATE/ALTER/DROP DDL; the `Schema` facade runs that
 * DDL through a {@link Connection}.
 */
import { Str } from '@mason/support'

import type { Connection } from './connection'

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

    if (column.isUseCurrent) {
      parts.push('DEFAULT CURRENT_TIMESTAMP')
    } else if (column.defaultValue !== undefined) {
      parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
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

    if (column.isUseCurrent) {
      parts.push('DEFAULT CURRENT_TIMESTAMP')
    } else if (column.defaultValue !== undefined) {
      parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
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

    if (column.isUseCurrent) {
      parts.push('DEFAULT CURRENT_TIMESTAMP')
    } else if (column.defaultValue !== undefined) {
      parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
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
}

/** Schema-grammar factories keyed by driver dialect; the base SQLite grammar is the fallback. */
const schemaGrammars: Record<string, () => SchemaGrammar> = {
  sqlite: () => new SchemaGrammar(),
  mysql: () => new MySqlSchemaGrammar(),
  mariadb: () => new MySqlSchemaGrammar(),
  pgsql: () => new PostgresSchemaGrammar(),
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
}
