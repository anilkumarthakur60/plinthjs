import { describe, expect, it, vi } from 'vitest'

import { Http, HttpClient } from './client'
import { FakeHttp } from './fake'
import { HttpRequestError } from './response'

/** A no-op sleep so retry delays are instant and deterministic in tests. */
const instantSleep = async (): Promise<void> => {}

describe('HttpClient — GET', () => {
  it('issues a GET and decodes the JSON body', async () => {
    const fake = new FakeHttp().respond({ status: 200, body: { id: 1 } })
    const res = await Http({ fetch: fake.fetch }).get('https://example.com/users/1')
    expect(res.status()).toBe(200)
    expect(res.json()).toEqual({ id: 1 })
    expect(fake.lastRequest()?.method).toBe('GET')
  })

  it('serializes query parameters into the URL', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).get('https://example.com/users', {
      page: 2,
      active: true,
      q: 'ada',
    })
    expect(fake.lastRequest()?.url).toBe('https://example.com/users?page=2&active=true&q=ada')
  })

  it('repeats the key for array query values', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).get('https://example.com/search', { tag: ['a', 'b'] })
    expect(fake.lastRequest()?.url).toBe('https://example.com/search?tag=a&tag=b')
  })

  it('skips null and undefined query values', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).get('https://example.com/q', {
      a: 1,
      b: null,
      c: undefined,
    })
    expect(fake.lastRequest()?.url).toBe('https://example.com/q?a=1')
  })

  it('appends query with & when the url already has a query string', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).get('https://example.com/q?existing=1', { page: 2 })
    expect(fake.lastRequest()?.url).toBe('https://example.com/q?existing=1&page=2')
  })

  it('does not send a body on GET', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).get('https://example.com')
    expect(fake.lastRequest()?.body).toBeUndefined()
  })
})

describe('HttpClient — POST/PUT/PATCH/DELETE bodies', () => {
  it('encodes a JSON body and sets Content-Type by default', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).post('https://example.com/users', { name: 'Ada' })
    const req = fake.lastRequest()
    expect(req?.method).toBe('POST')
    expect(req?.headers['content-type']).toBe('application/json')
    expect(req?.body).toBe('{"name":"Ada"}')
  })

  it('encodes a form body with asForm()', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .asForm()
      .post('https://example.com/login', { email: 'a@b.co', password: 'x' })
    const req = fake.lastRequest()
    expect(req?.headers['content-type']).toBe('application/x-www-form-urlencoded')
    expect(req?.body).toBe('email=a%40b.co&password=x')
  })

  it('sends a raw string body verbatim without forcing a content type', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).post('https://example.com', 'raw-payload')
    const req = fake.lastRequest()
    expect(req?.body).toBe('raw-payload')
    expect(req?.headers['content-type']).toBeUndefined()
  })

  it('respects an explicit Content-Type header over the encoder default', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .withHeaders({ 'Content-Type': 'application/vnd.api+json' })
      .post('https://example.com', { a: 1 })
    expect(fake.lastRequest()?.headers['content-type']).toBe('application/vnd.api+json')
  })

  it('supports PUT, PATCH, and DELETE verbs', async () => {
    const fake = new FakeHttp()
    const client = Http({ fetch: fake.fetch })
    await client.put('https://example.com/1', { a: 1 })
    await client.patch('https://example.com/1', { b: 2 })
    await client.delete('https://example.com/1')
    expect(fake.requests.map((r) => r.method)).toEqual(['PUT', 'PATCH', 'DELETE'])
  })

  it('supports HEAD without a body', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).head('https://example.com')
    const req = fake.lastRequest()
    expect(req?.method).toBe('HEAD')
    expect(req?.body).toBeUndefined()
  })
})

describe('HttpClient — headers and auth', () => {
  it('sends default and per-call merged headers', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch, headers: { 'X-Default': 'd' } })
      .withHeaders({ 'X-Extra': 'e' })
      .send('GET', 'https://example.com', { headers: { 'X-Call': 'c' } })
    const headers = fake.lastRequest()?.headers ?? {}
    expect(headers['x-default']).toBe('d')
    expect(headers['x-extra']).toBe('e')
    expect(headers['x-call']).toBe('c')
  })

  it('sets a Bearer Authorization header with withToken()', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).withToken('secret').get('https://example.com')
    expect(fake.lastRequest()?.headers['authorization']).toBe('Bearer secret')
  })

  it('supports a custom token type', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).withToken('abc', 'Token').get('https://example.com')
    expect(fake.lastRequest()?.headers['authorization']).toBe('Token abc')
  })

  it('sets the Accept header with accept()', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).accept('application/json').get('https://example.com')
    expect(fake.lastRequest()?.headers['accept']).toBe('application/json')
  })
})

