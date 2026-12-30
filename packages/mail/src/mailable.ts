/**
 * Mailables. A {@link Mailable} is a
 * self-describing email: subclasses override {@link Mailable.build} to configure themselves with
 * the fluent setters (`to`, `cc`, `subject`, `html`, …), and {@link Mailable.toMessage} flattens
 * the accumulated state into a normalized {@link EmailMessage} a transport can send.
 *
 * Nothing here performs I/O or reads the wall clock - a `Mailable` is pure data plus a `build`
 * hook, so it is trivially deterministic in tests. Even {@link Mailable.attach} keeps things
 * in-memory: a path-based attach stores the path string rather than reading the file, leaving the
 * actual read to a real transport.
 */

import { markdownLines, renderMarkdown } from './markdown'

import type { Content, Envelope } from './mailables'

/**
 * A single recipient/sender. `name` is the
 * optional display name shown alongside the address.
 */
export interface Address {
  /** The email address, e.g. `taylor@example.com`. */
  email: string
  /** Optional display name, e.g. `Taylor Otwell`. */
  name?: string
  /** The recipient's language. {@link Mailable.to} uses it when the mailable has none yet. */
  locale?: string
}

/**
 * A file attached to a message. `content` is the raw body
 * (text or bytes); `contentType` is an optional MIME hint a transport may honour.
 */
export interface Attachment {
  /** The name the attachment is presented under, e.g. `invoice.pdf`. */
  filename: string
  /** The attachment body - a string or raw bytes. For a path-based attach, the path itself. */
  content: string | Uint8Array
  /** Optional MIME type, e.g. `application/pdf`. */
  contentType?: string
  /** `true` when {@link Attachment.content} is a filesystem path a transport should read later. */
  path?: boolean
  /** `true` when {@link Attachment.content} is a URL the {@link Mailer} fetches at send time. */
  url?: boolean
  /** Shows the file inside the HTML body, as `<img src="cid:…">`, instead of listing it. */
  cid?: string
  /** Reads the content when the message is sent or queued. Set by {@link Attachment.fromStorage}. */
  read?: () => Promise<Uint8Array>
}

/** Something that can be attached directly, such as a model with a file. */
export interface Attachable {
  /** The file to attach. */
  toMailAttachment(): Attachment
}

/** The part of a storage disk {@link Attachment.fromStorage} uses. */
export interface AttachmentDisk {
  readStream(path: string): Promise<AsyncIterable<Uint8Array | string>>
}

/** The static factory surface merged onto the `Attachment` name - see the {@link Attachment} const. */
export interface AttachmentFactories {
  /** Build a path-based attachment. */
  fromPath(path: string, options?: AttachmentOptions): Attachment
  /** Build an in-memory attachment. */
  fromData(content: string | Uint8Array, name: string, options?: AttachmentOptions): Attachment
  /** Build a URL-backed attachment fetched at send time. */
  fromUrl(url: string, options?: AttachmentOptions): Attachment
  /** Attach a file from a storage disk. */
  fromStorage(disk: AttachmentDisk, path: string, options?: AttachmentOptions): Attachment
}

/**
 * The `Attachment` factories - the `Attachment::fromPath`/`fromData`/`fromUrl` static
 * constructors, merged onto the {@link Attachment} interface name so `Attachment.fromUrl(...)`
 * reads exactly. `fromUrl` performs **no I/O here**: it records the URL with a
 * `url: true` marker, and the {@link Mailer} resolves it with the global `fetch` when the message
 * is actually sent - so building a mailable stays pure and deterministic.
 */
export const Attachment: AttachmentFactories = {
  fromPath(path: string, options: AttachmentOptions = {}): Attachment {
    return {
      filename: options.as ?? basename(path),
      content: path,
      path: true,
      ...extras(options),
    }
  },

  fromData(
    content: string | Uint8Array,
    name: string,
    options: AttachmentOptions = {},
  ): Attachment {
    return { filename: options.as ?? name, content, ...extras(options) }
  },

  fromUrl(url: string, options: AttachmentOptions = {}): Attachment {
    return {
      filename: options.as ?? basename(urlFilename(url)),
      content: url,
      url: true,
      ...extras(options),
    }
  },

  fromStorage(disk: AttachmentDisk, path: string, options: AttachmentOptions = {}): Attachment {
    return {
      filename: options.as ?? basename(path),
      content: path,
      read: async () => {
        const chunks: Uint8Array[] = []
        for await (const chunk of await disk.readStream(path)) chunks.push(Buffer.from(chunk))
        return new Uint8Array(Buffer.concat(chunks))
      },
      ...extras(options),
    }
  },
}

