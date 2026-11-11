import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { Request } from './request'
import { UploadedFile } from './uploaded-file'

/** The boundary token used by every hand-built multipart body below. */
const BOUNDARY = '----PlinthBoundaryXYZ'

/** A binary file body containing a NUL and a high byte that would not survive utf8 round-tripping. */
const BINARY_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Assemble a `multipart/form-data` body Buffer for the given parts. Concatenating `Buffer`s (rather
 * than building a string) is what keeps the binary file bytes intact.
 */
function buildMultipart(
  parts: { name: string; filename?: string; contentType?: string; body: Buffer }[],
): Buffer {
  const chunks: Buffer[] = []
  for (const part of parts) {
    let header = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${part.name}"`
    if (part.filename !== undefined) header += `; filename="${part.filename}"`
    header += '\r\n'
    if (part.contentType !== undefined) header += `Content-Type: ${part.contentType}\r\n`
    header += '\r\n'
    chunks.push(Buffer.from(header, 'utf8'), part.body, Buffer.from('\r\n', 'utf8'))
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'))
  return Buffer.concat(chunks)
}

/** Build a multipart `Request` from a body buffer using the shared boundary content-type header. */
function multipartRequest(body: Buffer): Request {
  return new Request({
    method: 'POST',
    url: '/upload',
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
    bodyBuffer: body,
  })
}

/** A request carrying one text field + one text file + one binary file (all distinct names). */
function sampleRequest(): Request {
  const body = buildMultipart([
    { name: 'title', body: Buffer.from('My Upload', 'utf8') },
    {
      name: 'document',
      filename: 'notes.txt',
      contentType: 'text/plain',
      body: Buffer.from('hello file', 'utf8'),
    },
    {
      name: 'avatar',
      filename: 'pixel.png',
      contentType: 'image/png',
      body: BINARY_BYTES,
    },
  ])
  return multipartRequest(body)
}

describe('Request - file()', () => {
  it('returns a single UploadedFile for a singly-uploaded key', () => {
    const file = sampleRequest().file('document')
    expect(file).toBeInstanceOf(UploadedFile)
    expect((file as UploadedFile).getClientOriginalName()).toBe('notes.txt')
  })

  it('returns undefined for a key with no file', () => {
    const req = sampleRequest()
    expect(req.file('missing')).toBeUndefined()
    expect(req.file('title')).toBeUndefined()
  })

  it('returns an array when a key has multiple files', () => {
    const body = buildMultipart([
      { name: 'photos', filename: 'a.txt', contentType: 'text/plain', body: Buffer.from('a') },
      { name: 'photos', filename: 'b.txt', contentType: 'text/plain', body: Buffer.from('b') },
    ])
    const file = multipartRequest(body).file('photos')
    expect(Array.isArray(file)).toBe(true)
    expect(file as UploadedFile[]).toHaveLength(2)
  })
})

describe('Request - files()', () => {
  it('returns every file under a key as an array', () => {
    const body = buildMultipart([
      { name: 'docs', filename: '1.txt', contentType: 'text/plain', body: Buffer.from('one') },
      { name: 'docs', filename: '2.txt', contentType: 'text/plain', body: Buffer.from('two') },
    ])
    const files = multipartRequest(body).files('docs')
    expect(files).toHaveLength(2)
    expect(files.map((f) => f.getClientOriginalName())).toEqual(['1.txt', '2.txt'])
  })

  it('returns an empty array when the key has no files', () => {
    const files = sampleRequest().files('nope')
    expect(files).toEqual([])
    expect(files).toHaveLength(0)
  })
})

describe('Request - hasFile()', () => {
  it('is true for an uploaded file key', () => {
    const req = sampleRequest()
    expect(req.hasFile('document')).toBe(true)
    expect(req.hasFile('avatar')).toBe(true)
  })

  it('is false for a text field or absent key', () => {
    const req = sampleRequest()
    expect(req.hasFile('title')).toBe(false)
    expect(req.hasFile('missing')).toBe(false)
  })
})

describe('Request - allFiles()', () => {
  it('keys every uploaded file by its form field name', () => {
    const all = sampleRequest().allFiles()
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['document', 'avatar']))
    expect(all['document']).toBeInstanceOf(UploadedFile)
  })

  it('groups multiple files under one key into an array and excludes text fields', () => {
    const body = buildMultipart([
      { name: 'title', body: Buffer.from('t') },
      { name: 'gallery', filename: 'x.txt', contentType: 'text/plain', body: Buffer.from('x') },
      { name: 'gallery', filename: 'y.txt', contentType: 'text/plain', body: Buffer.from('y') },
    ])
    const all = multipartRequest(body).allFiles()
    expect(all).not.toHaveProperty('title')
    expect(Array.isArray(all['gallery'])).toBe(true)
    expect(all['gallery'] as UploadedFile[]).toHaveLength(2)
  })
})