describe('HttpClient — baseUrl joining', () => {
  it('joins the base url with a relative path', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch, baseUrl: 'https://api.example.com' }).get('/users')
    expect(fake.lastRequest()?.url).toBe('https://api.example.com/users')
  })

  it('normalises duplicate slashes between base and path', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).baseUrl('https://api.example.com/').get('/users')
    expect(fake.lastRequest()?.url).toBe('https://api.example.com/users')
  })

  it('ignores the base url when the path is already absolute', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch, baseUrl: 'https://api.example.com' }).get(
      'https://other.example.com/x',
    )
    expect(fake.lastRequest()?.url).toBe('https://other.example.com/x')
  })

  it('combines base url join with query serialization', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch, baseUrl: 'https://api.example.com' }).get('/users', {
      page: 1,
    })
    expect(fake.lastRequest()?.url).toBe('https://api.example.com/users?page=1')
  })
})

describe('HttpClient — response helpers via the client', () => {
  it('surfaces a 4xx response that can be thrown', async () => {
    const fake = new FakeHttp().respond({ status: 404, body: 'missing' })
    const res = await Http({ fetch: fake.fetch }).get('https://example.com')
    expect(res.failed()).toBe(true)
    expect(() => res.throw()).toThrow(HttpRequestError)
  })

  it('surfaces a 5xx response (no retries configured)', async () => {
    const fake = new FakeHttp().respond({ status: 500, body: 'boom' })
    const res = await Http({ fetch: fake.fetch }).get('https://example.com')
    expect(res.serverError()).toBe(true)
    expect(fake.count()).toBe(1)
  })
})

describe('HttpClient — retries', () => {
  it('retries on 5xx then succeeds, counting attempts, instantly via injected sleep', async () => {
    const fake = new FakeHttp().sequence([
      { status: 503 },
      { status: 503 },
      { status: 200, body: 'ok' },
    ])
    const res = await Http({ fetch: fake.fetch, sleep: instantSleep })
      .retry(3, 100)
      .get('https://example.com/flaky')
    expect(res.status()).toBe(200)
    expect(res.text()).toBe('ok')
    expect(fake.count()).toBe(3)
  })

  it('returns the last 5xx when retries are exhausted', async () => {
    const fake = new FakeHttp().respond({ status: 503 })
    const res = await Http({ fetch: fake.fetch, sleep: instantSleep })
      .retry(2)
      .get('https://example.com/flaky')
    expect(res.status()).toBe(503)
    expect(fake.count()).toBe(3)
  })

  it('does not retry on a 4xx response', async () => {
    const fake = new FakeHttp().respond({ status: 400 })
    const res = await Http({ fetch: fake.fetch, sleep: instantSleep })
      .retry(3)
      .get('https://example.com')
    expect(res.status()).toBe(400)
    expect(fake.count()).toBe(1)
  })

  it('retries on a network error then succeeds', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      if (calls === 1) {
        throw new Error('network down')
      }
      return new Response('ok', { status: 200 })
    }) as unknown as typeof fetch
    const res = await Http({ fetch: fetchImpl, sleep: instantSleep })
      .retry(2)
      .get('https://example.com')
    expect(res.status()).toBe(200)
    expect(calls).toBe(2)
  })

  it('rethrows a persistent network error after exhausting retries', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      throw new Error('network down')
    }) as unknown as typeof fetch
    await expect(
      Http({ fetch: fetchImpl, sleep: instantSleep }).retry(2).get('https://example.com'),
    ).rejects.toThrow('network down')
    expect(calls).toBe(3)
  })

  it('waits the configured delay between retries via the injected sleep', async () => {
    const sleep = vi.fn(async () => {})
    const fake = new FakeHttp().sequence([{ status: 500 }, { status: 200 }])
    await Http({ fetch: fake.fetch, sleep }).retry(1, 250).get('https://example.com')
    expect(sleep).toHaveBeenCalledTimes(1)
    expect(sleep).toHaveBeenCalledWith(250)
  })
})

describe('HttpClient — timeout', () => {
  it('aborts the request when it exceeds the timeout', async () => {
    // A fetch that never resolves until aborted via the signal.
    const fetchImpl = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal
        if (signal) {
          signal.addEventListener('abort', () => {
            reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
          })
        }
      })) as unknown as typeof fetch

    await expect(
      Http({ fetch: fetchImpl, timeout: 10 }).get('https://example.com/slow'),
    ).rejects.toThrow(/timed out/)
  })

  it('passes an abort signal through to fetch when a timeout is set', async () => {
    let sawSignal = false
    const fetchImpl = ((_url: string, init?: RequestInit) => {
      sawSignal = init?.signal instanceof AbortSignal
      return Promise.resolve(new Response('ok', { status: 200 }))
    }) as unknown as typeof fetch
    await Http({ fetch: fetchImpl, timeout: 1000 }).get('https://example.com')
    expect(sawSignal).toBe(true)
  })

  it('does not attach a signal when no timeout is configured', async () => {
    let sawSignal = true
    const fetchImpl = ((_url: string, init?: RequestInit) => {
      sawSignal = init?.signal instanceof AbortSignal
      return Promise.resolve(new Response('ok', { status: 200 }))
    }) as unknown as typeof fetch
    await Http({ fetch: fetchImpl }).get('https://example.com')
    expect(sawSignal).toBe(false)
  })
})

describe('Http factory', () => {
  it('returns a fresh HttpClient instance', () => {
    expect(Http()).toBeInstanceOf(HttpClient)
    expect(Http()).not.toBe(Http())
  })
})
