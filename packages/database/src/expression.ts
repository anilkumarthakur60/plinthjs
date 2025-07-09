/**
 * A raw SQL fragment that the grammar emits verbatim (never quoted). The escape hatch the ORM
 * bet (ADR-0002) requires — `raw('count(*) as aggregate')`, `where(raw('lower(email)'), '=', x)`.
 */
export class Expression {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value
  }
}

export function raw(sql: string): Expression {
  return new Expression(sql)
}

export function isExpression(value: unknown): value is Expression {
  return value instanceof Expression
}