describe('UploadedFile - metadata & bytes round-trip', () => {
  it('exposes the original name, mime type, and size', () => {
    const file = sampleRequest().file('avatar') as UploadedFile
    expect(file.getClientOriginalName()).toBe('pixel.png')
    expect(file.getMimeType()).toBe('image/png')
    expect(file.getSize()).toBe(BINARY_BYTES.byteLength)
    expect(file.getClientOriginalExtension()).toBe('png')
  })

  it('preserves binary bytes intact via get()/buffer()', () => {
    const file = sampleRequest().file('avatar') as UploadedFile
    expect(file.get()).toEqual(BINARY_BYTES)
    expect(file.buffer()).toEqual(BINARY_BYTES)
    // The NUL and 0xff bytes specifically must survive (they corrupt under utf8).
    expect(file.get()[4]).toBe(0x00)
    expect(file.get()[5]).toBe(0xff)
  })

  it('reports validity from a non-empty filename', () => {
    const file = sampleRequest().file('document') as UploadedFile
    expect(file.isValid()).toBe(true)
    const empty = new UploadedFile({
      clientOriginalName: '',
      mimeType: 'x/y',
      content: Buffer.alloc(0),
    })
    expect(empty.isValid()).toBe(false)
  })
})

describe('UploadedFile - store/storeAs/move to disk', () => {
  it('move() writes the exact bytes to a destination path', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plinth-upload-'))
    try {
      const file = sampleRequest().file('avatar') as UploadedFile
      const dest = path.join(dir, 'nested', 'out.png')
      const written = file.move(dest)
      expect(written).toBe(dest)
      expect(readFileSync(dest)).toEqual(BINARY_BYTES)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('storeAs() writes under a given name and store() generates a name', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plinth-upload-'))
    try {
      const file = sampleRequest().file('document') as UploadedFile
      const named = file.storeAs(dir, 'renamed.txt')
      expect(named).toBe(path.join(dir, 'renamed.txt'))
      expect(readFileSync(named, 'utf8')).toBe('hello file')

      const stored = file.store(dir)
      expect(stored.startsWith(dir)).toBe(true)
      expect(stored.endsWith('.txt')).toBe(true)
      expect(readFileSync(stored, 'utf8')).toBe('hello file')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Request - multipart text fields merge into input', () => {
  it('exposes text fields via all() and input()', () => {
    const req = sampleRequest()
    expect(req.all()['title']).toBe('My Upload')
    expect(req.input('title')).toBe('My Upload')
  })

  it('makes text fields available to only()/except()/has() but not the files', () => {
    const req = sampleRequest()
    expect(req.only(['title'])).toEqual({ title: 'My Upload' })
    expect(req.has('title')).toBe(true)
    expect(req.except(['title'])).not.toHaveProperty('title')
    // File parts are not text input.
    expect(req.has('document')).toBe(false)
  })
})

describe('Request - non-multipart requests are unaffected', () => {
  it('JSON bodies still parse with no files', () => {
    const req = new Request({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ada', age: 36 }),
    })
    expect(req.input('name')).toBe('Ada')
    expect(req.json()).toEqual({ name: 'Ada', age: 36 })
    expect(req.allFiles()).toEqual({})
    expect(req.hasFile('name')).toBe(false)
  })

  it('urlencoded bodies still parse with no files', () => {
    const req = new Request({
      method: 'POST',
      url: '/',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=1&b=two',
    })
    expect(req.input('a')).toBe('1')
    expect(req.input('b')).toBe('two')
    expect(req.allFiles()).toEqual({})
    expect(req.file('a')).toBeUndefined()
  })

  it('a body-buffer string construction keeps body() and json() string-based', () => {
    const req = new Request({ method: 'POST', url: '/', body: 'raw text' })
    expect(req.body()).toBe('raw text')
    expect(req.allFiles()).toEqual({})
  })
})
