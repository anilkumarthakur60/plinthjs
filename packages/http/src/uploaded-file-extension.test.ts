import { describe, expect, it } from 'vitest'

import { UploadedFile } from './uploaded-file'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const JPEG = Buffer.from('ffd8ffe000104a464946', 'hex')

const file = (name: string, content: Buffer, mimeType = 'application/octet-stream'): UploadedFile =>
  new UploadedFile({ clientOriginalName: name, mimeType, content })

describe('UploadedFile.hashName() / guessExtension()', () => {
  it('names an image from its bytes, not the client name (an image with an HTML tail named x.html stays .png)', () => {
    const polyglot = Buffer.concat([PNG, Buffer.from('<script>alert(1)</script>')])
    expect(file('x.html', polyglot).hashName()).toMatch(/^[\da-z]+\.png$/)
    expect(file('photo.png', JPEG).hashName()).toMatch(/\.jpg$/)
  })

  it('keeps the client extension for content that is not a recognised image', () => {
    expect(file('report.pdf', Buffer.from('%PDF-1.7')).guessExtension()).toBe('pdf')
    expect(file('README', Buffer.from('hi')).hashName()).toMatch(/^[\da-z]+$/)
  })

  it('produces unpredictable, distinct names', () => {
    const names = new Set(Array.from({ length: 50 }, () => file('a.png', PNG).hashName()))
    expect(names.size).toBe(50)
    for (const name of names) expect(name.length).toBeGreaterThanOrEqual(36)
  })
})
