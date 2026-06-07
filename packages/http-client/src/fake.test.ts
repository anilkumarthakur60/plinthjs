import { describe, expect, it } from 'vitest'

import { FakeHttp, fakeFetch } from './fake'

describe('FakeHttp — recording', () => {
  it('records method, url, headers, and body of each request', async () => {
    const fake = new FakeHttp()
    await fake.fetch('https://example.com/a', {
      method: 'POST',
      headers: { 'X-Test': 'yes' },
      body: 'payload',
    })

    expect(fake.count()).toBe(1)
    const req = fake.lastRequest()
    expect(req?.method).toBe('POST')
    expect(req?.url).toBe('https://example.com/a')
    expect(req?.headers['x-test']).toBe('yes')
    expect(req?.body).toBe('payload')
  })

  it('defaults to GET and an empty 200 when no handler matches', async () => {
    const fake = new FakeHttp()
    const res = await fake.fetch('https://example.com/x')
    expect(res.status).toBe(200)
    expect(fake.lastRequest()?.method).toBe('GET')
  })

  it('accepts a URL object as input', async () => {
    const fake = new FakeHttp()
    await fake.fetch(new URL('https://example.com/from-url'))
    expect(fake.lastRequest()?.url).toBe('https://example.com/from-url')
  })
})

describe('FakeHttp — handlers', () => {
  it('responds via a custom handler returning a JSON spec', async () => {
    const fake = new FakeHttp().handle((req) =>
      req.url.includes('/json') ? { status: 200, body: { ok: true } } : undefined,
    )
    const res = await fake.fetch('https://example.com/json')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(await res.json()).toEqual({ ok: true })
  })

  it('uses the first matching handler in registration order', async () => {
    const fake = new FakeHttp()
      .handle(() => ({ status: 201, body: 'first' }))
      .handle(() => ({ status: 202, body: 'second' }))
    const res = await fake.fetch('https://example.com')
    expect(res.status).toBe(201)
    expect(await res.text()).toBe('first')
  })

  it('respond() filters by method and url substring', async () => {
    const fake = new FakeHttp().respond(
      { status: 204 },
      { method: 'DELETE', urlContains: '/users/1' },
    )
    const matched = await fake.fetch('https://example.com/users/1', { method: 'DELETE' })
    expect(matched.status).toBe(204)
    const unmatched = await fake.fetch('https://example.com/users/2', { method: 'GET' })
    expect(unmatched.status).toBe(200)
  })

  it('sequence() returns specs one per call, then repeats the last', async () => {
    const fake = new FakeHttp().sequence([{ status: 503 }, { status: 200, body: 'ok' }])
    const res1 = await fake.fetch('https://example.com')
    expect(res1.status).toBe(503)
    const res2 = await fake.fetch('https://example.com')
    expect(res2.status).toBe(200)
    const res3 = await fake.fetch('https://example.com')
    expect(res3.status).toBe(200)
  })
})

describe('fakeFetch helper', () => {
  it('builds a fetch from handlers', async () => {
    const fetchFn = fakeFetch((req) =>
      req.method === 'GET' ? { status: 200, body: 'g' } : undefined,
    )
    const res = await fetchFn('https://example.com', { method: 'GET' })
    expect(await res.text()).toBe('g')
  })
})