/** Derive the path portion of a URL for filename purposes, tolerating non-URL strings. */
function urlFilename(url: string): string {
  try {
    const path = new URL(url).pathname
    return path === '' || path === '/' ? 'attachment' : path
  } catch {
    return url
  }
}

/**
 * Options for {@link Mailable.attach}/{@link Mailable.attachData} - the attachment options
 * array (`['as' => ..., 'mime' => ...]`) equivalent. `as` overrides the presented filename; `mime`
 * sets the content type.
 */
export interface AttachmentOptions {
  /** The name to present the attachment under, overriding any derived filename. The `as` key. */
  as?: string
  /** The MIME type to tag the attachment with, e.g. `application/pdf`. The `mime` key. */
  mime?: string
  /** Show the file inside the HTML body, where `cid:` and this name is its address. */
  cid?: string
}

/** Derive a filename from a path by taking the segment after the final `/` or `\`. */
function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  const slash = normalized.lastIndexOf('/')
  return slash === -1 ? normalized : normalized.slice(slash + 1)
}

/** The content type and content id an {@link AttachmentOptions} asks for. */
function extras(options: AttachmentOptions): Pick<Attachment, 'contentType' | 'cid'> {
  return {
    ...(options.mime === undefined ? {} : { contentType: options.mime }),
    ...(options.cid === undefined ? {} : { cid: options.cid }),
  }
}

/** The importance level of a message. */
export type Priority = 'highest' | 'high' | 'normal' | 'low' | 'lowest'

/** A bag of view "props" passed to a templated body - the `Mailable::with()` data array. */
export type ViewData = Record<string, unknown>

/** A bag of message metadata - the `Mailable::metadata()` key/value pairs. */
export type Metadata = Record<string, string | number>

/**
 * The resolved, transport-ready message.
 * Every recipient list is concrete (never `undefined`); a {@link Mailable} produces one of these
 * via {@link Mailable.toMessage}.
 *
 * The fields below {@link EmailMessage.attachments} are optional and present **only when set** on the
 * mailable, so a message with no tags/metadata/priority/view stays the same nine-key shape it always
 * was.
 */
export interface EmailMessage {
  /** The sender, or `null` when the mailer's global "from" should be applied later. */
  from: Address | null
  /** Primary recipients. */
  to: Address[]
  /** Carbon-copy recipients. */
  cc: Address[]
  /** Blind-carbon-copy recipients. */
  bcc: Address[]
  /** Reply-to addresses. */
  replyTo: Address[]
  /** The subject line, or `null` when none was set. */
  subject: string | null
  /** The plain-text body, or `null`. */
  text: string | null
  /** The HTML body, or `null`. */
  html: string | null
  /** Files attached to the message. */
  attachments: Attachment[]
  /** The template of the HTML body, set by {@link Mailable.view}. The {@link Mailer} renders it. */
  view?: string
  /** The template of the plain-text body, set by {@link Mailable.textView}. */
  textView?: string
  /** The Markdown lines set by {@link Mailable.markdown}, for a mailer with a theme or layout. */
  markdown?: string[]
  /** The language set by {@link Mailable.locale}. */
  locale?: string
  /** The view "props" accumulated by {@link Mailable.with}, when any were set. */
  viewData?: ViewData
  /** The tags set by {@link Mailable.tag}, when any were added. */
  tags?: string[]
  /** The metadata set by {@link Mailable.metadata}, when any were added. */
  metadata?: Metadata
  /** The importance level set by {@link Mailable.priority}, when one was given. */
  priority?: Priority
  /**
   * Extra message headers: the ones set by {@link Mailable.header}, and the `X-To`/`X-Cc`/`X-Bcc`
   * headers the {@link Mailer} adds when it sends every message to one address.
   */
  headers?: Record<string, string>
}

