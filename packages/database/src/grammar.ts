/**
 * `Grammar` — compiles a {@link QuerySpec} into SQL + ordered bindings. A pure function of the
 * spec; it holds no state. This is the SQLite-flavoured grammar (double-quoted identifiers,
 * `?` placeholders); other dialects subclass and override the small differences.
 */
import { isExpression } from './expression'

import type { Binding, Row } from './driver'
import type {
  Aggregate,
  Column,
  JoinClause,
  Lock,
  OrderClause,
  QuerySpec,
  SelectColumn,
  UnionClause,
  WhereClause,
} from './types'

export interface CompiledQuery {
  sql: string
  bindings: Binding[]
}

/** A parsed `column->path` JSON selector: the column itself plus a JSONPath (`$.a.b`) or null. */
interface JsonPath {
  field: string
  path: string | null
}

export class Grammar {
  // --- SELECT --------------------------------------------------------------

  compileSelect(spec: QuerySpec): CompiledQuery {
    const bindings: Binding[] = []
    const parts: string[] = []

    if (spec.aggregate) {
      parts.push(`select ${this.compileAggregate(spec.aggregate)}`)
    } else {
      const cols = spec.columns.length > 0 ? this.compileColumns(spec.columns, bindings) : '*'
      parts.push(`select ${spec.distinct ? 'distinct ' : ''}${cols}`)
    }

    parts.push(`from ${this.compileFrom(spec, bindings)}`)

    for (const join of spec.joins) parts.push(this.compileJoin(join, bindings))

    if (spec.wheres.length > 0) parts.push(`where ${this.compileWheres(spec.wheres, bindings)}`)
    if (spec.groups.length > 0) parts.push(`group by ${this.columnize(spec.groups)}`)
    if (spec.havings.length > 0) parts.push(`having ${this.compileWheres(spec.havings, bindings)}`)

    // With unions present, wrap the base select and append each `union [all] <member>` before the
    // outer order/limit/offset, mirroring Laravel's `compileUnions`. Each member is wrapped via
    // {@link wrapUnion} (SQLite cannot parenthesise a bare compound operand).
    let sql = parts.join(' ')
    if (spec.unions.length > 0) {
      sql = `${this.wrapUnion(sql)}${this.compileUnions(spec.unions, bindings)}`
    }

    if (spec.orders.length > 0) {
      sql += ` order by ${spec.orders.map((o) => this.compileOrder(o)).join(', ')}`
    }
    if (spec.limit !== null) sql += ` limit ${this.integer(spec.limit)}`
    if (spec.offset !== null) sql += ` offset ${this.integer(spec.offset)}`

    if (spec.lock !== null) {
      const lock = this.compileLock(spec.lock)
      if (lock !== '') sql += ` ${lock}`
    }

    return { sql, bindings }
  }

  // --- INSERT / UPDATE / DELETE -------------------------------------------

  compileInsert(table: string, rows: Row[]): CompiledQuery {
    const columns = Object.keys(rows[0] ?? {})
    // An all-defaults row — `insert({})` — has no column list; SQLite/Postgres spell that
    // `default values` (the Laravel `Grammar::compileInsert` empty-values branch). MySQL
    // overrides this with its `() values ()` form.
    if (columns.length === 0) {
      return { sql: this.compileEmptyInsert(table), bindings: [] }
    }
    const bindings: Binding[] = []
    const tuples = rows.map((row) => {
      const placeholders = columns.map((col) => {
        bindings.push(row[col] as Binding)
        return '?'
      })
      return `(${placeholders.join(', ')})`
    })
    const cols = columns.map((c) => this.wrapIdentifier(c)).join(', ')
    return {
      sql: `insert into ${this.wrapTable(table)} (${cols}) values ${tuples.join(', ')}`,
      bindings,
    }
  }

  /** The SQL for a row of nothing but defaults; MySQL spells this differently. */
  protected compileEmptyInsert(table: string): string {
    return `insert into ${this.wrapTable(table)} default values`
  }

