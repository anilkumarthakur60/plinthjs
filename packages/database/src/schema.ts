/**
 * `Schema` / `Blueprint` / `SchemaGrammar` — the `Illuminate\Database\Schema` equivalent for the
 * SQLite dialect. A `Blueprint` collects the columns, indexes, and foreign keys for a table; the
 * `SchemaGrammar` compiles a blueprint into CREATE/ALTER/DROP DDL; the `Schema` facade runs that
 * DDL through a {@link Connection}.
 */
import type { Connection } from './connection'

/** The logical column types a {@link Blueprint} understands (the Laravel column-type set). */
export type ColumnType =
  | 'integer'
  | 'bigInteger'
  | 'increments'
  | 'boolean'
  | 'string'
  | 'text'
  | 'uuid'
  | 'json'
  | 'date'
  | 'dateTime'
  | 'timestamp'
  | 'float'
  | 'decimal'

/** A referential action for `ON DELETE` / `ON UPDATE` clauses (the Laravel foreign-key action). */
export type ForeignAction = 'cascade' | 'restrict' | 'set null' | 'no action'

/** A literal SQL-safe value usable as a column `DEFAULT`. */
export type DefaultValue = string | number | bigint | boolean | null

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
  /** Whether the column is marked UNSIGNED (a no-op marker on SQLite). */
  isUnsigned = false
  /** Whether the integer primary key auto-increments. */
  isAutoIncrement = false

  constructor(
    readonly name: string,
    readonly type: ColumnType,
    /** Type-specific metadata: string length, decimal precision/scale. */
    readonly parameters: { length?: number; precision?: number; scale?: number } = {},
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

  /** Mark the column UNSIGNED — a no-op on SQLite (the `->unsigned()` equivalent). */
  unsigned(): this {
    this.isUnsigned = true
    return this
  }

  /** Mark the integer primary key as AUTOINCREMENT (the `->autoIncrement()` equivalent). */
  autoIncrement(): this {
    this.isAutoIncrement = true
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
 * equivalent).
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
}

/**
 * `Blueprint` — collects the columns, foreign keys, and indexes for one table (the
 * `Illuminate\Database\Schema\Blueprint` equivalent). Each column method registers and returns a
 * {@link ColumnDefinition} so modifiers chain.
 */
export class Blueprint {
  /** The columns declared on this table, in declaration order. */
  readonly columns: ColumnDefinition[] = []
  /** The foreign-key constraints declared on this table. */
  readonly foreignKeys: ForeignKeyDefinition[] = []

  constructor(readonly table: string) {}

  private addColumn(
    name: string,
    type: ColumnType,
    parameters: { length?: number; precision?: number; scale?: number } = {},
  ): ColumnDefinition {
    const column = new ColumnDefinition(name, type, parameters)
    this.columns.push(column)
    return column
  }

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

  /** A variable-length string column (the `->string()` equivalent). */
  string(name: string, length = 255): ColumnDefinition {
    return this.addColumn(name, 'string', { length })
  }

  /** A TEXT column (the `->text()` equivalent). */
  text(name: string): ColumnDefinition {
    return this.addColumn(name, 'text')
  }

  /** A BOOLEAN column stored as INTEGER affinity (the `->boolean()` equivalent). */
  boolean(name: string): ColumnDefinition {
    return this.addColumn(name, 'boolean')
  }

  /** A floating-point column with REAL affinity (the `->float()` equivalent). */
  float(name: string): ColumnDefinition {
    return this.addColumn(name, 'float')
  }

  /** A fixed-precision decimal column with REAL affinity (the `->decimal()` equivalent). */
  decimal(name: string, precision = 8, scale = 2): ColumnDefinition {
    return this.addColumn(name, 'decimal', { precision, scale })
  }

  /** A DATE column stored as TEXT (the `->date()` equivalent). */
  date(name: string): ColumnDefinition {
    return this.addColumn(name, 'date')
  }

  /** A DATETIME column stored as TEXT (the `->dateTime()` equivalent). */
  dateTime(name: string): ColumnDefinition {
    return this.addColumn(name, 'dateTime')
  }

  /** A TIMESTAMP column stored as TEXT (the `->timestamp()` equivalent). */
  timestamp(name: string): ColumnDefinition {
    return this.addColumn(name, 'timestamp')
  }

