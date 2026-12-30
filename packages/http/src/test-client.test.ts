import { describe, expect, it } from 'vitest'

import { HttpKernel } from './kernel'
import { Response } from './response'
import { Router } from './router'
import { TestClient } from './test-client'

import type { TestResponse } from './test-client'

function kernel(): HttpKernel {
  const router = new Router()
  router.get('/', () => Response.html('<h1>Ada &amp; Bob</h1><style>h1{}</style>'))
  router.get('/me', (req) =>
    Response.json({ name: req.cookie('name') ?? null, auth: req.header('authorization') ?? null }),
  )
  router.post('/login', (req) =>
    Response.redirectTo('/me?from=login')
      .cookie('name', String(req.input('name')))
      .cookie('XSRF-TOKEN', 'a=b'),
  )
  router.post('/logout', () => Response.redirectTo('/').cookie('name', '', { maxAge: 0 }))
  router.post('/echo', (req) =>
    Response.json({ input: req.all(), csrf: req.header('x-xsrf-token') ?? null }, 201),
  )
  router.put('/posts', () => Response.json({ errors: { title: ['Required'] } }, 422))
  router.post('/form', () => Response.redirectTo('/').withErrors({ email: ['Taken'] }))
  return new HttpKernel(router)
}

const client = (): TestClient => new TestClient(kernel())

describe('TestClient', () => {
  it('keeps cookies between requests, and forgets deleted ones', async () => {
    const browser = client()
    const login = await browser.post('/login', { name: 'Ada; Lovelace' })
    login.assertRedirect('/me?from=login')
    const me = await browser.follow(login)
    expect(me.json()['name']).toBe('Ada; Lovelace')
    expect(browser.cookie('name')).toBe('Ada; Lovelace')
    await browser.post('/logout')
    const after = await browser.getJson('/me')
    expect(after.json()['name']).toBeNull()
  })

  it('sends forms, JSON, tokens and headers', async () => {
    const browser = client()
    const form = await browser.post('/echo', { a: 1, tags: ['x', 'y'], none: null })
    form.assertStatus(201).assertJson({ input: { a: '1', tags: ['x', 'y'] }, csrf: null })
    const json = await browser.postJson('/echo', { a: 1 })
    expect(json.json()['input']).toEqual({ a: 1 })
    const me = await browser.withToken('secret').getJson('/me')
    me.assertJson({ auth: 'Bearer secret' })
  })

  it('sends the CSRF token from the cookie, or the one the app gives', async () => {
    const browser = client()
    await browser.post('/login', { name: 'Ada' })
    const fromCookie = await browser.post('/echo')
    fromCookie.assertJson({ csrf: 'a=b' })
    const own = new TestClient(kernel(), { csrfToken: () => Promise.resolve('mine') })
    const fromApp = await own.post('/echo')
    fromApp.assertJson({ csrf: 'mine' })
  })
})

describe('TestResponse', () => {
  it('passes for what the response has', async () => {
    const page = await client().get('/')
    page
      .assertOk()
      .assertSee('Ada & Bob')
      .assertDontSee('Eve')
      .assertHeader('content-type', 'text/html; charset=utf-8')
    const missing = await client().get('/nope')
    expect(missing.assertNotFound()).toBe(missing)
  })

  it('finds validation errors in JSON and after a form', async () => {
    const json = await client().putJson('/posts')
    const form = await client().post('/form')
    json.assertInvalid().assertInvalid('title')
    form.assertInvalid('email')
    expect(() => form.assertInvalid('name')).toThrow('It refused email')
  })

  it.each<[string, (page: TestResponse) => unknown, string]>([
    ['status', (page) => page.assertStatus(404), 'to answer 404. It answered 200.'],
    ['redirect', (page) => page.assertRedirect('/x'), 'to redirect to /x'],
    ['text', (page) => page.assertSee('Eve'), 'to contain "Eve"'],
    ['absent text', (page) => page.assertDontSee('Ada'), 'not to contain "Ada"'],
    ['header', (page) => page.assertHeader('x-a', 'b'), 'to have the header x-a: b'],
    ['JSON', (page) => page.assertJson({}), 'to answer with JSON'],
    ['invalid', (page) => page.assertInvalid(), 'to refuse the input'],
    ['forbidden', (page) => page.assertForbidden(), 'to answer 403'],
  ])('explains a failed check of the %s', async (_name, check, message) => {
    const page = await client().get('/')
    expect(() => check(page)).toThrow(`Expected GET / ${message}`)
    expect(() => check(page)).toThrow('Ada &amp; Bob')
  })

  it('compares lists item by item', async () => {
    const reply = await client().postJson('/echo', { list: [{ id: 1, x: 2 }, { id: 3 }] })
    reply.assertJson({ input: { list: [{ id: 1 }, { id: 3 }] } })
    expect(() => reply.assertJson({ input: { list: [{ id: 1 }] } })).toThrow('to contain the JSON')
  })
})
