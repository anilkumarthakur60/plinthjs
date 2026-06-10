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
  UnionClause,
  WhereClause,
} from './types'

export interface CompiledQuery {
  sql: string
  bindings: Binding[]
}

export class Grammar {
  // --- SELECT --------------------------------------------------------------

  compileSelect(spec: QuerySpec): CompiledQuery {
    const bindings: Binding[] = []
    const parts: string[] = []

    if (spec.aggregate) {
      parts.push(`select ${this.compileAggregate(spec.aggregate)}`)
    } else {
      const cols = spec.columns.length > 0 ? this.columnize(spec.columns) : '*'
      parts.push(`select ${spec.distinct ? 'distinct ' : ''}${cols}`)
    }

    parts.push(`from ${this.wrapTable(spec.table)}`)

    for (const join of spec.joins) parts.push(this.compileJoin(join))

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

  // --- Clause compilers ----------------------------------------------------

  protected compileAggregate(aggregate: Aggregate): string {
    return `${aggregate.fn}(${this.wrap(aggregate.column)}) as "aggregate"`
  }

  protected compileJoin(join: JoinClause): string {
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
        return `(${this.compileWheres(where.wheres, bindings)})`
      }
      case 'raw': {
        for (const v of where.bindings) bindings.push(v)
        return where.sql
      }
    }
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
}