  /**
   * Compile an insert that silently skips conflicting rows — `insert or ignore into …` — the
   * `SQLiteGrammar::compileInsertOrIgnore` equivalent. MySQL (`insert ignore`) and Postgres
   * (`on conflict do nothing`) override this.
   */
  compileInsertOrIgnore(table: string, rows: Row[]): CompiledQuery {
    const insert = this.compileInsert(table, rows)
    return {
      sql: insert.sql.replace(/^insert into/, 'insert or ignore into'),
      bindings: insert.bindings,
    }
  }

  /**
   * Compile an `insert into … (<columns>) <select>` from a subquery — the
   * `Grammar::compileInsertUsing` equivalent.
   */
  compileInsertUsing(table: string, columns: readonly string[], spec: QuerySpec): CompiledQuery {
    const select = this.compileSelect(spec)
    const cols = columns.map((c) => this.wrapIdentifier(c)).join(', ')
    return {
      sql: `insert into ${this.wrapTable(table)} (${cols}) ${select.sql}`,
      bindings: select.bindings,
    }
  }

  /**
   * Compile the insert used by `insertGetId`. The base/MySQL form is a plain insert (the driver
   * surfaces `lastInsertId`); Postgres overrides this to append `returning <sequence>` so a
   * Postgres driver can populate `lastInsertId` from the returned row.
   */
  compileInsertGetId(table: string, row: Row, _sequence = 'id'): CompiledQuery {
    return this.compileInsert(table, [row])
  }

  /**
   * Compile an "upsert" — `insert ... on conflict (<uniqueBy>) do update set ...` — the SQLite
   * `Illuminate\Database\Query\Grammars\SQLiteGrammar::compileUpsert` equivalent. `uniqueBy` names
   * the conflict-target column(s); `update` (when omitted) defaults to every inserted column that
   * is not part of `uniqueBy`, each set to its `excluded` value.
   */
  compileUpsert(
    table: string,
    rows: Row[],
    uniqueBy: readonly string[],
    update?: readonly string[],
  ): CompiledQuery {
    const insert = this.compileInsert(table, rows)
    const columns = Object.keys(rows[0] ?? {})
    const updateColumns = update ?? columns.filter((column) => !uniqueBy.includes(column))
    const conflict = uniqueBy.map((column) => this.wrapIdentifier(column)).join(', ')
    const assignments = updateColumns
      .map((column) => `${this.wrapIdentifier(column)} = ${this.wrapExcluded(column)}`)
      .join(', ')
    return {
      sql: `${insert.sql} on conflict (${conflict}) do update set ${assignments}`,
      bindings: insert.bindings,
    }
  }

  compileUpdate(spec: QuerySpec, values: Row): CompiledQuery {
    const bindings: Binding[] = []
    const sets = Object.entries(values).map(([col, value]) => {
      // Raw expressions (`incrementEach`'s `"hits" + 1`) are emitted verbatim, not bound.
      if (isExpression(value)) return `${this.wrapIdentifier(col)} = ${value.value}`
      bindings.push(value as Binding)
      return `${this.wrapIdentifier(col)} = ?`
    })
    let sql = `update ${this.wrapTable(spec.table)} set ${sets.join(', ')}`
    if (spec.wheres.length > 0) sql += ` where ${this.compileWheres(spec.wheres, bindings)}`
    return { sql, bindings }
  }

  compileDelete(spec: QuerySpec): CompiledQuery {
    const bindings: Binding[] = []
    let sql = `delete from ${this.wrapTable(spec.table)}`
    if (spec.wheres.length > 0) sql += ` where ${this.compileWheres(spec.wheres, bindings)}`
    return { sql, bindings }
  }

  // --- Raw SQL interpolation ------------------------------------------------

  /**
   * Interpolate `bindings` into `sql`'s `?` placeholders, properly quoted — the engine behind
   * `QueryBuilder::toRawSql` (Laravel's `Grammar::substituteBindingsIntoRawSql`).
   */
  substituteBindings(sql: string, bindings: readonly Binding[]): string {
    let index = 0
    return sql.replaceAll('?', () => {
      // `?? null` only catches a missing binding (`undefined`); real `null`/`false`/`0` pass through.
      const value = bindings[index] ?? null
      index += 1
      return this.escapeBinding(value)
    })
  }