  /** A JSON column stored as TEXT (the `->json()` equivalent). */
  json(name: string): ColumnDefinition {
    return this.addColumn(name, 'json')
  }

  /** A UUID column stored as TEXT (the `->uuid()` equivalent). */
  uuid(name: string): ColumnDefinition {
    return this.addColumn(name, 'uuid')
  }

  /** Add nullable `created_at` + `updated_at` timestamp columns (the `->timestamps()` equivalent). */
  timestamps(): void {
    this.timestamp('created_at').nullable()
    this.timestamp('updated_at').nullable()
  }

  /** An unsigned big-integer foreign-key column (the `->foreignId()` equivalent). */
  foreignId(name: string): ColumnDefinition {
    return this.addColumn(name, 'bigInteger').unsigned()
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
  typeAffinity(type: ColumnType): 'INTEGER' | 'TEXT' | 'REAL' {
    switch (type) {
      case 'integer':
      case 'bigInteger':
      case 'boolean':
      case 'increments': {
        return 'INTEGER'
      }
      case 'string':
      case 'text':
      case 'uuid':
      case 'json':
      case 'date':
      case 'dateTime':
      case 'timestamp': {
        return 'TEXT'
      }
      case 'float':
      case 'decimal': {
        return 'REAL'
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

  /** Compile a single column definition into its DDL fragment (without a trailing comma). */
  compileColumn(column: ColumnDefinition): string {
    const parts = [`${this.wrap(column.name)} ${this.typeAffinity(column.type)}`]

    if (column.isPrimary) {
      parts.push('PRIMARY KEY')
      if (column.isAutoIncrement) parts.push('AUTOINCREMENT')
    }

    if (!column.isNullable && !column.isPrimary) parts.push('NOT NULL')

    if (column.defaultValue !== undefined) {
      parts.push(`DEFAULT ${this.formatDefault(column.defaultValue)}`)
    }

    if (column.isUnique && !column.isPrimary) parts.push('UNIQUE')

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
    return `CREATE TABLE ${this.wrap(table)} (${definitions.join(', ')})`
  }

  /** Compile a `CREATE TABLE IF NOT EXISTS` statement from a blueprint. */
  compileCreateIfNotExists(table: string, blueprint: Blueprint): string {
    return this.compileCreate(table, blueprint).replace(
      'CREATE TABLE ',
      'CREATE TABLE IF NOT EXISTS ',
    )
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
}

/**
 * `Schema` — the high-level schema facade (the `Illuminate\Support\Facades\Schema` equivalent).
 * Builds blueprints, compiles them via a {@link SchemaGrammar}, and runs the DDL through a
 * {@link Connection}.
 */
export class Schema {
  private readonly grammar: SchemaGrammar

  constructor(private readonly connection: Connection) {
    this.grammar = new SchemaGrammar()
  }

  /** Create a new table from a blueprint callback (the `Schema::create` equivalent). */
  async create(table: string, callback: (blueprint: Blueprint) => void): Promise<void> {
    const blueprint = new Blueprint(table)
    callback(blueprint)
    await this.connection.statement(this.grammar.compileCreate(table, blueprint))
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
   * Alter an existing table, adding each declared column via `ALTER TABLE ADD COLUMN`
   * (the `Schema::table` equivalent).
   */
  async table(table: string, callback: (blueprint: Blueprint) => void): Promise<void> {
    const blueprint = new Blueprint(table)
    callback(blueprint)
    for (const column of blueprint.columns) {
      const single = new Blueprint(table)
      single.columns.push(column)
      await this.connection.statement(this.grammar.compileAdd(table, single))
    }
  }

  /** Whether a table exists (the `Schema::hasTable` equivalent). */
  async hasTable(table: string): Promise<boolean> {
    const rows = await this.connection.select(
      `select "name" from "sqlite_master" where "type" = ? and "name" = ?`,
      ['table', table],
    )
    return rows.length > 0
  }

  /** Whether a column exists on a table (the `Schema::hasColumn` equivalent). */
  async hasColumn(table: string, column: string): Promise<boolean> {
    const rows = await this.connection.select(`PRAGMA table_info(${this.grammar.wrap(table)})`)
    return rows.some((row) => row['name'] === column)
  }
}
