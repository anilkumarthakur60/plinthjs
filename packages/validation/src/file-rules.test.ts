import { describe, expect, it } from 'vitest'

import { rule } from './rules'

import type { FileLike } from './files'

const image = rule('image')
const mimes = rule('mimes')
const mimetypes = rule('mimetypes')

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function upload(name: string, type: string, content: Buffer | string): FileLike {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content)
  return {
    getClientOriginalName: () => name,
    getClientOriginalExtension: () => name.split('.').pop()!.toLowerCase(),
    getMimeType: () => type,
    getSize: () => bytes.length,
    get: () => bytes,
  }
}

const SCRIPT = '<script>alert(1)</script>'

describe('file rules never trust the client for image claims', () => {
  it('image: a non-image renamed evil.png and declared image/png fails', () => {
    expect(image(upload('evil.png', 'image/png', SCRIPT), [], {})).toBe(false)
  })

  it('image: a real PNG passes whatever the client says', () => {
    expect(image(upload('photo.bin', 'application/octet-stream', PNG), [], {})).toBe(true)
  })

  it('mimes: a non-image claiming an image extension fails', () => {
    expect(mimes(upload('evil.png', 'image/png', SCRIPT), ['png'], {})).toBe(false)
    expect(mimes(upload('evil.jpg', 'image/jpeg', SCRIPT), ['jpg', 'png'], {})).toBe(false)
  })

  it('mimes: non-image documents still match by extension', () => {
    expect(mimes(upload('report.pdf', 'application/pdf', '%PDF-1.7'), ['pdf'], {})).toBe(true)
    expect(mimes(upload('notes.txt', 'text/plain', 'hello'), ['txt', 'pdf'], {})).toBe(true)
  })

  it('mimes: a real PNG passes mimes:png', () => {
    expect(mimes(upload('a.png', 'image/png', PNG), ['png'], {})).toBe(true)
  })

  it('mimetypes: a non-image declaring image/png fails; non-image types still use the declared type', () => {
    expect(mimetypes(upload('evil.png', 'image/png', SCRIPT), ['image/png'], {})).toBe(false)
    expect(mimetypes(upload('a.pdf', 'application/pdf', '%PDF-1.7'), ['application/pdf'], {})).toBe(
      true,
    )
  })
})