  /** Render one binding as a safe SQL literal (single-quoted strings, 1/0 booleans, hex blobs). */
  protected escapeBinding(value: Binding): string {
    if (value === null) return 'null'
    if (typeof value === 'boolean') return value ? '1' : '0'
    if (typeof value === 'number' || typeof value === 'bigint') return String(value)
    if (value instanceof Date) return `'${value.toISOString()}'`
    if (value instanceof Uint8Array) {
      return `x'${Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')}'`
    }
    return `'${value.replaceAll("'", "''")}'`
  }

  // --- Clause compilers ----------------------------------------------------

  protected compileAggregate(aggregate: Aggregate): string {
    return `${aggregate.fn}(${this.wrap(aggregate.column)}) as "aggregate"`
  }

  /** Compile the select list, expanding `selectSub` subqueries as `(<select>) as "alias"`. */
  protected compileColumns(columns: SelectColumn[], bindings: Binding[]): string {
    return columns
      .map((column) => {
        if (typeof column === 'string' || isExpression(column)) return this.wrap(column)
        const sub = this.compileSelect(column.spec)
        for (const v of sub.bindings) bindings.push(v)
        return `(${sub.sql}) as ${this.wrapSegment(column.as)}`
      })
      .join(', ')
  }

  /** Compile the `from` source: the table, or a `fromSub` subquery under an alias. */
  protected compileFrom(spec: QuerySpec, bindings: Binding[]): string {
    if (spec.fromSub) {
      const sub = this.compileSelect(spec.fromSub.spec)
      for (const v of sub.bindings) bindings.push(v)
      return `(${sub.sql}) as ${this.wrapSegment(spec.fromSub.as)}`
    }
    return this.wrapTable(spec.table)
  }

  protected compileJoin(join: JoinClause, bindings: Binding[]): string {
    if (join.type === 'cross') return `cross join ${this.wrapTable(join.table)}`
    if (join.type === 'sub') {
      const sub = this.compileSelect(join.spec)
      for (const v of sub.bindings) bindings.push(v)
      return (
        `${join.joinType} join (${sub.sql}) as ${this.wrapSegment(join.as)} ` +
        `on ${this.wrap(join.first)} ${join.operator} ${this.wrap(join.second)}`
      )
    }
    return `${join.type} join ${this.wrapTable(join.table)} on ${this.wrap(join.first)} ${join.operator} ${this.wrap(join.second)}`
  }

  protected compileOrder(order: OrderClause): string {
    if (order.type === 'raw') return order.sql
    return `${this.wrap(order.column)} ${order.direction}`
  }

  protected compileWheres(wheres: WhereClause[], bindings: Binding[]): string {
    return wheres
      .map((where, index) => {
        const prefix = index === 0 ? '' : `${where.boolean} `
        return prefix + this.compileWhere(where, bindings)
      })
      .join(' ')
  }

  protected compileWhere(where: WhereClause, bindings: Binding[]): string {
    switch (where.type) {
      case 'basic': {
        bindings.push(where.value)
        return `${this.wrap(where.column)} ${where.operator} ?`
      }
      case 'in': {
        if (where.values.length === 0) return where.not ? '1 = 1' : '0 = 1'
        for (const v of where.values) bindings.push(v)
        const placeholders = where.values.map(() => '?').join(', ')
        return `${this.wrap(where.column)} ${where.not ? 'not in' : 'in'} (${placeholders})`
      }
      case 'inRaw': {
        if (where.values.length === 0) return where.not ? '1 = 1' : '0 = 1'
        const literals = where.values.map(String).join(', ')
        return `${this.wrap(where.column)} ${where.not ? 'not in' : 'in'} (${literals})`
      }
      case 'null': {
        return `${this.wrap(where.column)} is ${where.not ? 'not ' : ''}null`
      }
      case 'between': {
        bindings.push(where.from, where.to)
        return `${this.wrap(where.column)} ${where.not ? 'not ' : ''}between ? and ?`
      }
      case 'column': {
        return `${this.wrap(where.first)} ${where.operator} ${this.wrap(where.second)}`
      }
      case 'nested': {
        return `${where.not ? 'not ' : ''}(${this.compileWheres(where.wheres, bindings)})`
      }
      case 'raw': {
        for (const v of where.bindings) bindings.push(v)
        return where.sql
      }
      case 'exists': {
        const sub = this.compileSelect(where.spec)
        for (const v of sub.bindings) bindings.push(v)
        return `${where.not ? 'not ' : ''}exists (${sub.sql})`
      }
      case 'date': {
        return this.compileDateBasedWhere(where, bindings)
      }
      case 'like': {
        return this.compileWhereLike(where, bindings)
      }
      case 'jsonContains': {
        return this.compileJsonContains(where, bindings)
      }
      case 'jsonLength': {
        return this.compileJsonLength(where, bindings)
      }
    }
  }

