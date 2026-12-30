/**
 * Transports for hosted mail services that speak plain HTTPS: Postmark, Resend, Mailgun and
 * Amazon SES. None needs a client library, only `fetch`, which is injectable for tests.
 *
 * Each one maps an {@link EmailMessage} onto the service's request, throws a {@link MailHttpError}
 * (with `transient` set for network errors, 429 and 5xx so a failover mailer can tell) when the
 * service refuses, and returns the service's message id.
 */

import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { contentTypeOf } from './content-types'
import { assertContentId, assertEmail, buildMime } from './mime'
import { signRequest } from './sigv4'

import type { Address, Attachment, EmailMessage } from './mailable'
import type { SentMessage, Transport } from './transport'

/** A hosted service refused a message, or could not be reached. */
export class MailHttpError extends Error {
  /** The HTTP status, or `null` when the service could not be reached. */
  readonly status: number | null
  /** `true` when trying again (or another mailer) may help: network failure, 429 or 5xx. */
  readonly transient: boolean

  constructor(message: string, status: number | null) {
    super(message)
    this.name = 'MailHttpError'
    this.status = status
    this.transient = status === null || status === 429 || status >= 500
  }
}

/** Options every HTTP transport accepts. */
export interface HttpTransportOptions {
  /** The `fetch` to use. Defaults to the global one. */
  fetch?: typeof fetch
  /** Milliseconds to wait for a reply. Defaults to `30000`. */
  timeout?: number
  /** Reads the bytes of path attachments. Defaults to `node:fs/promises` `readFile`. */
  readFile?: (path: string) => Promise<Uint8Array>
  /** Current time in epoch milliseconds (used for SES signing). */
  now?: () => number
}

interface Prepared {
  from: Address
  files: { filename: string; contentType: string; base64: string; cid?: string }[]
}

const addressText = (a: Address): string =>
  a.name === undefined || a.name === ''
    ? a.email
    : `"${a.name.replaceAll(/["\\]/g, String.raw`\$&`)}" <${a.email}>`

/** Shared plumbing: validation, attachment bytes, the HTTP call and error mapping. */
abstract class HttpTransport implements Transport {
  protected readonly fetcher: typeof fetch
  protected readonly timeout: number
  protected readonly readBytes: (path: string) => Promise<Uint8Array>
  protected readonly now: () => number

  constructor(options: HttpTransportOptions = {}) {
    this.fetcher = options.fetch ?? fetch
    this.timeout = options.timeout ?? 30_000
    this.readBytes = options.readFile ?? ((path) => readFile(path))
    this.now = options.now ?? Date.now
  }

  abstract send(message: EmailMessage): Promise<SentMessage>

  protected async prepare(message: EmailMessage): Promise<Prepared> {
    if (message.from === null) throw new Error('A message needs a "from" address to be sent.')
    if (message.to.length + message.cc.length + message.bcc.length === 0) {
      throw new Error('A message needs at least one recipient.')
    }
    for (const a of [
      message.from,
      ...message.to,
      ...message.cc,
      ...message.bcc,
      ...message.replyTo,
    ]) {
      assertEmail(a.email)
    }
    const files = await Promise.all(message.attachments.map((attachment) => this.file(attachment)))
    return { from: message.from, files }
  }

  private async file(attachment: Attachment): Promise<Prepared['files'][number]> {
    if (attachment.cid !== undefined) assertContentId(attachment.cid)
    let bytes: Uint8Array | string = attachment.content
    if (attachment.path === true) {
      if (typeof attachment.content !== 'string')
        throw new Error('A path attachment needs a string path.')
      bytes = await this.readBytes(attachment.content)
    }
    return {
      filename: attachment.filename,
      contentType: attachment.contentType ?? contentTypeOf(attachment.filename),
      ...(attachment.cid === undefined ? {} : { cid: attachment.cid }),
      base64: Buffer.from(bytes).toString('base64'),
    }
  }

