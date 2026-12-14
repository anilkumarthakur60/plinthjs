/**
 * A minimal in-memory DynamoDB for tests. It understands exactly the operations and expression
 * strings `DynamoDbStore` sends (it is a model of DynamoDB semantics, not DynamoDB itself).
 */

import { DynamoDbError } from './dynamodb-store'

import type { DynamoAttribute, DynamoDbClientLike } from './dynamodb-store'

type Item = Record<string, DynamoAttribute>
const text = (attribute: DynamoAttribute | undefined): string | undefined =>
  attribute !== undefined && 'S' in attribute
    ? String(attribute.S)
    : attribute !== undefined && 'N' in attribute
      ? String(attribute.N)
      : undefined

const keyOf = (record: Item): string => text(record['key']) ?? ''
const fail = (type: string): never => {
  throw new DynamoDbError(type, type)
}

export function fakeDynamoDb(
  now: () => number = Date.now,
): DynamoDbClientLike & { items: Map<string, Item>; calls: string[] } {
  const items = new Map<string, Item>()
  const calls: string[] = []
  const nowSeconds = (): number => Math.floor(now() / 1000)
  const expired = (item: Item): boolean =>
    item['expires_at'] !== undefined && Number(text(item['expires_at'])) <= nowSeconds()
  return {
    items,
    calls,
    async send(operation, body) {
      calls.push(operation)
      const values = (body['ExpressionAttributeValues'] ?? {}) as Record<string, DynamoAttribute>
      const condition = body['ConditionExpression'] as string | undefined
      if (operation === 'GetItem') {
        const item = items.get(keyOf(body['Key'] as Item))
        return item === undefined ? {} : { Item: item }
      }
      if (operation === 'PutItem') {
        const item = body['Item'] as Item
        const old = items.get(keyOf(item))
        if (
          condition === 'attribute_not_exists(#k) OR #e <= :now' &&
          old !== undefined &&
          !expired(old)
        )
          fail('ConditionalCheckFailedException')
        items.set(keyOf(item), item)
        return {}
      }
      if (operation === 'DeleteItem') {
        const key = keyOf(body['Key'] as Item)
        const old = items.get(key)
        if (condition === '#e <= :now' && (old === undefined || !expired(old)))
          fail('ConditionalCheckFailedException')
        if (
          condition === '#v = :owner' &&
          (old === undefined || text(old['value']) !== text(values[':owner']))
        )
          fail('ConditionalCheckFailedException')
        items.delete(key)
        return old === undefined ? {} : { Attributes: old }
      }
      if (operation === 'UpdateItem') {
        const key = keyOf(body['Key'] as Item)
        const old = items.get(key)
        const expression = body['UpdateExpression'] as string
        if (expression === 'ADD #v :by') {
          if (old !== undefined && expired(old)) fail('ConditionalCheckFailedException')
          if (old?.['value'] !== undefined && !('N' in old['value'])) fail('ValidationException')
          const next = Number(text(old?.['value']) ?? 0) + Number(text(values[':by']))
          items.set(key, { ...(old ?? { key: { S: key } }), value: { N: String(next) } })
          return { Attributes: { value: { N: String(next) } } }
        }
        if (old === undefined || expired(old)) fail('ConditionalCheckFailedException')
        const next = { ...old! }
        if (expression === 'REMOVE #e') delete next['expires_at']
        else next['expires_at'] = values[':exp']!
        items.set(key, next)
        return {}
      }
      throw new Error(`fake DynamoDB: unsupported ${operation}`)
    },
  }
}