  /**
   * Compile a `whereDate`/`whereDay`/`whereMonth`/`whereYear`/`whereTime` clause. SQLite extracts
   * the part with `strftime` and compares against a text cast — the
   * `SQLiteGrammar::dateBasedWhere` equivalent. MySQL/Postgres override with native functions.
   */
  protected compileDateBasedWhere(
    where: Extract<WhereClause, { type: 'date' }>,
    bindings: Binding[],
  ): string {
    const formats = {
      date: '%Y-%m-%d',
      day: '%d',
      month: '%m',
      year: '%Y',
      time: '%H:%M:%S',
    } as const
    bindings.push(where.value)
    return `strftime('${formats[where.part]}', ${this.wrap(where.column)}) ${where.operator} cast(? as text)`
  }

  /**
   * Compile a `whereLike` with its case-sensitivity flag. SQLite's `like` is case-insensitive, so
   * the case-sensitive form uses `glob`, translating `%`/`_` wildcards to glob's `*`/`?` — the
   * `SQLiteGrammar::whereLike` approach. MySQL (`like binary`) and Postgres (`ilike`) override.
   */
  protected compileWhereLike(
    where: Extract<WhereClause, { type: 'like' }>,
    bindings: Binding[],
  ): string {
    if (where.caseSensitive) {
      bindings.push(where.value.replaceAll('%', '*').replaceAll('_', '?'))
      return `${this.wrap(where.column)} ${where.not ? 'not glob' : 'glob'} ?`
    }
    bindings.push(where.value)
    return `${this.wrap(where.column)} ${where.not ? 'not like' : 'like'} ?`
  }

  /**
   * Compile a `whereJsonContains`. SQLite has no `json_contains`, so membership is expressed as an
   * `exists` over `json_each` — the `SQLiteGrammar::compileJsonContains` equivalent.
   */
  protected compileJsonContains(
    where: Extract<WhereClause, { type: 'jsonContains' }>,
    bindings: Binding[],
  ): string {
    const { field, path } = this.parseJsonPath(where.column)
    const source = path ? `${this.wrapIdentifier(field)}, '${path}'` : this.wrapIdentifier(field)
    bindings.push(where.value as Binding)
    return `${where.not ? 'not ' : ''}exists (select 1 from json_each(${source}) where ${this.wrapIdentifier('json_each.value')} is ?)`
  }

  /** Compile a `whereJsonLength` — `json_array_length(col[, '$.path']) <op> ?` on SQLite. */
  protected compileJsonLength(
    where: Extract<WhereClause, { type: 'jsonLength' }>,
    bindings: Binding[],
  ): string {
    const { field, path } = this.parseJsonPath(where.column)
    const source = path ? `${this.wrapIdentifier(field)}, '${path}'` : this.wrapIdentifier(field)
    bindings.push(where.value)
    return `json_array_length(${source}) ${where.operator} ?`
  }

  /** Compile each union as ` union [all] <member>`, appending its bindings — `compileUnions`. */
  protected compileUnions(unions: UnionClause[], bindings: Binding[]): string {
    return unions
      .map((union) => {
        const compiled = this.compileSelect(union.spec)
        for (const v of compiled.bindings) bindings.push(v)
        return ` union ${union.all ? 'all ' : ''}${this.wrapUnion(compiled.sql)}`
      })
      .join('')
  }

