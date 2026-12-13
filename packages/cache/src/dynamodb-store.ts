/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T types the value at the call site, as in the Store contract */
/**
 * `DynamoDbStore` - a cache store on an AWS DynamoDB table, plus {@link DynamoDbHttpClient}, a
 * dependency-free client that signs requests with AWS Signature V4 over `fetch`. The store only
 * needs {@link DynamoDbClientLike}, so the official AWS SDK can be wrapped instead.
 *
 * Table: a string partition key (default attribute `key`) and, if you want DynamoDB to purge
 * expired items, a TTL setting on the `expires_at` attribute (epoch **seconds**). The store also
 * checks the expiry itself on every read, because DynamoDB deletes expired items lazily.
 *
 * `flush` is not supported (DynamoDB cannot clear a table cheaply), matching Laravel's driver.
 */

import { createHash, createHmac } from 'node:crypto'

import type { Clock, Store } from './store'

/** An item attribute value in DynamoDB's JSON wire format. */
export type DynamoAttribute = { S: string } | { N: string } | Record<string, unknown>

/** The one call the store needs: run a DynamoDB API operation and return its decoded JSON reply. */
export interface DynamoDbClientLike {
  send(operation: string, body: Record<string, unknown>): Promise<Record<string, unknown>>
}

/** A DynamoDB error reply: `type` is the short exception name, e.g. `ConditionalCheckFailedException`. */
export class DynamoDbError extends Error {
  constructor(
    readonly type: string,
    message: string,
  ) {
    super(message === '' ? type : message)
    this.name = 'DynamoDbError'
  }
}

/** Options for a {@link DynamoDbHttpClient}. */
export interface DynamoDbHttpClientOptions {
  /** AWS access key id. */
  key: string
  /** AWS secret access key. */
  secret: string
  /** Session token, for temporary credentials. */
  token?: string
  /** AWS region. Defaults to `us-east-1`. */
  region?: string
  /** Override the endpoint (DynamoDB Local, LocalStack). Defaults to the regional AWS endpoint. */
  endpoint?: string
  /** The `fetch` to use. Defaults to the global one. */
  fetch?: typeof fetch
  /** Current time in epoch milliseconds (injected for tests). */
  now?: Clock
}

const hmac = (key: string | Buffer, data: string): Buffer =>
  createHmac('sha256', key).update(data).digest()
const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex')

/** Sends DynamoDB JSON-1.0 requests signed with AWS Signature Version 4. */
export class DynamoDbHttpClient implements DynamoDbClientLike {
  private readonly region: string
  private readonly url: URL
  private readonly fetcher: typeof fetch
  private readonly now: Clock

  constructor(private readonly options: DynamoDbHttpClientOptions) {
    this.region = options.region ?? 'us-east-1'
    this.url = new URL(options.endpoint ?? `https://dynamodb.${this.region}.amazonaws.com/`)
    this.fetcher = options.fetch ?? fetch
    this.now = options.now ?? Date.now
  }

  /** The headers (including `Authorization`) for one request. Exposed for tests. */
  sign(operation: string, payload: string): Record<string, string> {
    const date = new Date(this.now()).toISOString().replaceAll(/[:-]|\.\d{3}/g, '')
    const day = date.slice(0, 8)
    const headers: Record<string, string> = {
      'content-length': String(Buffer.byteLength(payload)),
      'content-type': 'application/x-amz-json-1.0',
      host: this.url.host,
      'x-amz-date': date,
      'x-amz-target': `DynamoDB_20120810.${operation}`,
    }
    if (this.options.token !== undefined) headers['x-amz-security-token'] = this.options.token
    // eslint-disable-next-line unicorn/no-array-sort -- the build target (ES2022) has no `toSorted`; this array is local
    const names = Object.keys(headers).sort()
    const canonical = [
      'POST',
      this.url.pathname === '' ? '/' : this.url.pathname,
      '',
      names.map((name) => `${name}:${headers[name]?.trim() ?? ''}`).join('\n') + '\n',
      names.join(';'),
      sha256(payload),
    ].join('\n')
    const scope = `${day}/${this.region}/dynamodb/aws4_request`
    const toSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonical)].join('\n')
    const signingKey = hmac(
      hmac(hmac(hmac(`AWS4${this.options.secret}`, day), this.region), 'dynamodb'),
      'aws4_request',
    )
    const signature = createHmac('sha256', signingKey).update(toSign).digest('hex')
    headers['authorization'] =
      `AWS4-HMAC-SHA256 Credential=${this.options.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`
    return headers
  }

  async send(operation: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const payload = JSON.stringify(body)
    // `host` and `content-length` are signed but fetch sets them itself (to the same values).
    const { host: _host, 'content-length': _length, ...headers } = this.sign(operation, payload)
    const response = await this.fetcher(this.url, { method: 'POST', headers, body: payload })
    const text = await response.text()
    let parsed: Record<string, unknown> = {}
    try {
      parsed = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>)
    } catch {
      // not JSON: handled below as an error
    }
    if (!response.ok) {
      const reported = parsed['__type']
      const type =
        typeof reported === 'string'
          ? (reported.split('#').pop() ?? reported)
          : `HTTP${String(response.status)}`
      const detail = parsed['message'] ?? parsed['Message']
      throw new DynamoDbError(type, typeof detail === 'string' ? detail : text.slice(0, 200))
    }
    return parsed
  }
}

