import { describe, expect, it, vi } from 'vitest'

import { Http, TooManyRedirects } from './client'
import { FakeHttp } from './fake'
import { HttpRequestError, HttpResponse } from './response'

/** Split a recorded multipart body into its parts using the boundary from the Content-Type. */
function parseMultipart(contentType: string, body: string): string[] {
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1]
  expect(boundary).toBeDefined()
  const parts = body.split(`--${boundary!}`)
  // First element is empty, last is the trailing `--\r\n` terminator.
  expect(parts.at(-1)).toBe('--\r\n')
  return parts.slice(1, -1).map((part) => part.replace(/^\r\n/, '').replace(/\r\n$/, ''))
}

describe('HttpClient.attach - multipart bodies', () => {
  it('builds a multipart body with a generated boundary and the attached file', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .attach('avatar', 'image-bytes', 'avatar.png')
      .post('https://api.test/upload')

    const request = fake.lastRequest()!
    const contentType = request.headers['content-type']!
    expect(contentType).toMatch(/^multipart\/form-data; boundary=----PlinthFormBoundary/)
    const parts = parseMultipart(contentType, request.body!)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toContain(
      'Content-Disposition: form-data; name="avatar"; filename="avatar.png"',
    )
    expect(parts[0]).toContain('Content-Type: application/octet-stream')
    expect(parts[0]).toContain('image-bytes')
  })

  it('encodes object body entries as text fields alongside attachments', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .attach('doc', 'file-contents', 'doc.txt')
      .post('https://api.test/upload', { title: 'Report', pages: 3 })

    const request = fake.lastRequest()!
    const parts = parseMultipart(request.headers['content-type']!, request.body!)
    expect(parts).toHaveLength(3)
    expect(parts[0]).toBe('Content-Disposition: form-data; name="title"\r\n\r\nReport')
    expect(parts[1]).toBe('Content-Disposition: form-data; name="pages"\r\n\r\n3')
    expect(parts[2]).toContain('name="doc"; filename="doc.txt"')
  })

  it('supports Buffer contents byte-for-byte and custom part headers', async () => {
    const fake = new FakeHttp()
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    await Http({ fetch: fake.fetch })
      .attach('img', bytes, 'img.png', { 'Content-Type': 'image/png' })
      .post('https://api.test/upload')

    const request = fake.lastRequest()!
    const parts = parseMultipart(request.headers['content-type']!, request.body!)
    expect(parts[0]).toContain('Content-Type: image/png')
    // The latin1-decoded recording preserves every byte of the payload.
    const payload = parts[0]!.split('\r\n\r\n')[1]!
    expect(Array.from(payload, (char) => char.codePointAt(0))).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it('omits the filename clause and default content type for a bare part', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).attach('note', 'hello').post('https://api.test/upload')
    const parts = parseMultipart(
      fake.lastRequest()!.headers['content-type']!,
      fake.lastRequest()!.body!,
    )
    expect(parts[0]).toBe('Content-Disposition: form-data; name="note"\r\n\r\nhello')
  })

  it('generates a distinct boundary per request', async () => {
    const fake = new FakeHttp()
    const client = Http({ fetch: fake.fetch }).attach('f', 'x')
    await client.post('https://api.test/a')
    await client.post('https://api.test/b')
    const [first, second] = fake.requests
    expect(first!.headers['content-type']).not.toBe(second!.headers['content-type'])
  })
})

describe('HttpClient.withBody', () => {
  it('sends the raw body and content type when no per-call body is given', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .withBody('<xml>1</xml>', 'application/xml')
      .post('https://api.test/xml')
    const request = fake.lastRequest()!
    expect(request.body).toBe('<xml>1</xml>')
    expect(request.headers['content-type']).toBe('application/xml')
  })

  it('a per-call body takes precedence over withBody', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .withBody('raw', 'text/plain')
      .post('https://api.test/x', { a: 1 })
    expect(fake.lastRequest()!.body).toBe('{"a":1}')
  })
})

const never: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(init.signal!.reason as Error)
    })
  })

describe('HttpClient.connectTimeout', () => {
  it('aborts when no response arrives within the connect window', async () => {
    const client = Http({ fetch: never }).connectTimeout(20)
    await expect(client.get('https://api.test/slow')).rejects.toThrow(/connect timeout/)
  })

  it('does not interfere with a fast response', async () => {
    const fake = new FakeHttp().respond({ status: 200, body: 'ok' })
    const res = await Http({ fetch: fake.fetch }).connectTimeout(5000).get('https://api.test/fast')
    expect(res.text()).toBe('ok')
  })
})