  /**
   * Wrap one operand of a compound (union) select. SQLite forbids parenthesising a bare compound
   * operand, so it nests the select in a `from` subquery — the `SQLiteGrammar::wrapUnion`
   * equivalent. Dialects that allow `(<select>)` operands override this.
   */
  protected wrapUnion(sql: string): string {
    return `select * from (${sql})`
  }

  /**
   * Compile a pessimistic lock into the standard `for update` / `for share` clause — the base
   * `Grammar::compileLock` equivalent. SQLite does not support row locks and silently relies on
   * its connection-level locking, so a SQLite deployment overrides this to emit nothing; it is
   * kept here so the lock survives into the compiled SQL for dialects that honour it.
   */
  protected compileLock(lock: Lock): string {
    return lock === 'update' ? 'for update' : 'for share'
  }

  // --- Identifier wrapping -------------------------------------------------

  wrap(value: Column): string {
    if (isExpression(value)) return value.value
    // `meta->settings->theme` arrow syntax targets a JSON path inside the column.
    if (value.includes('->')) return this.wrapJsonSelector(value)
    return this.wrapIdentifier(value)
  }

  wrapTable(table: string): string {
    return this.wrapIdentifier(table)
  }

  wrapIdentifier(identifier: string): string {
    if (identifier.includes(' as ')) {
      const [column, alias] = identifier.split(' as ')
      return `${this.wrapIdentifier(column!.trim())} as ${this.wrapSegment(alias!.trim())}`
    }
    return identifier
      .split('.')
      .map((segment) => this.wrapSegment(segment))
      .join('.')
  }

  protected wrapSegment(segment: string): string {
    if (segment === '*') return '*'
    return `"${segment.replaceAll('"', '""')}"`
  }

  /** The `excluded.<column>` reference used in an upsert's conflict-update assignments. */
  protected wrapExcluded(column: string): string {
    return `excluded.${this.wrapIdentifier(column)}`
  }

  /**
   * Wrap a `column->path` JSON selector — `json_extract("col", '$.path')` on SQLite. MySQL adds
   * `json_unquote`; Postgres uses native `->`/`->>` operators.
   */
  protected wrapJsonSelector(column: string): string {
    const { field, path } = this.parseJsonPath(column)
    return `json_extract(${this.wrapIdentifier(field)}, '${path ?? '$'}')`
  }

  /** Split a `column->a->b` selector into the column and a `$.a.b` JSONPath. */
  protected parseJsonPath(column: string): JsonPath {
    const [field = '', ...segments] = column.split('->')
    if (segments.length === 0) return { field: field.trim(), path: null }
    const path = `$.${segments.map((s) => s.trim().replaceAll("'", "''")).join('.')}`
    return { field: field.trim(), path }
  }

  protected columnize(columns: Column[]): string {
    return columns.map((c) => this.wrap(c)).join(', ')
  }

  protected integer(value: number): string {
    if (!Number.isInteger(value)) {
      throw new TypeError(`Expected an integer for limit/offset, received ${value}.`)
    }
    return String(value)
  }
}

/**
 * `MySqlGrammar` — the MySQL/MariaDB-flavoured query grammar (the
 * `Illuminate\Database\Query\Grammars\MySqlGrammar` equivalent). It differs from the SQLite base in
 * only a few places: identifiers are wrapped in backticks, compound (union) operands may be
 * parenthesised directly, and an upsert compiles to `ON DUPLICATE KEY UPDATE col = VALUES(col)`
 * rather than SQLite's `ON CONFLICT ... DO UPDATE`. Bindings still use `?` placeholders, which
 * `mysql2` accepts, so nothing else changes.
 */
export class MySqlGrammar extends Grammar {
  /** Wrap an identifier segment in backticks, escaping any embedded backtick. */
  protected override wrapSegment(segment: string): string {
    if (segment === '*') return '*'
    return `\`${segment.replaceAll('`', '``')}\``
  }

  /** MySQL has no `default values`; an all-defaults row is `() values ()`. */
  protected override compileEmptyInsert(table: string): string {
    return `insert into ${this.wrapTable(table)} () values ()`
  }