/** Options for a {@link DynamoDbStore}. */
export interface DynamoDbStoreOptions {
  /** The table. Defaults to `cache`. */
  table?: string
  /** Prepended to every key. Defaults to none. */
  prefix?: string
  /** Name of the partition-key attribute. Defaults to `key`. */
  keyAttribute?: string
  /** Name of the value attribute. Defaults to `value`. */
  valueAttribute?: string
  /** Name of the expiry attribute (epoch seconds, the one DynamoDB's TTL setting points at). Defaults to `expires_at`. */
  expirationAttribute?: string
  /** Current time in epoch milliseconds. */
  now?: Clock
}

export class DynamoDbStore implements Store {
  private readonly table: string
  private readonly prefix: string
  private readonly keyAttribute: string
  private readonly valueAttribute: string
  private readonly expirationAttribute: string
  private readonly now: Clock

  constructor(
    private readonly client: DynamoDbClientLike,
    options: DynamoDbStoreOptions = {},
  ) {
    this.table = options.table ?? 'cache'
    this.prefix = options.prefix ?? ''
    this.keyAttribute = options.keyAttribute ?? 'key'
    this.valueAttribute = options.valueAttribute ?? 'value'
    this.expirationAttribute = options.expirationAttribute ?? 'expires_at'
    this.now = options.now ?? Date.now
  }

  private nowSeconds(): number {
    return Math.floor(this.now() / 1000)
  }

  private key(key: string): Record<string, DynamoAttribute> {
    return { [this.keyAttribute]: { S: `${this.prefix}${key}` } }
  }

  private static encode(value: unknown): DynamoAttribute {
    return typeof value === 'number' && Number.isSafeInteger(value)
      ? { N: String(value) }
      : { S: JSON.stringify(value ?? null) }
  }

  private static decode(attribute: DynamoAttribute | undefined): unknown {
    if (attribute === undefined) return null
    if ('N' in attribute) return Number(attribute.N)
    if ('S' in attribute) {
      try {
        return JSON.parse(String(attribute.S))
      } catch {
        return null
      }
    }
    return null
  }

  private item(key: string, value: unknown, ttlSeconds?: number): Record<string, DynamoAttribute> {
    return {
      ...this.key(key),
      [this.valueAttribute]: DynamoDbStore.encode(value),
      ...(ttlSeconds === undefined
        ? {}
        : { [this.expirationAttribute]: { N: String(this.nowSeconds() + Math.ceil(ttlSeconds)) } }),
    }
  }

  private isExpired(item: Record<string, DynamoAttribute>): boolean {
    const expiry = item[this.expirationAttribute]
    return expiry !== undefined && 'N' in expiry && Number(expiry.N) <= this.nowSeconds()
  }

  private async fetchItem(key: string): Promise<Record<string, DynamoAttribute> | null> {
    const reply = await this.client.send('GetItem', {
      TableName: this.table,
      Key: this.key(key),
      ConsistentRead: true,
    })
    const item = reply['Item'] as Record<string, DynamoAttribute> | undefined
    return item === undefined || this.isExpired(item) ? null : item
  }

  private async conditional(operation: string, body: Record<string, unknown>): Promise<boolean> {
    try {
      await this.client.send(operation, { TableName: this.table, ...body })
      return true
    } catch (error) {
      if (error instanceof DynamoDbError && error.type === 'ConditionalCheckFailedException')
        return false
      throw error
    }
  }

  private names(extra: Record<string, string> = {}): Record<string, string> {
    return {
      '#k': this.keyAttribute,
      '#v': this.valueAttribute,
      '#e': this.expirationAttribute,
      ...extra,
    }
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const item = await this.fetchItem(key)
    return item === null ? null : (DynamoDbStore.decode(item[this.valueAttribute]) as T | null)
  }