  /** Call the service and return the parsed JSON reply, mapping failures to {@link MailHttpError}. */
  protected async call(
    url: string,
    init: RequestInit,
    describe: (body: unknown, text: string) => string,
  ): Promise<Record<string, unknown>> {
    let response: Response
    try {
      response = await this.fetcher(url, { ...init, signal: AbortSignal.timeout(this.timeout) })
    } catch (error) {
      throw new MailHttpError(
        `Could not reach ${new URL(url).host}: ${error instanceof Error ? error.message : 'unknown error'}`,
        null,
      )
    }
    const text = await response.text()
    let body: unknown = {}
    try {
      body = text === '' ? {} : JSON.parse(text)
    } catch {
      // not JSON
    }
    if (!response.ok) {
      throw new MailHttpError(
        `${new URL(url).host} answered ${String(response.status)}: ${describe(body, text)}`,
        response.status,
      )
    }
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  }
}

const field = (body: unknown, name: string): string | undefined => {
  const value =
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined
}

/** The message without tags and metadata, for a service that takes those next to it. */
function withoutTags(message: EmailMessage): EmailMessage {
  const { tags: _tags, metadata: _metadata, ...rest } = message
  return rest
}

const excerpt = (text: string): string => text.slice(0, 200)

/** Options for {@link PostmarkTransport}. */
export interface PostmarkOptions extends HttpTransportOptions {
  /** The server API token. */
  token: string
  /** The message stream to send through. Defaults to Postmark's transactional stream. */
  messageStreamId?: string
  /** Override the API endpoint. */
  endpoint?: string
}

/** Sends through Postmark's email API. Postmark accepts one tag per message (the first is used). */
export class PostmarkTransport extends HttpTransport {
  constructor(private readonly options: PostmarkOptions) {
    super(options)
  }

  async send(message: EmailMessage): Promise<SentMessage> {
    const { from, files } = await this.prepare(message)
    const body: Record<string, unknown> = {
      From: addressText(from),
      To: message.to.map((a) => addressText(a)).join(', '),
      Subject: message.subject ?? '',
      ...(message.cc.length > 0 ? { Cc: message.cc.map((a) => addressText(a)).join(', ') } : {}),
      ...(message.bcc.length > 0 ? { Bcc: message.bcc.map((a) => addressText(a)).join(', ') } : {}),
      ...(message.replyTo.length > 0
        ? { ReplyTo: message.replyTo.map((a) => addressText(a)).join(', ') }
        : {}),
      ...(message.text === null ? {} : { TextBody: message.text }),
      ...(message.html === null ? {} : { HtmlBody: message.html }),
      ...(message.tags !== undefined && message.tags.length > 0 ? { Tag: message.tags[0] } : {}),
      ...(message.metadata === undefined
        ? {}
        : {
            Metadata: Object.fromEntries(
              Object.entries(message.metadata).map(([k, v]) => [k, String(v)]),
            ),
          }),
      ...(this.options.messageStreamId === undefined
        ? {}
        : { MessageStream: this.options.messageStreamId }),
      Headers: Object.entries(message.headers ?? {}).map(([Name, Value]) => ({ Name, Value })),
      Attachments: files.map((f) => ({
        Name: f.filename,
        Content: f.base64,
        ContentType: f.contentType,
        ...(f.cid === undefined ? {} : { ContentID: `cid:${f.cid}` }),
      })),
    }
    const reply = await this.call(
      this.options.endpoint ?? 'https://api.postmarkapp.com/email',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Postmark-Server-Token': this.options.token,
        },
        body: JSON.stringify(body),
      },
      (b, t) => field(b, 'Message') ?? excerpt(t),
    )
    return { id: field(reply, 'MessageID') ?? randomUUID(), message }
  }
}

/** Options for {@link ResendTransport}. */
export interface ResendOptions extends HttpTransportOptions {
  /** The API key. */
  key: string
  /** Override the API endpoint. */
  endpoint?: string
}