  /** MySQL allows a parenthesised compound operand directly (no `from (...)` subquery wrapper). */
  protected override wrapUnion(sql: string): string {
    return `(${sql})`
  }

  /**
   * Compile an upsert as `insert ... on duplicate key update col = values(col)` — the MySQL
   * `compileUpsert` form. `uniqueBy` is unused (MySQL keys off any unique/primary index); `update`
   * defaults to every inserted column not named in `uniqueBy`.
   */
  override compileUpsert(
    table: string,
    rows: Row[],
    uniqueBy: readonly string[],
    update?: readonly string[],
  ): CompiledQuery {
    const insert = this.compileInsert(table, rows)
    const columns = Object.keys(rows[0] ?? {})
    const updateColumns = update ?? columns.filter((column) => !uniqueBy.includes(column))
    const assignments = updateColumns
      .map((column) => `${this.wrapIdentifier(column)} = values(${this.wrapIdentifier(column)})`)
      .join(', ')
    return {
      sql: `${insert.sql} on duplicate key update ${assignments}`,
      bindings: insert.bindings,
    }
  }

  /** MySQL skips conflicting rows with `insert ignore into …`. */
  override compileInsertOrIgnore(table: string, rows: Row[]): CompiledQuery {
    const insert = this.compileInsert(table, rows)
    return {
      sql: insert.sql.replace(/^insert into/, 'insert ignore into'),
      bindings: insert.bindings,
    }
  }

  /** MySQL extracts date parts natively: `date(col)`, `day(col)`, `month(col)`, … */
  protected override compileDateBasedWhere(
    where: Extract<WhereClause, { type: 'date' }>,
    bindings: Binding[],
  ): string {
    bindings.push(where.value)
    return `${where.part}(${this.wrap(where.column)}) ${where.operator} ?`
  }

  /** MySQL's `like` is case-insensitive by collation; `like binary` forces case sensitivity. */
  protected override compileWhereLike(
    where: Extract<WhereClause, { type: 'like' }>,
    bindings: Binding[],
  ): string {
    bindings.push(where.value)
    const operator = where.caseSensitive ? 'like binary' : 'like'
    return `${this.wrap(where.column)} ${where.not ? `not ${operator}` : operator} ?`
  }

  /** MySQL: `json_contains(col, ?, '$.path')` with the value JSON-encoded into the binding. */
  protected override compileJsonContains(
    where: Extract<WhereClause, { type: 'jsonContains' }>,
    bindings: Binding[],
  ): string {
    const { field, path } = this.parseJsonPath(where.column)
    bindings.push(JSON.stringify(where.value))
    const target = path
      ? `${this.wrapIdentifier(field)}, ?, '${path}'`
      : `${this.wrapIdentifier(field)}, ?`
    return `${where.not ? 'not ' : ''}json_contains(${target})`
  }

  /** MySQL: `json_length(col[, '$.path']) <op> ?`. */
  protected override compileJsonLength(
    where: Extract<WhereClause, { type: 'jsonLength' }>,
    bindings: Binding[],
  ): string {
    const { field, path } = this.parseJsonPath(where.column)
    const source = path ? `${this.wrapIdentifier(field)}, '${path}'` : this.wrapIdentifier(field)
    bindings.push(where.value)
    return `json_length(${source}) ${where.operator} ?`
  }

  /** MySQL unquotes extracted JSON values so string comparisons work without quotes. */
  protected override wrapJsonSelector(column: string): string {
    const { field, path } = this.parseJsonPath(column)
    return `json_unquote(json_extract(${this.wrapIdentifier(field)}, '${path ?? '$'}'))`
  }
}

/**
 * `PostgresGrammar` — the PostgreSQL-flavoured query grammar (the
 * `Illuminate\Database\Query\Grammars\PostgresGrammar` equivalent). Identifiers are double-quoted
 * (inherited from the base), compound operands may be parenthesised directly, an upsert compiles
 * to the same `on conflict … do update set … excluded.…` the SQLite base emits, `insertGetId`
 * appends `returning <sequence>` so a Postgres driver can surface the new id, and `whereLike`'s
 * case-insensitive form uses native `ilike`. No driver ships in this package — drivers are
 * app-side seams (e.g. a `pg` wrapper) exactly like MySQL's.
 */
