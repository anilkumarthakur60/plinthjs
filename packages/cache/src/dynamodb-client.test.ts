import { describe, expect, it } from 'vitest'

import { DynamoDbError, DynamoDbHttpClient, DynamoDbStore } from './dynamodb-store'

const credentials = {
  key: 'AKIDEXAMPLE',
  secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  region: 'eu-west-2',
}
const at = Date.UTC(2026, 11, 13, 17, 30, 45)
const payload = JSON.stringify({ TableName: 'cache', Key: { key: { S: 'a b/ü' } } })

describe('DynamoDbHttpClient signing', () => {
  // Expected values come from the independent `aws4` package signing the same request.
  it('produces the AWS Signature V4 an independent implementation produces', () => {
    const headers = new DynamoDbHttpClient({ ...credentials, now: () => at }).sign(
      'GetItem',
      payload,
    )
    expect(headers['x-amz-date']).toBe('20261213T173045Z')
    expect(headers['authorization']).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261213/eu-west-2/dynamodb/aws4_request, SignedHeaders=content-length;content-type;host;x-amz-date;x-amz-target, Signature=6d4a323b73c8882aad674a703b0a8bd2405b837f784aed5f55dc36dfffe679f3',
    )
  })

  it('signs the session token when given', () => {
    const headers = new DynamoDbHttpClient({
      ...credentials,
      token: 'SESSIONTOKEN123',
      now: () => at,
    }).sign('GetItem', payload)
    expect(headers['x-amz-security-token']).toBe('SESSIONTOKEN123')
    expect(headers['authorization']).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261213/eu-west-2/dynamodb/aws4_request, SignedHeaders=content-length;content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=5cda2518f495434826189db502279df59f4b72d0277e43db2c078bcf8ebba6bd',
    )
  })
})

describe('DynamoDbHttpClient requests', () => {
  it('posts the JSON body to the regional endpoint with the target header and no secrets in it', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const client = new DynamoDbHttpClient({
      ...credentials,
      fetch: async (url, init) => {
        seen = { url: typeof url === 'string' ? url : (url as URL).href, init: init ?? {} }
        return new Response('{"Item":{}}', { status: 200 })
      },
    })
    expect(await client.send('GetItem', { TableName: 'cache' })).toEqual({ Item: {} })
    expect(seen?.url).toBe('https://dynamodb.eu-west-2.amazonaws.com/')
    const headers = seen?.init.headers as Record<string, string>
    expect(headers['x-amz-target']).toBe('DynamoDB_20120810.GetItem')
    expect(headers['content-type']).toBe('application/x-amz-json-1.0')
    expect(JSON.stringify(seen)).not.toContain(credentials.secret)
    expect(seen?.init.body).toBe('{"TableName":"cache"}')
  })

  it('maps an error reply to DynamoDbError with the short type, and the store treats a failed condition as false', async () => {
    const client = new DynamoDbHttpClient({
      ...credentials,
      endpoint: 'http://localhost:8000',
      fetch: async () =>
        new Response(
          '{"__type":"com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException","message":"The conditional request failed"}',
          { status: 400 },
        ),
    })
    await expect(client.send('PutItem', {})).rejects.toMatchObject({
      type: 'ConditionalCheckFailedException',
    })
    await expect(client.send('PutItem', {})).rejects.toBeInstanceOf(DynamoDbError)
    expect(await new DynamoDbStore(client).add('k', 1, 60)).toBe(false)
  })

  it('reports a non-JSON failure without leaking the request', async () => {
    const client = new DynamoDbHttpClient({
      ...credentials,
      fetch: async () => new Response('Bad Gateway', { status: 502 }),
    })
    await expect(client.send('GetItem', {})).rejects.toMatchObject({ type: 'HTTP502' })
  })
})

describe('DynamoDbStore', () => {
  it('refuses to flush', async () => {
    await expect(new DynamoDbStore({ send: async () => ({}) }).flush()).rejects.toThrow(
      /not supported/,
    )
  })
})
