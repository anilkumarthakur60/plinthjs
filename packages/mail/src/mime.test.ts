import { describe, expect, it } from 'vitest'

import { Attachment, Mailable } from './mailable'
import {
  base64Lines,
  buildMime,
  dotStuff,
  encodeHeaderText,
  encodeWords,
  foldHeader,
  formatMimeAddress,
  quotedPrintable,
} from './mime'

import type { MimeEnvironment } from './mime'

let boundaries = 0
const env = (files: Record<string, string> = {}): MimeEnvironment => ({
  now: new Date('2026-12-13T17:01:46Z'),
  messageId: 'id1',
  boundary: () => `b${String((boundaries += 1))}`,
  readFile: (path) => {
    const content = files[path]
    if (content === undefined) return Promise.reject(new Error(`ENOENT ${path}`))
    return Promise.resolve(Buffer.from(content))
  },
})

const mail = (): Mailable =>
  new Mailable().from({ email: 'a@x.test', name: 'App' }).to('b@y.test').subject('Hi').text('hello')

/** Decode an RFC 2047 `=?UTF-8?B?...?=` sequence back to text. */
const decodeWords = (value: string): string =>
  value
    .replaceAll(/\?=\s+=\?/g, '?==?') // whitespace between adjacent encoded words is not part of the text
    .replaceAll(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b64: string) =>
      Buffer.from(b64, 'base64').toString('utf8'),
    )

describe('encodeWords / encodeHeaderText', () => {
  it('leaves ASCII untouched and encodes everything else', () => {
    expect(encodeHeaderText('Plain subject')).toBe('Plain subject')
    expect(encodeHeaderText('Café ☕')).toMatch(/^=\?UTF-8\?B\?/)
  })

  it('round-trips long non-ASCII text without splitting a character and keeps words under 75 chars', () => {
    const text = 'नमस्ते संसार '.repeat(12) + '😀'.repeat(20)
    const encoded = encodeWords(text)
    expect(decodeWords(encoded)).toBe(text)
    for (const word of encoded.split('\r\n ')) expect(word.length).toBeLessThanOrEqual(75)
  })

  it('rejects line breaks (header injection)', () => {
    expect(() => encodeHeaderText('Hi\r\nBcc: evil@x.test')).toThrow(/line breaks/)
    expect(() => encodeHeaderText('Hi\nBcc: evil@x.test')).toThrow(/line breaks/)
  })
})

describe('formatMimeAddress', () => {
  it('formats bare, plain-name, quoted-name and unicode-name addresses', () => {
    expect(formatMimeAddress({ email: 'a@x.test' })).toBe('a@x.test')
    expect(formatMimeAddress({ email: 'a@x.test', name: 'Ada Lovelace' })).toBe(
      'Ada Lovelace <a@x.test>',
    )
    expect(formatMimeAddress({ email: 'a@x.test', name: 'Lovelace, Ada "Countess"' })).toBe(
      String.raw`"Lovelace, Ada \"Countess\"" <a@x.test>`,
    )
    expect(decodeWords(formatMimeAddress({ email: 'a@x.test', name: 'Zoë' }))).toBe(
      'Zoë <a@x.test>',
    )
  })

  it('rejects malformed emails and injection in name or email', () => {
    for (const email of [
      'nope',
      'a@b@c',
      'a b@x.test',
      'a@x.test\r\nBcc: z@x.test',
      '<a@x.test>',
      'a@x.test,b@y.test',
    ]) {
      expect(() => formatMimeAddress({ email })).toThrow()
    }
    expect(() => formatMimeAddress({ email: 'a@x.test', name: 'X\r\nBcc: z@x.test' })).toThrow(
      /line breaks/,
    )
  })
})

describe('foldHeader', () => {
  it('keeps every line within 78 characters and unfolds back to the original', () => {
    const value = Array.from({ length: 12 }, (_, i) => `user${String(i)}@example.test`).join(', ')
    const folded = foldHeader('To', value)
    for (const line of folded.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78)
    expect(folded.replaceAll('\r\n', '').replace('To: ', '')).toBe(value) // unfolding removes the CRLF only
  })
})

describe('quotedPrintable', () => {
  it('escapes =, non-ASCII and trailing whitespace; wraps at 76 with soft breaks', () => {
    expect(quotedPrintable('a=b')).toBe('a=3Db')
    expect(quotedPrintable('café')).toBe('caf=C3=A9')
    expect(quotedPrintable('end ')).toBe('end=20')
    const long = quotedPrintable('x'.repeat(200))
    for (const line of long.split('\r\n')) expect(line.length).toBeLessThanOrEqual(76)
    expect(long.replaceAll('=\r\n', '')).toBe('x'.repeat(200))
  })

  it('normalises line endings to CRLF', () => {
    expect(quotedPrintable('a\nb\rc\r\nd')).toBe('a\r\nb\r\nc\r\nd')
  })
})

describe('base64Lines / dotStuff', () => {
  it('wraps base64 at 76 characters', () => {
    const lines = base64Lines(Buffer.alloc(200, 7)).split('\r\n')
    for (const line of lines.slice(0, -1)) expect(line).toHaveLength(76)
    expect(Buffer.from(lines.join(''), 'base64')).toEqual(Buffer.alloc(200, 7))
  })

  it('doubles a leading dot on any line', () => {
    expect(dotStuff('a\r\n.b\r\n..c\r\n')).toBe('a\r\n..b\r\n...c\r\n')
    expect(dotStuff('.first\r\nx')).toBe('..first\r\nx')
    expect(dotStuff('no dots here\r\n')).toBe('no dots here\r\n')
  })
})