/** Anything acceptable where a recipient is expected: a string email, an {@link Address}, or a list. */
export type Recipients = string | Address | readonly (string | Address)[]

/** Normalize a single string/{@link Address} into an {@link Address}. */
function toAddress(addr: string | Address): Address {
  if (typeof addr === 'string') return { email: addr }
  const { locale: _locale, ...address } = addr
  return address
}

/** The language of the first recipient that names one, or `null`. */
function localeOf(recipients: Recipients): string | null {
  const list = Array.isArray(recipients)
    ? (recipients as readonly (string | Address)[])
    : [recipients]
  for (const each of list)
    if (typeof each === 'object' && 'locale' in each) return each.locale ?? null
  return null
}

/** Normalize one-or-many recipients into a flat {@link Address} list. */
function toAddresses(recipients: Recipients): Address[] {
  if (Array.isArray(recipients)) {
    return (recipients as readonly (string | Address)[]).map((addr) => toAddress(addr))
  }
  return [toAddress(recipients as string | Address)]
}

/**
 * The base mailable. Use it two ways:
 *
 * 1. **Fluent**: `new Mailable().to('a@b.com').subject('Hi').text('Hello')`.
 * 2. **Subclass**: override {@link Mailable.build} to configure the instance; the {@link Mailer}
 *    invokes `build()` before sending. Constructor arguments become the email's "props".
 *
 * The fluent setters mutate and return `this`, so chains read top-to-bottom.
 */
export class Mailable {
  /** The sender for this message, or `null` to defer to the mailer's global "from". */
  protected _from: Address | null = null
  /** Accumulated primary recipients. */
  protected _to: Address[] = []
  /** Accumulated carbon-copy recipients. */
  protected _cc: Address[] = []
  /** Accumulated blind-carbon-copy recipients. */
  protected _bcc: Address[] = []
  /** Accumulated reply-to addresses. */
  protected _replyTo: Address[] = []
  /** The subject line, or `null`. */
  protected _subject: string | null = null
  /** The plain-text body, or `null`. */
  protected _text: string | null = null
  /** The HTML body, or `null`. */
  protected _html: string | null = null
  /** Accumulated attachments. */
  protected _attachments: Attachment[] = []
  /** The template name set by {@link Mailable.view}, or `null`. */
  protected _view: string | null = null
  /** The template name set by {@link Mailable.textView}, or `null`. */
  protected _textView: string | null = null
  /** The lines set by {@link Mailable.markdown}, or `null`. */
  protected _markdown: string[] | null = null
  /** The language set by {@link Mailable.locale}, or `null`. */
  protected _locale: string | null = null
  private _queue: string | null = null
  /** Headers set by {@link Mailable.header}. */
  protected _headers: Record<string, string> = {}
  /** Accumulated view "props" set by {@link Mailable.with}. */
  protected _viewData: ViewData = {}
  /** Accumulated tags set by {@link Mailable.tag}. */
  protected _tags: string[] = []
  /** Accumulated metadata set by {@link Mailable.metadata}. */
  protected _metadata: Metadata = {}
  /** The importance level set by {@link Mailable.priority}, or `null`. */
  protected _priority: Priority | null = null
  /** Whether {@link Mailable.prepareForDelivery} already ran, so hydration happens exactly once. */
  private prepared = false

  /**
   * Configure the message. Subclasses override this
   * to call the fluent setters; the {@link Mailer} invokes it once before {@link Mailable.toMessage}.
   * The base implementation is a no-op so fluent usage works without subclassing.
   */
  build(): void {
    /* no-op: overridden by subclasses */
  }

  /**
   * The message's envelope, in the modern declarative style. Override to return an {@link Envelope}; it is read once at send time (see
   * {@link Mailable.prepareForDelivery}) and fed into the fluent internals. Explicit fluent calls
   * win over envelope values: recipients/tags accumulate, while scalar fields (`from`, `subject`,
   * metadata keys) apply only where nothing was set fluently. The base returns `null` (no envelope).
   */
  envelope(): Envelope | null {
    return null
  }

