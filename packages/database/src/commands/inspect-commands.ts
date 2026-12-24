/** `db tables`, `db describe` and `db empty`: look at a database, or empty it. */
import { Schema } from '../schema'

import { DatabaseCommand } from './database-command'

export class DbShowCommand extends DatabaseCommand {
  static override signature = 'db tables'
  static override description = 'List the tables in the database'

  override async handle(): Promise<number> {
    const connection = await this.requireConnection()
    if (!connection) return 1
    const tables = await new Schema(connection).getTables()
    this.line(`${connection.dialect}, ${String(tables.length)} tables`)
    if (tables.length === 0) return 0
    const rows: string[][] = []
    for (const { name } of tables) rows.push([name, String(await connection.table(name).count())])
    this.table(['Table', 'Rows'], rows)
    return 0
  }
}

export class DbTableCommand extends DatabaseCommand {
  static override signature = 'db describe {table : The table to describe}'
  static override description = 'Show the columns and indexes of a table'

  override async handle(): Promise<number> {
    const connection = await this.requireConnection()
    if (!connection) return 1
    const schema = new Schema(connection)
    const table = String(this.argument('table'))
    if (!(await schema.hasTable(table))) {
      this.error(`There is no table [${table}]. Run db tables to list them.`)
      return 1
    }
    const columns = await schema.getColumns(table)
    this.table(
      ['Column', 'Type', 'Nullable', 'Default'],
      columns.map((column) => [
        column.name,
        column.type + (column.autoIncrement ? ' auto increment' : ''),
        column.nullable ? 'yes' : 'no',
        column.default ?? '',
      ]),
    )
    const indexes = await schema.getIndexes(table)
    if (indexes.length > 0) {
      this.table(
        ['Index', 'Columns', 'Kind'],
        indexes.map((index) => [
          index.name,
          index.columns.join(', '),
          index.primary ? 'primary' : index.unique ? 'unique' : 'index',
        ]),
      )
    }
    return 0
  }
}

export class DbQueryCommand extends DatabaseCommand {
  static override signature =
    'db query {sql : The statement, in quotes} {--force : Allow changes without asking}'
  static override description = 'Run one SQL statement and print the result'

  override async handle(): Promise<number> {
    const sql = String(this.argument('sql')).trim()
    const reads = /^(select|show|explain|describe|pragma)\b/i.test(sql)
    if (!reads && !this.confirmToProceed('This statement may change the database.')) return 1
    const connection = await this.requireConnection()
    if (!connection) return 1
    if (!reads) {
      const result = await connection.statement(sql)
      this.info(`Done. Rows changed: ${String(result.changes)}.`)
      return 0
    }
    const rows = await connection.select(sql)
    const [first] = rows
    if (first === undefined) {
      this.info('No rows.')
      return 0
    }
    const columns = Object.keys(first)
    this.table(
      columns,
      rows.map((row) => columns.map((column) => cell(row[column]))),
    )
    return 0
  }
}

function cell(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'bigint') return value.toString()
  return value instanceof Date ? value.toISOString() : JSON.stringify(value)
}

export class DbWipeCommand extends DatabaseCommand {
  static override signature = 'db empty {--force : Do not ask first}'
  static override description = 'Drop every table'

  override async handle(): Promise<number> {
    if (!this.confirmToProceed('This will drop every table in the database.')) return 1
    const connection = await this.requireConnection()
    if (!connection) return 1
    await new Schema(connection).dropAllTables()
    this.info('Every table was dropped.')
    return 0
  }
}
