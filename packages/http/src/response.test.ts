import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { Response } from './response'

describe('Response - redirect helpers', () => {
  it('redirectTo sets a Location header and 302 by default', () => {
    const res = Response.redirectTo('/dashboard')
    expect(res.status).toBe(302)
    expect(res.headers['Location']).toBe('/dashboard')
    expect(res.body).toBeNull()
  })

  it('redirectTo honours a custom status', () => {
    const res = Response.redirectTo('/login', 301)
    expect(res.status).toBe(301)
    expect(res.headers['Location']).toBe('/login')
  })

  it('back redirects to the fallback', () => {
    expect(Response.back().headers['Location']).toBe('/')
    expect(Response.back('/home').headers['Location']).toBe('/home')
  })

  it('the instance back() retargets an existing redirect', () => {
    const res = Response.redirect('/old').back('/fallback')
    expect(res.headers['Location']).toBe('/fallback')
  })
})

describe('Response - flash intent (with/withInput/withErrors)', () => {
  it('queues a single key/value pair', () => {
    const res = Response.redirectTo('/profile').with('status', 'Saved!')
    expect(res.flashes()).toEqual({ status: 'Saved!' })
    expect(res.getFlash('status')).toBe('Saved!')
  })

  it('merges a whole bag and chains', () => {
    const res = Response.redirectTo('/profile').with({ a: 1, b: 2 }).with('c', 3)
    expect(res.flashes()).toEqual({ a: 1, b: 2, c: 3 })
  })

  it('stores input under the input key', () => {
    const res = Response.back().withInput({ name: 'Ada' })
    expect(res.getFlash('input')).toEqual({ name: 'Ada' })
  })

  it('stores errors under the errors key', () => {
    const res = Response.back().withErrors({ email: ['required'] })
    expect(res.getFlash('errors')).toEqual({ email: ['required'] })
  })

  it('returns undefined for an absent flash key', () => {
    expect(Response.make().getFlash('nope')).toBeUndefined()
  })

  it('flashes() returns a copy, not the live bag', () => {
    const res = Response.make().with('x', 1)
    const bag = res.flashes()
    bag['x'] = 999
    expect(res.getFlash('x')).toBe(1)
  })
})

describe('Response - macros', () => {
  it('registers and invokes a macro by name', () => {
    Response.macro('caps', (text: string) => Response.text(text.toUpperCase()))
    expect(Response.hasMacro('caps')).toBe(true)
    const res = Response.callMacro('caps', 'hello' as never)
    expect(res.body).toBe('HELLO')
    expect(res.headers['Content-Type']).toContain('text/plain')
  })

  it('mixin installs several macros at once', () => {
    Response.mixin({
      created: () => Response.make(null, 201),
      gone: () => Response.make(null, 410),
    })
    expect(Response.callMacro('created').status).toBe(201)
    expect(Response.callMacro('gone').status).toBe(410)
  })

  it('throws for an unknown macro', () => {
    expect(() => Response.callMacro('missing')).toThrow(/not defined/)
  })

  it('hasMacro is false for an unregistered name', () => {
    expect(Response.hasMacro('definitely-not-here')).toBe(false)
  })
})

describe('Response - file & download', () => {
  let dir: string
  let textFile: string
  let pngFile: string

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'plinth-http-'))
    textFile = path.join(dir, 'note.txt')
    pngFile = path.join(dir, 'pixel.png')
    writeFileSync(textFile, 'hello world')
    // A 1x1 transparent PNG's signature bytes are enough to exercise binary round-tripping.
    writeFileSync(
      pngFile,
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]),
    )
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('file() serves inline with a Content-Type and Content-Length', () => {
    const res = Response.file(textFile)
    expect(res.status).toBe(200)
    expect(res.body).toBe('hello world')
    expect(res.headers['Content-Type']).toContain('text/plain')
    expect(res.headers['Content-Length']).toBe('11')
    expect(res.headers).not.toHaveProperty('Content-Disposition')
  })

  it('file() infers an image Content-Type from the extension', () => {
    const res = Response.file(pngFile)
    expect(res.headers['Content-Type']).toBe('image/png')
    expect(res.headers['Content-Length']).toBe('10')
  })

  it('file() preserves binary bytes losslessly in the body', () => {
    const res = Response.file(pngFile)
    expect(Buffer.from(res.body ?? '', 'binary')).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]),
    )
  })

  it('file() merges extra headers', () => {
    const res = Response.file(textFile, { 'Cache-Control': 'no-store' })
    expect(res.headers['Cache-Control']).toBe('no-store')
  })

  it('download() sets a Content-Disposition attachment with the basename', () => {
    const res = Response.download(textFile)
    expect(res.headers['Content-Disposition']).toBe('attachment; filename="note.txt"')
    expect(res.body).toBe('hello world')
  })

  it('download() uses a custom filename', () => {
    const res = Response.download(textFile, 'report.txt')
    expect(res.headers['Content-Disposition']).toBe('attachment; filename="report.txt"')
  })

  it('download() adds filename* for non-ASCII names', () => {
    const res = Response.download(textFile, 'résumé.txt')
    expect(res.headers['Content-Disposition']).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9.txt")
    // The ASCII fallback replaces non-ASCII characters.
    expect(res.headers['Content-Disposition']).toContain('attachment; filename="r')
  })

  it('throws when the file does not exist', () => {
    expect(() => Response.file(path.join(dir, 'missing.txt'))).toThrow()
  })
})