  /**
   * The message's content, in the modern declarative style. Override to return a {@link Content}; it is read once at send time and fed into
   * the fluent internals, with explicit fluent calls taking precedence (each body field applies
   * only when unset, and `with` props merge under existing ones). The base returns `null`.
   */
  content(): Content | null {
    return null
  }

  /**
   * The message's attachments, in the modern declarative style. Override to return a list of {@link Attachment}s (built
   * by hand or via the `Attachment.fromPath`/`fromData`/`fromUrl` factories); they are appended to
   * any fluently attached files at send time. The base returns an empty list.
   */
  attachments(): (Attachment | Attachable)[] {
    return []
  }

  /**
   * Change the finished message just before it is sent or queued. Override it for what the other
   * methods do not cover. The bodies are rendered by then.
   */
  customize(_message: EmailMessage): void {
    /* no-op: overridden by subclasses */
  }

  /** The queue chosen with {@link Mailable.onQueue}, or `null` for the default one. */
  get queueName(): string | null {
    return this._queue
  }

  /** The language of this message, or `null`. Read it in `build()` to translate the subject. */
  get language(): string | null {
    return this._locale
  }

  /**
   * Run the full authoring lifecycle exactly once: invoke {@link Mailable.build}, then hydrate the
   * declarative {@link Mailable.envelope}/{@link Mailable.content}/{@link Mailable.attachments}
   * hooks into the fluent internals.
   * Idempotent: a second call is a no-op, so sending or asserting on the same instance twice never
   * duplicates recipients or attachments. Called by the {@link Mailer} (and the instance
   * assertions) before {@link Mailable.toMessage}.
   */
  prepareForDelivery(): void {
    if (this.prepared) return
    this.prepared = true
    this.build()
    this.applyEnvelope(this.envelope())
    this.applyContent(this.content())
    this.attachMany(this.attachments())
  }

  /** Hydrate `envelope` into the fluent state - lists append; scalars fill only unset fields. */
  private applyEnvelope(envelope: Envelope | null): void {
    if (envelope === null) return
    if (this._from === null && envelope.from !== null) this._from = { ...envelope.from }
    this._to.push(...envelope.to.map((a) => ({ ...a })))
    this._cc.push(...envelope.cc.map((a) => ({ ...a })))
    this._bcc.push(...envelope.bcc.map((a) => ({ ...a })))
    this._replyTo.push(...envelope.replyTo.map((a) => ({ ...a })))
    if (this._subject === null && envelope.subject !== null) this._subject = envelope.subject
    this._tags.push(...envelope.tags)
    for (const [key, value] of Object.entries(envelope.metadata)) {
      if (!Object.hasOwn(this._metadata, key)) this._metadata[key] = value
    }
    for (const [name, value] of Object.entries(envelope.headers)) {
      if (!Object.hasOwn(this._headers, name)) this._headers[name] = value
    }
  }

  /** Hydrate `content` into the fluent state - each body field applies only where unset. */
  private applyContent(content: Content | null): void {
    if (content === null) return
    const empty = this._html === null && this._view === null
    if (content.markdown !== null && empty && this._text === null) this.markdown(content.markdown)
    else if (content.html !== null && empty) this._html = content.html
    else if (content.view !== null && empty) this._view = content.view
    if (content.text !== null && this._text === null) this._text = content.text
    if (content.textView !== null && this._text === null) this._textView ??= content.textView
    for (const [key, value] of Object.entries(content.with)) {
      if (!Object.hasOwn(this._viewData, key)) this._viewData[key] = value
    }
  }

  /** Set the sender. */
  from(addr: string | Address): this {
    this._from = toAddress(addr)
    return this
  }

  /** Append one or more primary recipients. */
  to(recipients: Recipients): this {
    this._locale ??= localeOf(recipients)
    this._to.push(...toAddresses(recipients))
    return this
  }

  /** Append one or more carbon-copy recipients. */
  cc(recipients: Recipients): this {
    this._cc.push(...toAddresses(recipients))
    return this
  }