describe('HttpClient header/cookie/redirect options', () => {
  it('withUserAgent sets the User-Agent header', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).withUserAgent('Plinth/1.0').get('https://api.test/ua')
    expect(fake.lastRequest()!.headers['user-agent']).toBe('Plinth/1.0')
  })

  it('withCookies serializes a Cookie header (values URI-encoded)', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .withCookies({ session: 'abc123', theme: 'dark mode' })
      .get('https://api.test/c')
    expect(fake.lastRequest()!.headers['cookie']).toBe('session=abc123; theme=dark%20mode')
  })

  it('an explicit Cookie header wins over withCookies', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch })
      .withCookies({ session: 'abc' })
      .withHeaders({ Cookie: 'manual=1' })
      .get('https://api.test/c')
    expect(fake.lastRequest()!.headers['cookie']).toBe('manual=1')
  })

  it('withoutRedirecting and maxRedirects(0) request manual redirect handling', async () => {
    const seen: (string | undefined)[] = []
    const recording: typeof fetch = (_input, init) => {
      seen.push(init?.redirect)
      return Promise.resolve(new Response(null, { status: 301 }))
    }
    await Http({ fetch: recording }).withoutRedirecting().get('https://api.test/r')
    await Http({ fetch: recording }).maxRedirects(0).get('https://api.test/r')
    await Http({ fetch: recording }).maxRedirects(5).get('https://api.test/r')
    // maxRedirects(n) follows hops itself, so fetch is always asked for manual redirects.
    expect(seen).toEqual(['manual', 'manual', 'manual'])
  })
})

const make = async (body?: unknown, status = 200): Promise<HttpResponse> => {
  const fake = new FakeHttp().respond({ status, body })
  return Http({ fetch: fake.fetch }).get('https://api.test/x')
}

describe('HttpResponse - object/collect/throw helpers', () => {
  it('object returns the decoded JSON object (and {} for non-objects)', async () => {
    const object = await make({ a: 1 })
    expect(object.object()).toEqual({ a: 1 })
    const array = await make([1, 2])
    expect(array.object()).toEqual({})
    const text = await make('not-json')
    expect(text.object()).toEqual({})
  })

  it('collect wraps arrays, object values, scalars, and empty bodies', async () => {
    const list = await make([1, 2, 3])
    expect(list.collect().all()).toEqual([1, 2, 3])
    const object = await make({ a: 1, b: 2 })
    expect(object.collect().all()).toEqual([1, 2])
    const scalar = await make(7)
    expect(scalar.collect().all()).toEqual([7])
    const empty = await make()
    expect(empty.collect().all()).toEqual([])
  })

  it('throwIf throws only when the condition holds and the response failed', async () => {
    const failed = await make({ error: true }, 500)
    expect(() => failed.throwIf(true)).toThrow(HttpRequestError)
    expect(failed.throwIf(false)).toBe(failed)
    expect(() => failed.throwIf((res) => res.serverError())).toThrow(HttpRequestError)
    const ok = await make({ fine: true })
    expect(ok.throwIf(true)).toBe(ok)
  })

  it('throwUnless inverts throwIf', async () => {
    const failed = await make({}, 500)
    expect(() => failed.throwUnless(false)).toThrow(HttpRequestError)
    expect(failed.throwUnless(true)).toBe(failed)
  })

  it('throwIfStatus / throwUnlessStatus match by code or predicate', async () => {
    const teapot = await make({}, 418)
    expect(() => teapot.throwIfStatus(418)).toThrow(HttpRequestError)
    expect(teapot.throwIfStatus(500)).toBe(teapot)
    expect(() => teapot.throwIfStatus((status) => status > 400)).toThrow(HttpRequestError)
    expect(() => teapot.throwUnlessStatus(200)).toThrow(HttpRequestError)
    expect(teapot.throwUnlessStatus(418)).toBe(teapot)
  })
})