/**
 * Sends through Resend. Resend's tags are name/value pairs, so each tag is sent as `name: <tag>,
 * value: "true"` and each metadata entry as `name: <key>, value: <value>` (Resend only allows
 * letters, digits, `_` and `-` in them).
 */
export class ResendTransport extends HttpTransport {
  constructor(private readonly options: ResendOptions) {
    super(options)
  }

  async send(message: EmailMessage): Promise<SentMessage> {
    const { from, files } = await this.prepare(message)
    const tags = [
      ...(message.tags ?? []).map((name) => ({ name, value: 'true' })),
      ...Object.entries(message.metadata ?? {}).map(([name, value]) => ({
        name,
        value: String(value),
      })),
    ]
    const body: Record<string, unknown> = {
      from: addressText(from),
      to: message.to.map((a) => addressText(a)),
      subject: message.subject ?? '',
      ...(message.cc.length > 0 ? { cc: message.cc.map((a) => addressText(a)) } : {}),
      ...(message.bcc.length > 0 ? { bcc: message.bcc.map((a) => addressText(a)) } : {}),
      ...(message.replyTo.length > 0
        ? { reply_to: message.replyTo.map((a) => addressText(a)) }
        : {}),
      ...(message.text === null ? {} : { text: message.text }),
      ...(message.html === null ? {} : { html: message.html }),
      ...(message.headers === undefined || Object.keys(message.headers).length === 0
        ? {}
        : { headers: message.headers }),
      ...(files.length > 0
        ? {
            attachments: files.map((f) => ({
              filename: f.filename,
              content: f.base64,
              content_type: f.contentType,
              ...(f.cid === undefined ? {} : { content_id: f.cid }),
            })),
          }
        : {}),
      ...(tags.length > 0 ? { tags } : {}),
    }
    const reply = await this.call(
      this.options.endpoint ?? 'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.options.key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      (b, t) => field(b, 'message') ?? excerpt(t),
    )
    return { id: field(reply, 'id') ?? randomUUID(), message }
  }
}

/** Options for {@link MailgunTransport}. */
export interface MailgunOptions extends HttpTransportOptions {
  /** The sending domain. */
  domain: string
  /** The private API key. */
  secret: string
  /** API host. Defaults to `api.mailgun.net`; EU accounts use `api.eu.mailgun.net`. */
  endpoint?: string
  /** `https` (default) or `http`. */
  scheme?: 'http' | 'https'
}

/**
 * Sends through Mailgun's MIME endpoint, so the message arrives exactly as built (attachments,
 * custom headers and all). Tags go as `o:tag` and metadata as `v:<key>` variables.
 */
export class MailgunTransport extends HttpTransport {
  constructor(private readonly options: MailgunOptions) {
    super(options)
  }