  /** Append one or more blind-carbon-copy recipients. */
  bcc(recipients: Recipients): this {
    this._bcc.push(...toAddresses(recipients))
    return this
  }

  /** Append one or more reply-to addresses. */
  replyTo(recipients: Recipients): this {
    this._replyTo.push(...toAddresses(recipients))
    return this
  }

  /** Set the subject line. */
  subject(subject: string): this {
    this._subject = subject
    return this
  }

  /** Set the plain-text body. */
  text(body: string): this {
    this._textView = null
    this._text = body
    return this
  }

  /** Set the HTML body. */
  html(body: string): this {
    this._markdown = null
    this._view = null
    this._html = body
    return this
  }

  /** Attach a file built with {@link Attachment}, or anything {@link Attachable}. */
  attach(attachment: Attachment | Attachable): this
  /**
   * Attach a file by path. It is read when the message is sent. `options.as` overrides the filename
   * (the last part of the path by default) and `options.mime` the content type.
   */
  attach(path: string, options?: AttachmentOptions): this
  attach(file: Attachment | Attachable | string, options: AttachmentOptions = {}): this {
    if (typeof file === 'string') this._attachments.push(Attachment.fromPath(file, options))
    else
      this._attachments.push({ ...('toMailAttachment' in file ? file.toMailAttachment() : file) })
    return this
  }

  /** Attach data from memory. `options.as` overrides `name`; `options.mime` sets the content type. */
  attachData(content: string | Uint8Array, name: string, options: AttachmentOptions = {}): this {
    return this.attach(Attachment.fromData(content, name, options))
  }

  /** Attach several files. Each is copied, so changing the list later has no effect. */
  attachMany(attachments: readonly (Attachment | Attachable)[]): this {
    for (const attachment of attachments) this.attach(attachment)
    return this
  }

  /**
   * Show an image inside the HTML body. `file` is a path or an attachment, and the body refers to it
   * as `cid:` and `cid`: `embed('logo.png', 'logo')` goes with `<img src="cid:logo">`.
   */
  embed(file: string | Attachment | Attachable, cid: string): this {
    if (typeof file === 'string') return this.attach(file, { cid })
    const attachment = 'toMailAttachment' in file ? file.toMailAttachment() : file
    return this.attach({ ...attachment, cid })
  }

  /** Set a message header, such as `X-Campaign` or `References`. */
  header(name: string, value: string): this {
    this._headers[name] = value
    return this
  }

  /** Choose the queue the message waits on when it is queued. A class can call this in `build()`. */
  onQueue(name: string): this {
    this._queue = name
    return this
  }

  /** Set the language of the message: views receive it as `locale`, and `build()` as `language`. */
  locale(locale: string): this {
    this._locale = locale
    return this
  }

  /**
   * Write the message in Markdown, as a string or a list of lines. It becomes both the HTML and the
   * plain-text body. See {@link renderMarkdown} for what it supports.
   */
  markdown(source: string | readonly string[]): this {
    const lines = markdownLines(source)
    const { html, text } = renderMarkdown(lines)
    this.html(html).text(text)
    this._markdown = lines
    return this
  }

  /** Bind a single view "prop" under `key` - the `Mailable::with($key, $value)` form. */
  with(key: string, value: unknown): this
  /** Merge a bag of view "props" - the `Mailable::with($array)` form. */
  with(values: ViewData): this
  with(keyOrValues: string | ViewData, value?: unknown): this {
    if (typeof keyOrValues === 'string') {
      this._viewData[keyOrValues] = value
      return this
    }
    Object.assign(this._viewData, keyOrValues)
    return this
  }

  /**
   * Use the view `template` as the HTML body, with `data` added to what {@link Mailable.with} set. The
   * {@link Mailer} renders it with its `views` option.
   */
  view(template: string, data?: ViewData): this {
    this._html = null
    this._markdown = null
    this._view = template
    if (data !== undefined) Object.assign(this._viewData, data)
    return this
  }

  /** Use the view `template` as the plain-text body. It receives the same data as the HTML view. */
  textView(template: string): this {
    this._text = null
    this._textView = template
    return this
  }

