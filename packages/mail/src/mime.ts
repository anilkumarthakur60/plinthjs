/**
 * Building the RFC 5322 / MIME text of a message for the SMTP transport. Everything here is pure:
 * the clock, the random ids and file reads are injected, so the output is deterministic in tests.
 * Output uses CRLF line endings and is 7-bit clean (non-ASCII text goes through RFC 2047 encoded
 * words in headers and quoted-printable / base64 in bodies).
 */

import { contentTypeOf } from './content-types'

import type { Address, Attachment, EmailMessage } from './mailable'

const CRLF = '\r\n'

/** What {@link buildMime} needs from its environment. */
export interface MimeEnvironment {
  /** The `Date:` header value. */
  now: Date
  /** The `Message-ID` local part (must be unique); the domain comes from the sender. */
  messageId: string
  /** A random token for multipart boundaries. */
  boundary: () => string
  /** Read the bytes of a path-based attachment. */
  readFile: (path: string) => Promise<Uint8Array>
}

/** The assembled message, plus the id used for the `Message-ID` header (angle brackets included). */
export interface BuiltMime {
  /** The full message (headers, blank line, body) with CRLF line endings. */
  raw: string
  /** The `Message-ID` header value, e.g. `<abc@example.com>`. */
  messageId: string
}

/** Throw when `value` contains a line break - the header-injection guard. */
export function assertNoLineBreaks(value: string, what: string): void {
  if (/[\r\n\0]/.test(value)) throw new Error(`Invalid ${what}: line breaks are not allowed.`)
}

/** Validate an address's email part: no breaks/whitespace/angle brackets/quotes, one `@`. */
export function assertEmail(email: string): void {
  assertNoLineBreaks(email, 'email address')
  if (!/^[^\s<>"@,;:()[\]\\]+@[^\s<>"@,;:()[\]\\]+$/.test(email)) {
    throw new Error(`Invalid email address [${email}].`)
  }
}

const isAscii = (value: string): boolean => /^[\u0020-\u007E]*$/.test(value)

/**
 * Encode `text` as one or more RFC 2047 `=?UTF-8?B?…?=` words (each at most 75 characters, never
 * splitting a character), joined by a folding space.
 */
export function encodeWords(text: string): string {
  const words: string[] = []
  let chunk = ''
  const flush = (): void => {
    if (chunk !== '') words.push(`=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`)
    chunk = ''
  }
  for (const char of text) {
    // 45 bytes of UTF-8 encode to 60 base64 characters (+12 of wrapper = 72, under the 75 limit).
    if (Buffer.byteLength(chunk + char, 'utf8') > 45) flush()
    chunk += char
  }
  flush()
  return words.join(`${CRLF} `)
}

/** An unstructured header value (e.g. the subject): ASCII as is, anything else as encoded words. */
export function encodeHeaderText(value: string): string {
  assertNoLineBreaks(value, 'header value')
  return isAscii(value) ? value : encodeWords(value)
}