  /** {@inheritDoc Store.put} - a zero or negative TTL removes the key. */
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) {
      await this.forget(key)
      return true
    }
    await this.client.send('PutItem', {
      TableName: this.table,
      Item: this.item(key, value, ttlSeconds),
    })
    return true
  }

  /** {@inheritDoc Store.add} - a conditional put: only when there is no item or it has expired. */
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return (await this.fetchItem(key)) === null
    return this.conditional('PutItem', {
      Item: this.item(key, value, ttlSeconds),
      ConditionExpression: 'attribute_not_exists(#k) OR #e <= :now',
      ExpressionAttributeNames: this.names(),
      ExpressionAttributeValues: { ':now': { N: String(this.nowSeconds()) } },
    })
  }

  /** {@inheritDoc Store.forever} */
  async forever<T>(key: string, value: T): Promise<boolean> {
    return this.put(key, value)
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    const reply = await this.client.send('DeleteItem', {
      TableName: this.table,
      Key: this.key(key),
      ReturnValues: 'ALL_OLD',
    })
    const old = reply['Attributes'] as Record<string, DynamoAttribute> | undefined
    return old !== undefined && !this.isExpired(old)
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    return (await this.fetchItem(key)) !== null
  }

  /**
   * {@inheritDoc Store.increment} - one atomic `UpdateItem … ADD`, which keeps the expiry. An expired
   * item is cleared first, and a value that is not a whole number starts again from the step.
   */
  async increment(key: string, by = 1): Promise<number> {
    if (!Number.isSafeInteger(by))
      throw new RangeError('The DynamoDB cache store can only increment by a whole number.')
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const reply = await this.client.send('UpdateItem', {
          TableName: this.table,
          Key: this.key(key),
          UpdateExpression: 'ADD #v :by',
          ConditionExpression: 'attribute_not_exists(#e) OR #e > :now',
          ExpressionAttributeNames: this.names(),
          ExpressionAttributeValues: {
            ':by': { N: String(by) },
            ':now': { N: String(this.nowSeconds()) },
          },
          ReturnValues: 'UPDATED_NEW',
        })
        const updated = (reply['Attributes'] as Record<string, DynamoAttribute> | undefined)?.[
          this.valueAttribute
        ]
        return Number(DynamoDbStore.decode(updated))
      } catch (error) {
        if (!(error instanceof DynamoDbError)) throw error
        if (error.type === 'ConditionalCheckFailedException') {
          // An expired item is in the way: remove it (only if still expired) and go again.
          await this.conditional('DeleteItem', {
            Key: this.key(key),
            ConditionExpression: '#e <= :now',
            ExpressionAttributeNames: this.names(),
            ExpressionAttributeValues: { ':now': { N: String(this.nowSeconds()) } },
          })
        } else if (
          error.type === 'ValidationException' &&
          /type|mismatch|operand/i.test(error.message)
        ) {
          await this.client.send('PutItem', { TableName: this.table, Item: this.item(key, by) })
          return by
        } else throw error
      }
    }
    throw new Error(`Could not increment cache key [${key}].`)
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /** {@inheritDoc Store.touch} */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return this.forget(key)
    return this.conditional('UpdateItem', {
      Key: this.key(key),
      UpdateExpression: ttlSeconds === undefined ? 'REMOVE #e' : 'SET #e = :exp',
      ConditionExpression: 'attribute_exists(#k) AND (attribute_not_exists(#e) OR #e > :now)',
      ExpressionAttributeNames: this.names(),
      ExpressionAttributeValues: {
        ':now': { N: String(this.nowSeconds()) },
        ...(ttlSeconds === undefined
          ? {}
          : { ':exp': { N: String(this.nowSeconds() + Math.ceil(ttlSeconds)) } }),
      },
    })
  }

  /** {@inheritDoc Store.releaseLock} - a conditional delete that only matches this owner's token. */
  async releaseLock(key: string, owner: string): Promise<boolean> {
    return this.conditional('DeleteItem', {
      Key: this.key(key),
      ConditionExpression: '#v = :owner',
      ExpressionAttributeNames: this.names(),
      ExpressionAttributeValues: { ':owner': { S: JSON.stringify(owner) } },
    })
  }

  /** {@inheritDoc Store.flush} - not supported by DynamoDB. */
  async flush(): Promise<boolean> {
    throw new Error('Flushing the cache is not supported by the DynamoDB store.')
  }
}