export class PostgresGrammar extends Grammar {
  /** Postgres allows a parenthesised compound operand directly. */
  protected override wrapUnion(sql: string): string {
    return `(${sql})`
  }

  /** Postgres skips conflicting rows with `… on conflict do nothing`. */
  override compileInsertOrIgnore(table: string, rows: Row[]): CompiledQuery {
    const insert = this.compileInsert(table, rows)
    return { sql: `${insert.sql} on conflict do nothing`, bindings: insert.bindings }
  }

  /**
   * Append `returning <sequence>` so the driver can populate `lastInsertId` from the returned
   * row — the `PostgresGrammar::compileInsertGetId` equivalent.
   */
  override compileInsertGetId(table: string, row: Row, sequence = 'id'): CompiledQuery {
    const insert = this.compileInsert(table, [row])
    return {
      sql: `${insert.sql} returning ${this.wrapIdentifier(sequence)}`,
      bindings: insert.bindings,
    }
  }

  /** Postgres casts for date/time and `extract(part from col)` for day/month/year. */
  protected override compileDateBasedWhere(
    where: Extract<WhereClause, { type: 'date' }>,
    bindings: Binding[],
  ): string {
    if (where.part === 'date' || where.part === 'time') {
      bindings.push(where.value)
      return `${this.wrap(where.column)}::${where.part} ${where.operator} ?`
    }
    // `extract` yields a numeric, so the padded text value is bound back as a number.
    bindings.push(Number(where.value))
    return `extract(${where.part} from ${this.wrap(where.column)}) ${where.operator} ?`
  }

  /** Postgres' `like` is case-sensitive already; the insensitive form is native `ilike`. */
  protected override compileWhereLike(
    where: Extract<WhereClause, { type: 'like' }>,
    bindings: Binding[],
  ): string {
    bindings.push(where.value)
    const operator = where.caseSensitive ? 'like' : 'ilike'
    return `${this.wrap(where.column)} ${where.not ? `not ${operator}` : operator} ?`
  }

  /** Postgres: jsonb containment — `(col)::jsonb @> ?` with the value JSON-encoded. */
  protected override compileJsonContains(
    where: Extract<WhereClause, { type: 'jsonContains' }>,
    bindings: Binding[],
  ): string {
    bindings.push(JSON.stringify(where.value))
    return `${where.not ? 'not ' : ''}(${this.wrapJsonExtraction(where.column)})::jsonb @> ?`
  }

  /** Postgres: `jsonb_array_length((col)::jsonb) <op> ?`. */
  protected override compileJsonLength(
    where: Extract<WhereClause, { type: 'jsonLength' }>,
    bindings: Binding[],
  ): string {
    bindings.push(where.value)
    return `jsonb_array_length((${this.wrapJsonExtraction(where.column)})::jsonb) ${where.operator} ?`
  }

  /** Postgres extracts JSON with native operators; the final hop uses `->>` to yield text. */
  protected override wrapJsonSelector(column: string): string {
    const [field = '', ...segments] = column.split('->')
    const wrapped = this.wrapIdentifier(field.trim())
    if (segments.length === 0) return wrapped
    const parts = segments.map((s) => `'${s.trim().replaceAll("'", "''")}'`)
    const last = parts.pop()!
    return `${wrapped}${parts.map((p) => `->${p}`).join('')}->>${last}`
  }

  /** Extract a JSON value (not text) along a `col->a->b` path — every hop uses `->`. */
  protected wrapJsonExtraction(column: string): string {
    const [field = '', ...segments] = column.split('->')
    const wrapped = this.wrapIdentifier(field.trim())
    const parts = segments.map((s) => `->'${s.trim().replaceAll("'", "''")}'`)
    return `${wrapped}${parts.join('')}`
  }

  /** Postgres renders booleans as `true`/`false` literals in raw SQL. */
  protected override escapeBinding(value: Binding): string {
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    return super.escapeBinding(value)
  }
}