  /** Append a tag. Tags accumulate in order. */
  tag(name: string): this {
    this._tags.push(name)
    return this
  }

  /** Set a metadata pair under `key`. */
  metadata(key: string, value: string | number): this {
    this._metadata[key] = value
    return this
  }

  /** Set the importance level. */
  priority(level: Priority): this {
    this._priority = level
    return this
  }

  /**
   * Flatten the accumulated state into a transport-ready {@link EmailMessage}. Returns fresh
   * copies of every list so the message is a stable snapshot, independent of later mutation.
   *
   */
  toMessage(): EmailMessage {
    const message: EmailMessage = {
      from: this._from ? { ...this._from } : null,
      to: this._to.map((a) => ({ ...a })),
      cc: this._cc.map((a) => ({ ...a })),
      bcc: this._bcc.map((a) => ({ ...a })),
      replyTo: this._replyTo.map((a) => ({ ...a })),
      subject: this._subject,
      text: this._text,
      html: this._html,
      attachments: this._attachments.map((a) => ({ ...a })),
    }
    if (this._view !== null) message.view = this._view
    if (this._textView !== null) message.textView = this._textView
    if (this._markdown !== null) message.markdown = [...this._markdown]
    if (this._locale !== null) message.locale = this._locale
    if (Object.keys(this._headers).length > 0) message.headers = { ...this._headers }
    if (Object.keys(this._viewData).length > 0) message.viewData = { ...this._viewData }
    if (this._tags.length > 0) message.tags = [...this._tags]
    if (Object.keys(this._metadata).length > 0) message.metadata = { ...this._metadata }
    if (this._priority !== null) message.priority = this._priority
    return message
  }

  /**
   * Run the authoring lifecycle and return the composed {@link EmailMessage}. Unlike {@link Mailable.toMessage} (a raw snapshot of
   * current state), `render()` first runs {@link Mailable.prepareForDelivery} (the `build()` hook
   * plus the declarative `envelope()`/`content()`/`attachments()` hooks, once), so a subclass's
   * configuration is applied. A view, theme or layout belongs to the mailer: use
   * {@link Mailer.render} to see the message with those applied.
   */
  render(): EmailMessage {
    this.prepareForDelivery()
    return this.toMessage()
  }

  /**
   * Assert the built message has `expected` among its primary recipients. A string matches by email; an {@link Address} with a
   * `name` must match both. Runs the authoring lifecycle first, then throws a descriptive
   * {@link Error} when the recipient is missing. Returns `this` so assertions chain.
   */
  assertHasTo(expected: string | Address): this {
    return this.assertHasRecipient('to', this._to, expected)
  }

  /** Assert `expected` is among the carbon-copy recipients - `assertHasCc()`. See {@link Mailable.assertHasTo}. */
  assertHasCc(expected: string | Address): this {
    return this.assertHasRecipient('cc', this._cc, expected)
  }

  /** Assert `expected` is among the blind-carbon-copy recipients - `assertHasBcc()`. See {@link Mailable.assertHasTo}. */
  assertHasBcc(expected: string | Address): this {
    return this.assertHasRecipient('bcc', this._bcc, expected)
  }

  /**
   * Assert the built message's subject is exactly `subject`. Throws a descriptive {@link Error} on mismatch.
   */
  assertHasSubject(subject: string): this {
    this.prepareForDelivery()
    if (this._subject !== subject) {
      const actual = this._subject === null ? 'no subject' : `subject [${this._subject}]`
      throw new Error(
        `Expected mailable [${this.constructor.name}] to have subject [${subject}], but it has ${actual}.`,
      )
    }
    return this
  }

  /** Assert the message is from `expected`, which matches as in {@link Mailable.assertHasTo}. */
  assertFrom(expected: string | Address): this {
    this.prepareForDelivery()
    return this.assertHasRecipient('from', this._from === null ? [] : [this._from], expected)
  }

  /** Assert `expected` is among the reply-to addresses. */
  assertHasReplyTo(expected: string | Address): this {
    return this.assertHasRecipient('replyTo', this._replyTo, expected)
  }

