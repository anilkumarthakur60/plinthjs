/**
 * `Grammar` — compiles a {@link QuerySpec} into SQL + ordered bindings. A pure function of the
 * spec; it holds no state. This is the SQLite-flavoured grammar (double-quoted identifiers,
 * `?` placeholders); other dialects subclass and override the small differences.
 */
import { isExpression } from './expression'

import type { Binding, Row } from './driver'
import type { Aggregate, Column, JoinClause, OrderClause, QuerySpec, WhereClause } from './types'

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
    if (spec.orders.length > 0) {
      parts.push(`order by ${spec.orders.map((o) => this.compileOrder(o)).join(', ')}`)
    }
    if (spec.limit !== null) parts.push(`limit ${this.integer(spec.limit)}`)
    if (spec.offset !== null) parts.push(`offset ${this.integer(spec.offset)}`)

    return { sql: parts.join(' '), bindings }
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