describe('FakeHttp assertions', () => {
  it('assertSent passes when a request matches and throws when none does', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).withToken('t').post('https://api.test/users', { n: 1 })
    expect(() => {
      fake.assertSent((req) => req.method === 'POST' && req.url.includes('/users'))
    }).not.toThrow()
    expect(() => {
      fake.assertSent((req) => req.method === 'DELETE')
    }).toThrow(/none did/)
  })

  it('assertNotSent throws when a matching request was recorded', async () => {
    const fake = new FakeHttp()
    await Http({ fetch: fake.fetch }).get('https://api.test/ping')
    expect(() => {
      fake.assertNotSent((req) => req.url.includes('/other'))
    }).not.toThrow()
    expect(() => {
      fake.assertNotSent((req) => req.url.includes('/ping'))
    }).toThrow(/no recorded request/)
  })

  it('assertSentCount checks the exact number of requests', async () => {
    const fake = new FakeHttp()
    const client = Http({ fetch: fake.fetch })
    await client.get('https://api.test/1')
    await client.get('https://api.test/2')
    expect(() => {
      fake.assertSentCount(2)
    }).not.toThrow()
    expect(() => {
      fake.assertSentCount(3)
    }).toThrow(/Expected 3 request/)
  })

  it('assertNothingSent passes only when no request was recorded', async () => {
    const fake = new FakeHttp()
    expect(() => {
      fake.assertNothingSent()
    }).not.toThrow()
    await Http({ fetch: fake.fetch }).get('https://api.test/x')
    expect(() => {
      fake.assertNothingSent()
    }).toThrow(/1 were recorded/)
  })
})

const ok = (): Response => new Response('{}', { status: 200 })

describe('immutability, redirects and connect timeout', () => {
  it('derived clients do not leak settings into the base client', async () => {
    const seen: Record<string, string>[] = []
    const fetcher = ((_u: string, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) })
      return Promise.resolve(ok())
    }) as unknown as typeof fetch
    const base = Http({ fetch: fetcher, baseUrl: 'https://a.test' })
    const authed = base.withToken('secret').withHeaders({ 'X-A': '1' }).withQuery({ q: '1' })
    expect(authed).not.toBe(base)
    await authed.get('/x')
    await base.get('/y')
    expect(seen[0]?.['Authorization']).toBe('Bearer secret')
    expect(seen[1]?.['Authorization']).toBeUndefined()
    expect(seen[1]?.['X-A']).toBeUndefined()
  })

  it('maxRedirects(n) follows up to n hops and returns the final response', async () => {
    const urls: string[] = []
    const fetcher = ((u: string) => {
      urls.push(u)
      if (urls.length < 3) {
        return Promise.resolve(
          new Response(null, { status: 302, headers: { location: `/h${String(urls.length)}` } }),
        )
      }
      return Promise.resolve(ok())
    }) as unknown as typeof fetch
    const res = await Http({ fetch: fetcher }).maxRedirects(2).get('https://a.test/start')
    expect(res.status()).toBe(200)
    expect(urls).toEqual(['https://a.test/start', 'https://a.test/h1', 'https://a.test/h2'])
  })

  it('maxRedirects(n) throws TooManyRedirects when the chain is longer', async () => {
    const fetcher = (() =>
      Promise.resolve(
        new Response(null, { status: 301, headers: { location: '/loop' } }),
      )) as unknown as typeof fetch
    await expect(
      Http({ fetch: fetcher }).maxRedirects(3).get('https://a.test/loop'),
    ).rejects.toBeInstanceOf(TooManyRedirects)
  })

  it('drops Authorization on a cross-origin hop', async () => {
    const seen: Record<string, string>[] = []
    let n = 0
    const fetcher = ((_u: string, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) })
      n++
      return Promise.resolve(
        n === 1
          ? new Response(null, { status: 302, headers: { location: 'https://b.test/' } })
          : ok(),
      )
    }) as unknown as typeof fetch
    await Http({ fetch: fetcher }).withToken('t').maxRedirects(2).get('https://a.test/')
    expect(seen[0]?.['Authorization']).toBe('Bearer t')
    expect(seen[1]?.['Authorization']).toBeUndefined()
  })

  it('connectTimeout (ms) stops applying once headers arrive; a slow body is not aborted by it', async () => {
    vi.useFakeTimers()
    try {
      let signal: AbortSignal | undefined
      const fetcher = ((_u: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined
        return Promise.resolve(ok())
      }) as unknown as typeof fetch
      const res = await Http({ fetch: fetcher }).connectTimeout(50).get('https://a.test/')
      vi.advanceTimersByTime(1000)
      expect(res.status()).toBe(200)
      expect(signal?.aborted).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('connectTimeout aborts when no headers arrive in time', async () => {
    vi.useFakeTimers()
    try {
      const fetcher = ((_u: string, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(init.signal?.reason as Error))
        })) as unknown as typeof fetch
      const pending = Http({ fetch: fetcher }).connectTimeout(50).get('https://a.test/')
      vi.advanceTimersByTime(60)
      await expect(pending).rejects.toThrow(/connect timeout/)
    } finally {
      vi.useRealTimers()
    }
  })
})