  /** Assert a file is attached under `filename`. */
  assertHasAttachment(filename: string): this {
    this.prepareForDelivery()
    const names = this._attachments.map((attachment) => attachment.filename)
    return this.expect(
      names.includes(filename),
      `to have an attachment [${filename}], but it has: ${names.join(', ') || '(none)'}`,
    )
  }

  /** Assert the message has the tag `name`. */
  assertHasTag(name: string): this {
    this.prepareForDelivery()
    return this.expect(
      this._tags.includes(name),
      `to have the tag [${name}], but it has: ${this._tags.join(', ') || '(none)'}`,
    )
  }

  /** Assert the message has the metadata `value` under `key`. */
  assertHasMetadata(key: string, value: string | number): this {
    this.prepareForDelivery()
    const actual = this._metadata[key]
    return this.expect(
      actual === value,
      `to have the metadata [${key}] set to [${String(value)}], but it is ${actual === undefined ? 'not set' : `[${String(actual)}]`}`,
    )
  }

  /** Assert the message has the header `name`, with `value` when it is given. */
  assertHasHeader(name: string, value?: string): this {
    this.prepareForDelivery()
    const actual = Object.entries(this._headers).find(
      ([key]) => key.toLowerCase() === name.toLowerCase(),
    )?.[1]
    return this.expect(
      actual !== undefined && (value === undefined || actual === value),
      `to have the header [${name}]${value === undefined ? '' : ` set to [${value}]`}, but it is ${actual === undefined ? 'not set' : `[${actual}]`}`,
    )
  }

  /** Assert the HTML body contains `needle`. For a view, render the message with a mailer instead. */
  assertSeeInHtml(needle: string): this {
    return this.assertSees('html', needle, true)
  }

  /** Assert the HTML body does not contain `needle`. */
  assertDontSeeInHtml(needle: string): this {
    return this.assertSees('html', needle, false)
  }

  /** Assert the plain-text body contains `needle`. */
  assertSeeInText(needle: string): this {
    return this.assertSees('text', needle, true)
  }

  /** Assert the plain-text body does not contain `needle`. */
  assertDontSeeInText(needle: string): this {
    return this.assertSees('text', needle, false)
  }

  private assertSees(part: 'html' | 'text', needle: string, wanted: boolean): this {
    this.prepareForDelivery()
    const view = part === 'html' ? this._view : this._textView
    if (view !== null) {
      throw new Error(
        `The ${part} body of mailable [${this.constructor.name}] is the view [${view}], which a mailer renders: check mailer.render(mailable).${part} instead.`,
      )
    }
    const body = part === 'html' ? this._html : this._text
    return this.expect(
      (body?.includes(needle) ?? false) === wanted,
      wanted
        ? `${part === 'html' ? 'HTML' : 'text'} body to contain [${needle}], but it does not`
        : `${part === 'html' ? 'HTML' : 'text'} body not to contain [${needle}], but it does`,
    )
  }

  /** Throw `Expected mailable [Name] <claim>.` unless `holds`. */
  private expect(holds: boolean, claim: string): this {
    if (!holds) throw new Error(`Expected mailable [${this.constructor.name}] ${claim}.`)
    return this
  }

  /** Shared engine of the `assertHas{To,Cc,Bcc}` assertions: prepare, scan `list`, throw richly. */
  private assertHasRecipient(
    field: string,
    list: readonly Address[],
    expected: string | Address,
  ): this {
    this.prepareForDelivery()
    const wanted = typeof expected === 'string' ? { email: expected } : expected
    const found = list.some(
      (addr) =>
        addr.email === wanted.email && (wanted.name === undefined || addr.name === wanted.name),
    )
    if (!found) {
      const label = wanted.name === undefined ? wanted.email : `${wanted.name} <${wanted.email}>`
      const actual =
        list.length === 0
          ? '(none)'
          : list.map((a) => (a.name === undefined ? a.email : `${a.name} <${a.email}>`)).join(', ')
      throw new Error(
        `Expected mailable [${this.constructor.name}] to have [${label}] in "${field}", but its "${field}" recipients are: ${actual}.`,
      )
    }
    return this
  }
}