/** Format an address as `email`, `"Name" <email>` or an encoded-word display name. */
export function formatMimeAddress(address: Address): string {
  assertEmail(address.email)
  const name = address.name
  if (name === undefined || name === '') return address.email
  assertNoLineBreaks(name, 'display name')
  if (!isAscii(name)) return `${encodeWords(name)} <${address.email}>`
  const phrase = /^[\w !#$%&'*+/=?^`{|}~-]+$/.test(name)
    ? name
    : `"${name.replaceAll(/["\\]/g, String.raw`\$&`)}"`
  return `${phrase} <${address.email}>`
}

/** Fold a long header onto continuation lines at spaces so no line exceeds 78 characters. */
export function foldHeader(name: string, value: string): string {
  const out: string[] = []
  let line = `${name}:`
  for (const part of value.split(/(?<=[ ,])/)) {
    // Encoded words already carry their own CRLF+space folds; never re-fold inside them.
    const room = part.includes(CRLF) ? 0 : 78 - line.length
    if (line.length > name.length + 1 && part.length > room) {
      out.push(line.trimEnd())
      line = ` ${part.trimStart()}`
      continue
    }
    line += line.endsWith(':') ? ` ${part}` : part
  }
  out.push(line.trimEnd())
  return out.join(CRLF)
}

/** Normalise any line endings to CRLF. */
function toCrlf(text: string): string {
  return text.replaceAll(/\r\n|\r|\n/g, CRLF)
}

/** Quoted-printable encode (RFC 2045) with soft line breaks at 76 characters. */
export function quotedPrintable(text: string): string {
  const lines = toCrlf(text).split(CRLF)
  const out: string[] = []
  for (const line of lines) {
    let current = ''
    const bytes = Buffer.from(line, 'utf8')
    for (let index = 0; index < bytes.length; index += 1) {
      const byte = bytes[index]!
      const last = index === bytes.length - 1
      const trailingSpace = (byte === 0x20 || byte === 0x09) && last
      const literal =
        !trailingSpace &&
        ((byte >= 33 && byte <= 126 && byte !== 61) || byte === 0x20 || byte === 0x09)
      const piece = literal
        ? String.fromCodePoint(byte)
        : `=${byte.toString(16).toUpperCase().padStart(2, '0')}`
      if (current.length + piece.length > 75) {
        out.push(`${current}=`)
        current = ''
      }
      current += piece
    }
    out.push(current)
  }
  return out.join(CRLF)
}

/** Base64 encode with 76-character lines. */
export function base64Lines(data: Uint8Array | string): string {
  const encoded = (
    typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
  ).toString('base64')
  return encoded.replaceAll(/.{1,76}/g, `$&${CRLF}`).slice(0, -CRLF.length)
}

/** A `Content-Disposition` filename parameter: plain, quoted, or RFC 2231 for non-ASCII names. */
function filenameParameter(filename: string): string {
  assertNoLineBreaks(filename, 'attachment filename')
  if (isAscii(filename)) return `filename="${filename.replaceAll(/["\\]/g, String.raw`\$&`)}"`
  return `filename*=UTF-8''${encodeURIComponent(filename).replaceAll(/['()*]/g, (c) => `%${c.codePointAt(0)!.toString(16).toUpperCase()}`)}`
}

const PRIORITY_HEADERS = {
  highest: ['1 (Highest)', 'High'],
  high: ['2 (High)', 'High'],
  normal: ['3 (Normal)', 'Normal'],
  low: ['4 (Low)', 'Low'],
  lowest: ['5 (Lowest)', 'Low'],
} as const

const formatDate = (date: Date): string => date.toUTCString().replace('GMT', '+0000')

/** Headers a message's own `headers` bag may not override (the builder sets them). */
const RESERVED = new Set([
  'from',
  'to',
  'cc',
  'bcc',
  'reply-to',
  'subject',
  'date',
  'message-id',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
  'content-disposition',
])

/** One MIME part: a header block plus an already-encoded body. */
function part(headers: string[], body: string): string {
  return `${headers.join(CRLF)}${CRLF}${CRLF}${body}`
}

function textPart(contentType: 'text/plain' | 'text/html', text: string): string {
  const body = quotedPrintable(text)
  return part(
    [`Content-Type: ${contentType}; charset=utf-8`, 'Content-Transfer-Encoding: quoted-printable'],
    body,
  )
}

function multipart(
  subtype: 'alternative' | 'mixed' | 'related',
  boundary: string,
  parts: string[],
): string {
  const body = [...parts.flatMap((p) => [`--${boundary}`, p]), `--${boundary}--`].join(CRLF)
  return part([`Content-Type: multipart/${subtype}; boundary="${boundary}"`], body)
}

/** Reject a content id that could not be used in a header and a `cid:` address alike. */
export function assertContentId(cid: string): void {
  if (!/^[\w.@+-]+$/.test(cid)) throw new Error(`Invalid content id [${cid}].`)
}

async function attachmentPart(
  attachment: Attachment,
  env: MimeEnvironment,
  inline = false,
): Promise<string> {
  let bytes: Uint8Array | string = attachment.content
  if (attachment.path === true) {
    if (typeof attachment.content !== 'string')
      throw new Error('A path attachment needs a string path.')
    bytes = await env.readFile(attachment.content)
  }
  const type = attachment.contentType ?? contentTypeOf(attachment.filename)
  assertNoLineBreaks(type, 'attachment content type')
  return part(
    [
      `Content-Type: ${type}; ${filenameParameter(attachment.filename).replace('filename', 'name')}`,
      'Content-Transfer-Encoding: base64',
      ...(inline ? [`Content-ID: <${attachment.cid!}>`] : []),
      `Content-Disposition: ${inline ? 'inline' : 'attachment'}; ${filenameParameter(attachment.filename)}`,
    ],
    base64Lines(bytes),
  )
}

/**
 * Assemble the full message text for `message`. Throws on a missing sender, no recipients, an
 * invalid address, or a line break in any header value (header injection).
 */
export async function buildMime(message: EmailMessage, env: MimeEnvironment): Promise<BuiltMime> {
  if (message.from === null)
    throw new Error('A message needs a "from" address to be sent over SMTP.')
  if (message.to.length + message.cc.length + message.bcc.length === 0) {
    throw new Error('A message needs at least one recipient.')
  }
  const domain = message.from.email.slice(message.from.email.lastIndexOf('@') + 1)
  assertEmail(message.from.email)
  const messageId = `<${env.messageId}@${domain}>`
  const list = (addresses: readonly Address[]): string =>
    addresses.map((a) => formatMimeAddress(a)).join(', ')

  const headers: string[] = [
    foldHeader('Date', formatDate(env.now)),
    foldHeader('Message-ID', messageId),
    foldHeader('From', formatMimeAddress(message.from)),
  ]
  if (message.to.length > 0) headers.push(foldHeader('To', list(message.to)))
  if (message.cc.length > 0) headers.push(foldHeader('Cc', list(message.cc)))
  if (message.replyTo.length > 0) headers.push(foldHeader('Reply-To', list(message.replyTo)))
  headers.push(foldHeader('Subject', encodeHeaderText(message.subject ?? '')), 'MIME-Version: 1.0')
  if (message.priority !== undefined) {
    const [xPriority, importance] = PRIORITY_HEADERS[message.priority]
    headers.push(`X-Priority: ${xPriority}`, `Importance: ${importance}`)
  }
  for (const [name, value] of Object.entries(message.headers ?? {})) {
    assertNoLineBreaks(name, 'header name')
    if (!/^[\w-]+$/.test(name)) throw new Error(`Invalid header name [${name}].`)
    if (RESERVED.has(name.toLowerCase())) continue
    headers.push(foldHeader(name, encodeHeaderText(value)))
  }

  for (const tag of message.tags ?? []) headers.push(foldHeader('X-Tag', encodeHeaderText(tag)))
  for (const [key, value] of Object.entries(message.metadata ?? {})) {
    const name = `X-Metadata-${key.replaceAll(/[^\w-]/g, '-')}`
    headers.push(foldHeader(name, encodeHeaderText(String(value))))
  }

  const text = message.text
  const html = message.html
  const inline = html === null ? [] : message.attachments.filter((a) => a.cid !== undefined)
  const attached = message.attachments.filter((a) => !inline.includes(a))
  const htmlPart = async (content: string): Promise<string> => {
    if (inline.length === 0) return textPart('text/html', content)
    for (const { cid } of inline) assertContentId(cid!)
    const images = await Promise.all(inline.map((a) => attachmentPart(a, env, true)))
    return multipart('related', env.boundary(), [textPart('text/html', content), ...images])
  }
  let body: string
  if (text !== null && html !== null) {
    body = multipart('alternative', env.boundary(), [
      textPart('text/plain', text),
      await htmlPart(html),
    ])
  } else if (html === null) {
    body = textPart('text/plain', text ?? '')
  } else {
    body = await htmlPart(html)
  }
  if (attached.length > 0) {
    const attachments = await Promise.all(attached.map((a) => attachmentPart(a, env)))
    body = multipart('mixed', env.boundary(), [body, ...attachments])
  }

  return { raw: `${headers.join(CRLF)}${CRLF}${body}${CRLF}`, messageId }
}

/** Dot-stuff (RFC 5321 §4.5.2): a body line starting with `.` gets a second dot. */
export function dotStuff(raw: string): string {
  return raw.startsWith('.')
    ? `.${raw}`.replaceAll(`${CRLF}.`, `${CRLF}..`)
    : raw.replaceAll(`${CRLF}.`, `${CRLF}..`)
}
