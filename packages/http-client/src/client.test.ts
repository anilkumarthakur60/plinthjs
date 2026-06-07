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

describe('HttpClient — withBasicAuth', () => {
  it('sets a base64-encoded Basic Authorization header', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).withBasicAuth('aladdin', 'opensesame').get('https://x.test')
    const expected = `Basic ${Buffer.from('aladdin:opensesame', 'utf8').toString('base64')}`
    expect(fake.lastRequest()?.headers['authorization']).toBe(expected)
    // Sanity-check the well-known RFC 7617 example value.
    expect(fake.lastRequest()?.headers['authorization']).toBe('Basic YWxhZGRpbjpvcGVuc2VzYW1l')
  })

  it('encodes colons in the password correctly', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).withBasicAuth('user', 'p:a:ss').get('https://x.test')
    const decoded = Buffer.from(
      (fake.lastRequest()?.headers['authorization'] ?? '').replace('Basic ', ''),
      'base64',
    ).toString('utf8')
    expect(decoded).toBe('user:p:a:ss')
  })
})

describe('HttpClient — acceptJson', () => {
  it('sets the Accept header to application/json', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).acceptJson().get('https://x.test')
    expect(fake.lastRequest()?.headers['accept']).toBe('application/json')
  })
})

describe('HttpClient — withQuery default parameters', () => {
  it('merges default query parameters into every request', async () => {
    const fake = new FakeHttp()
    const client = Http({ fetch: fake.fetch }).withQuery({ api_key: 'k' })
    await client.get('https://x.test/a')
    await client.get('https://x.test/b')
    expect(fake.requests[0]?.url).toBe('https://x.test/a?api_key=k')
    expect(fake.requests[1]?.url).toBe('https://x.test/b?api_key=k')
  })

  it('accepts default query parameters from constructor options', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch, query: { v: 2 } }).get('https://x.test')
    expect(fake.lastRequest()?.url).toBe('https://x.test?v=2')
  })

  it('lets per-call query values override the defaults', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).withQuery({ page: 1, sort: 'asc' }).get('https://x.test', {
      page: 5,
    })
    expect(fake.lastRequest()?.url).toBe('https://x.test?page=5&sort=asc')
  })

  it('combines default query with the base url and per-call query', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch, baseUrl: 'https://api.test' })
      .withQuery({ token: 't' })
      .get('/users', { page: 2 })
    expect(fake.lastRequest()?.url).toBe('https://api.test/users?token=t&page=2')
  })
})

describe('HttpClient — beforeSending middleware', () => {
  it('runs the hook with the outgoing request before dispatch', async () => {
    const fake = new FakeHttp()
    let seenMethod: string | undefined
    let seenUrl: string | undefined
    await Http({ fetch: fake.fetch })
      .beforeSending((request) => {
        seenMethod = request.method
        seenUrl = request.url
      })
      .get('https://x.test/path')
    expect(seenMethod).toBe('GET')
    expect(seenUrl).toBe('https://x.test/path')
  })

  it('lets a hook add headers for the request', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .beforeSending((request) => {
        request.headers['X-Trace'] = 'abc'
      })
      .get('https://x.test')
    expect(fake.lastRequest()?.headers['x-trace']).toBe('abc')
  })

  it('lets a hook rewrite the url and body', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .beforeSending((request) => {
        request.url = 'https://x.test/rewritten'
        request.body = '{"patched":true}'
      })
      .post('https://x.test/original', { patched: false })
    const req = fake.lastRequest()
    expect(req?.url).toBe('https://x.test/rewritten')
    expect(req?.body).toBe('{"patched":true}')
  })

  it('runs hooks in registration order', async () => {
    const fake = new FakeHttp()
    const order: number[] = []
    await Http({ fetch: fake.fetch })
      .beforeSending(() => order.push(1))
      .beforeSending(() => order.push(2))
      .get('https://x.test')
    expect(order).toEqual([1, 2])
  })

  it('runs the hook again on each retry attempt without leaking mutations', async () => {
    const fake = new FakeHttp().sequence([{ status: 503 }, { status: 200 }])
    let calls = 0
    await Http({ fetch: fake.fetch, sleep: instantSleep })
      .retry(1)
      .beforeSending((request) => {
        calls += 1
        request.headers['X-Attempt'] = String(calls)
      })
      .get('https://x.test')
    expect(calls).toBe(2)
    // Each attempt built from a fresh copy, so the second request reflects the second hook run.
    expect(fake.requests[0]?.headers['x-attempt']).toBe('1')
    expect(fake.requests[1]?.headers['x-attempt']).toBe('2')
  })

  it('accepts hooks from constructor options', async () => {
    const fake = new FakeHttp()
    await Http({
      fetch: fake.fetch,
      beforeSending: [
        (request) => {
          request.headers['X-Opt'] = 'y'
        },
      ],
    }).get('https://x.test')
    expect(fake.lastRequest()?.headers['x-opt']).toBe('y')
  })
})

describe('HttpClient — retry backoff', () => {
  it('computes the delay from a backoff function of the attempt number', async () => {
    const sleep = vi.fn(async () => {})
    const fake = new FakeHttp().sequence([{ status: 500 }, { status: 500 }, { status: 200 }])
    await Http({ fetch: fake.fetch, sleep })
      .retry(3, (attempt) => attempt * 100)
      .get('https://x.test')
    expect(sleep).toHaveBeenCalledTimes(2)
    // Attempt 1 (the first retry) → 100ms, attempt 2 → 200ms (1-based attempt number).
    expect(sleep).toHaveBeenNthCalledWith(1, 100)
    expect(sleep).toHaveBeenNthCalledWith(2, 200)
  })

  it('supports exponential backoff via a function', async () => {
    const sleep = vi.fn(async () => {})
    const fake = new FakeHttp().sequence([{ status: 503 }, { status: 503 }, { status: 200 }])
    await Http({ fetch: fake.fetch, sleep })
      .retry(3, (attempt) => 2 ** (attempt - 1) * 50)
      .get('https://x.test')
    expect(sleep).toHaveBeenNthCalledWith(1, 50)
    expect(sleep).toHaveBeenNthCalledWith(2, 100)
  })

  it('does not sleep when the backoff resolves to zero', async () => {
    const sleep = vi.fn(async () => {})
    const fake = new FakeHttp().sequence([{ status: 500 }, { status: 200 }])
    await Http({ fetch: fake.fetch, sleep })
      .retry(1, () => 0)
      .get('https://x.test')
    expect(sleep).not.toHaveBeenCalled()
  })
})

describe('Http factory', () => {
  it('returns a fresh HttpClient instance', () => {
    expect(Http()).toBeInstanceOf(HttpClient)
    expect(Http()).not.toBe(Http())
  })
})