describe('buildMime', () => {
  it('builds a plain-text message with the required headers and CRLF only', async () => {
    const { raw, messageId } = await buildMime(mail().toMessage(), env())
    expect(messageId).toBe('<id1@x.test>')
    expect(raw).toContain('Date: Sun, 13 Dec 2026 17:01:46 +0000\r\n')
    expect(raw).toContain('Message-ID: <id1@x.test>\r\n')
    expect(raw).toContain('From: App <a@x.test>\r\n')
    expect(raw).toContain('To: b@y.test\r\n')
    expect(raw).toContain('Subject: Hi\r\n')
    expect(raw).toContain('MIME-Version: 1.0\r\n')
    expect(raw).toContain('Content-Type: text/plain; charset=utf-8\r\n')
    expect(raw).toMatch(/\r\n\r\nhello\r\n$/)
    expect(raw.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
  })

  it('never writes Bcc into the headers and keeps cc / reply-to', async () => {
    const message = mail().cc('c@y.test').bcc('hidden@y.test').replyTo('r@x.test').toMessage()
    const { raw } = await buildMime(message, env())
    expect(raw).toContain('Cc: c@y.test')
    expect(raw).toContain('Reply-To: r@x.test')
    expect(raw).not.toContain('hidden@y.test')
    expect(raw).not.toMatch(/^Bcc:/im)
  })

  it('encodes a unicode subject, name and body', async () => {
    const message = new Mailable()
      .from({ email: 'a@x.test', name: 'Zoë' })
      .to('b@y.test')
      .subject('नमस्ते')
      .text('café')
      .toMessage()
    const { raw } = await buildMime(message, env())
    expect(Buffer.from(raw, 'utf8').length).toBe(raw.length) // 7-bit clean: one byte per character
    expect(decodeWords(/Subject: (.*)\r\n/.exec(raw)![1]!)).toBe('नमस्ते')
    expect(raw).toContain('caf=C3=A9')
  })

  it('builds multipart/alternative for text + html', async () => {
    const { raw } = await buildMime(mail().html('<p>hi</p>').toMessage(), env())
    expect(raw).toMatch(/Content-Type: multipart\/alternative; boundary="(b\d+)"/)
    const boundary = /boundary="(b\d+)"/.exec(raw)![1]!
    expect(raw.indexOf('text/plain')).toBeLessThan(raw.indexOf('text/html'))
    expect(raw.endsWith(`--${boundary}--\r\n`)).toBe(true)
  })

  it('builds an html-only message', async () => {
    const message = new Mailable()
      .from('a@x.test')
      .to('b@y.test')
      .subject('s')
      .html('<p>x</p>')
      .toMessage()
    const built = await buildMime(message, env())
    expect(built.raw).toContain('Content-Type: text/html; charset=utf-8')
  })

  it('wraps attachments in multipart/mixed, from data and from a path', async () => {
    const message = mail()
      .attach(Attachment.fromData('PDFDATA', 'in voice.pdf', { mime: 'application/pdf' }))
      .attach(Attachment.fromPath('/tmp/report.csv'))
      .attach(Attachment.fromData('x', 'résumé.txt'))
      .toMessage()
    const { raw } = await buildMime(message, env({ '/tmp/report.csv': 'a,b\n1,2\n' }))
    expect(raw).toMatch(/Content-Type: multipart\/mixed; boundary="/)
    expect(raw).toContain('Content-Type: application/pdf; name="in voice.pdf"')
    expect(raw).toContain('Content-Disposition: attachment; filename="in voice.pdf"')
    expect(raw).toContain(Buffer.from('PDFDATA').toString('base64'))
    expect(raw).toContain(Buffer.from('a,b\n1,2\n').toString('base64'))
    expect(raw).toContain('Content-Type: application/octet-stream; name="report.csv"')
    expect(raw).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9.txt")
  })

  it('maps priority and extra headers, ignoring reserved ones', async () => {
    const message = {
      ...mail().priority('high').toMessage(),
      headers: { 'X-Campaign': 'spring', Subject: 'hijack', To: 'x@evil.test' },
    }
    const { raw } = await buildMime(message, env())
    expect(raw).toContain('X-Priority: 2 (High)')
    expect(raw).toContain('Importance: High')
    expect(raw).toContain('X-Campaign: spring')
    expect(raw).not.toContain('hijack')
    expect(raw).not.toContain('evil.test')
  })

  it('rejects injection through extra headers, and missing sender / recipients', async () => {
    const base = mail().toMessage()
    await expect(
      buildMime({ ...base, headers: { 'X-A': 'v\r\nBcc: z@x.test' } }, env()),
    ).rejects.toThrow(/line breaks/)
    await expect(buildMime({ ...base, headers: { 'X-A\r\nBcc': 'v' } }, env())).rejects.toThrow()
    await expect(buildMime({ ...base, from: null }, env())).rejects.toThrow(/from/)
    await expect(buildMime({ ...base, to: [], cc: [], bcc: [] }, env())).rejects.toThrow(
      /recipient/,
    )
    await expect(buildMime({ ...base, subject: 'a\nBcc: z@x.test' }, env())).rejects.toThrow(
      /line breaks/,
    )
  })

  it('reports a missing attachment file', async () => {
    const message = mail().attach(Attachment.fromPath('/nope')).toMessage()
    await expect(buildMime(message, env())).rejects.toThrow(/ENOENT/)
  })
})