  async send(message: EmailMessage): Promise<SentMessage> {
    await this.prepare(message)
    const { raw } = await buildMime(withoutTags(message), {
      now: new Date(this.now()),
      messageId: randomUUID(),
      boundary: () => `plinth-${randomUUID()}`,
      readFile: this.readBytes,
    })
    const form = new FormData()
    for (const a of [...message.to, ...message.cc, ...message.bcc]) form.append('to', a.email)
    form.append('message', new Blob([raw], { type: 'message/rfc822' }), 'message.mime')
    for (const tag of message.tags ?? []) form.append('o:tag', tag)
    for (const [key, value] of Object.entries(message.metadata ?? {}))
      form.append(`v:${key}`, String(value))
    const scheme = this.options.scheme ?? 'https'
    const host = this.options.endpoint ?? 'api.mailgun.net'
    const reply = await this.call(
      `${scheme}://${host}/v3/${encodeURIComponent(this.options.domain)}/messages.mime`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`api:${this.options.secret}`).toString('base64')}`,
        },
        body: form,
      },
      (b, t) => field(b, 'message') ?? excerpt(t),
    )
    return { id: field(reply, 'id') ?? randomUUID(), message }
  }
}

/** Options for {@link SesTransport}. */
export interface SesOptions extends HttpTransportOptions {
  /** AWS access key id. */
  key: string
  /** AWS secret access key. */
  secret: string
  /** Session token, for temporary credentials. */
  token?: string
  /** AWS region. Defaults to `us-east-1`. */
  region?: string
  /** Override the endpoint (LocalStack, a VPC endpoint). */
  endpoint?: string
  /** Extra fields merged into the SES v2 `SendEmail` request (`ConfigurationSetName`, `EmailTags`, ...). */
  options?: Record<string, unknown>
}

/**
 * Sends through the Amazon SES v2 API as a raw message, signed with AWS Signature V4. Message tags
 * (and metadata) become SES `EmailTags`. A `X-Ses-Tenant-Name` header becomes the request's
 * `TenantName`, and `X-Ses-List-Management-Options` (`contactListName=...;topicName=...`) its
 * `ListManagementOptions`; both are removed from the message itself.
 */
export class SesTransport extends HttpTransport {
  constructor(private readonly options: SesOptions) {
    super(options)
  }

  async send(message: EmailMessage): Promise<SentMessage> {
    await this.prepare(message)
    const sesHeaders = new Set(['x-ses-tenant-name', 'x-ses-list-management-options'])
    const headers = message.headers ?? {}
    const find = (name: string): string | undefined =>
      Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1]
    const clean = Object.fromEntries(
      Object.entries(headers).filter(([k]) => !sesHeaders.has(k.toLowerCase())),
    )
    const { raw } = await buildMime(
      { ...withoutTags(message), headers: clean },
      {
        now: new Date(this.now()),
        messageId: randomUUID(),
        boundary: () => `plinth-${randomUUID()}`,
        readFile: this.readBytes,
      },
    )
    const tags = [
      ...(message.tags ?? []).map((Name) => ({ Name, Value: 'true' })),
      ...Object.entries(message.metadata ?? {}).map(([Name, Value]) => ({
        Name,
        Value: String(Value),
      })),
    ]
    const list = find('x-ses-list-management-options')
    const listOptions =
      list === undefined
        ? undefined
        : Object.fromEntries(
            list.split(';').map((pair) => pair.split('=').map((s) => s.trim()) as [string, string]),
          )
    const tenant = find('x-ses-tenant-name')
    const body = JSON.stringify({
      FromEmailAddress: addressText(message.from!),
      Destination: {
        ToAddresses: message.to.map((a) => a.email),
        ...(message.cc.length > 0 ? { CcAddresses: message.cc.map((a) => a.email) } : {}),
        ...(message.bcc.length > 0 ? { BccAddresses: message.bcc.map((a) => a.email) } : {}),
      },
      Content: { Raw: { Data: Buffer.from(raw).toString('base64') } },
      ...(tags.length > 0 ? { EmailTags: tags } : {}),
      ...(tenant === undefined ? {} : { TenantName: tenant }),
      ...(listOptions === undefined
        ? {}
        : {
            ListManagementOptions: {
              ContactListName: listOptions['contactListName'],
              TopicName: listOptions['topicName'],
            },
          }),
      ...this.options.options,
    })
    const region = this.options.region ?? 'us-east-1'
    const url = new URL(
      this.options.endpoint ?? `https://email.${region}.amazonaws.com/v2/email/outbound-emails`,
    )
    const signed = signRequest({
      url,
      service: 'ses',
      region,
      key: this.options.key,
      secret: this.options.secret,
      ...(this.options.token === undefined ? {} : { token: this.options.token }),
      headers: { 'content-type': 'application/json' },
      body,
      now: this.now(),
    })
    const { host: _host, 'content-length': _length, ...sendHeaders } = signed
    const reply = await this.call(
      url.href,
      { method: 'POST', headers: sendHeaders, body },
      (b, t) => field(b, 'message') ?? field(b, 'Message') ?? excerpt(t),
    )
    return { id: field(reply, 'MessageId') ?? randomUUID(), message }
  }
}
