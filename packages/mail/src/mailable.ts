/**
 * Mailables — the Laravel `Illuminate\Mail\Mailable` equivalent. A {@link Mailable} is a
 * self-describing email: subclasses override {@link Mailable.build} to configure themselves with
 * the fluent setters (`to`, `cc`, `subject`, `html`, …), and {@link Mailable.toMessage} flattens
 * the accumulated state into a normalized {@link EmailMessage} a transport can send.
 *
 * Nothing here performs I/O or reads the wall clock — a `Mailable` is pure data plus a `build`
 * hook, so it is trivially deterministic in tests. Even {@link Mailable.attach} keeps things
 * in-memory: a path-based attach stores the path string rather than reading the file, leaving the
 * actual read to a real transport.
 */

import { renderMarkdown } from './markdown'

import type { Content, Envelope } from './mailables'

/**
 * A single recipient/sender — the Laravel `Address` value object equivalent. `name` is the
 * optional display name shown alongside the address.
 */
export interface Address {
  /** The email address, e.g. `taylor@laravel.com`. */
  email: string
  /** Optional display name, e.g. `Taylor Otwell`. */
  name?: string
}

/**
 * A file attached to a message — the Laravel `Attachment` equivalent. `content` is the raw body
 * (text or bytes); `contentType` is an optional MIME hint a transport may honour.
 */
export interface Attachment {
  /** The name the attachment is presented under, e.g. `invoice.pdf`. */
  filename: string
  /** The attachment body — a string or raw bytes. For a path-based attach, the path itself. */
  content: string | Uint8Array
  /** Optional MIME type, e.g. `application/pdf`. */
  contentType?: string
  /** `true` when {@link Attachment.content} is a filesystem path a transport should read later. */
  path?: boolean
  /** `true` when {@link Attachment.content} is a URL the {@link Mailer} fetches at send time. */
  url?: boolean
}

/** The static factory surface merged onto the `Attachment` name — see the {@link Attachment} const. */
export interface AttachmentFactories {
  /** Build a path-based attachment — the Laravel `Attachment::fromPath($path)` equivalent. */
  fromPath(path: string, options?: AttachmentOptions): Attachment
  /** Build an in-memory attachment — the Laravel `Attachment::fromData($data, $name)` equivalent. */
  fromData(content: string | Uint8Array, name: string, options?: AttachmentOptions): Attachment
  /** Build a URL-backed attachment fetched at send time — the `Attachment::fromUrl` equivalent. */
  fromUrl(url: string, options?: AttachmentOptions): Attachment
}

/**
 * The `Attachment` factories — the Laravel `Attachment::fromPath`/`fromData`/`fromUrl` static
 * constructors, merged onto the {@link Attachment} interface name so `Attachment.fromUrl(...)`
 * reads exactly like Laravel. `fromUrl` performs **no I/O here**: it records the URL with a
 * `url: true` marker, and the {@link Mailer} resolves it with the global `fetch` when the message
 * is actually sent — so building a mailable stays pure and deterministic.
 */
export const Attachment: AttachmentFactories = {
  fromPath(path: string, options: AttachmentOptions = {}): Attachment {
    const attachment: Attachment = {
      filename: options.as ?? basename(path),
      content: path,
      path: true,
    }
    if (options.mime !== undefined) attachment.contentType = options.mime
    return attachment
  },

  fromData(
    content: string | Uint8Array,
    name: string,
    options: AttachmentOptions = {},
  ): Attachment {
    const attachment: Attachment = { filename: options.as ?? name, content }
    if (options.mime !== undefined) attachment.contentType = options.mime
    return attachment
  },

  fromUrl(url: string, options: AttachmentOptions = {}): Attachment {
    const attachment: Attachment = {
      filename: options.as ?? basename(urlFilename(url)),
      content: url,
      url: true,
    }
    if (options.mime !== undefined) attachment.contentType = options.mime
    return attachment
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
 * Options for {@link Mailable.attach}/{@link Mailable.attachData} — the Laravel attachment options
 * array (`['as' => ..., 'mime' => ...]`) equivalent. `as` overrides the presented filename; `mime`
 * sets the content type.
 */
export interface AttachmentOptions {
  /** The name to present the attachment under, overriding any derived filename. The `as` key. */
  as?: string
  /** The MIME type to tag the attachment with, e.g. `application/pdf`. The `mime` key. */
  mime?: string
}

/** Derive a filename from a path by taking the segment after the final `/` or `\`. */
function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  const slash = normalized.lastIndexOf('/')
  return slash === -1 ? normalized : normalized.slice(slash + 1)
}

/** The importance level of a message — the Laravel `priority()` / Symfony priority equivalent. */
export type Priority = 'highest' | 'high' | 'normal' | 'low' | 'lowest'

/** A bag of view "props" passed to a templated body — the Laravel `Mailable::with()` data array. */
export type ViewData = Record<string, unknown>

/** A bag of message metadata — the Laravel `Mailable::metadata()` key/value pairs. */
export type Metadata = Record<string, string | number>

/**
 * The resolved, transport-ready message — the Laravel `Symfony\Component\Mime\Email` equivalent.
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
  /** The template name set by {@link Mailable.view}, when one was given. */
  view?: string
  /** The view "props" accumulated by {@link Mailable.with}, when any were set. */
  viewData?: ViewData
  /** The tags set by {@link Mailable.tag}, when any were added. */
  tags?: string[]
  /** The metadata set by {@link Mailable.metadata}, when any were added. */
  metadata?: Metadata
  /** The importance level set by {@link Mailable.priority}, when one was given. */
  priority?: Priority
  /**
   * Extra message headers, when any were applied — notably the `X-To`/`X-Cc`/`X-Bcc` debug
   * headers the {@link Mailer} records when a global "to" override is trapped onto the message,
   * mirroring Laravel's `Message::addAddressDebugHeader`.
   */
  headers?: Record<string, string>
}

/** Anything acceptable where a recipient is expected: a string email, an {@link Address}, or a list. */
export type Recipients = string | Address | readonly (string | Address)[]

/** Normalize a single string/{@link Address} into an {@link Address}. */
function toAddress(addr: string | Address): Address {
  return typeof addr === 'string' ? { email: addr } : { ...addr }
}

/** Normalize one-or-many recipients into a flat {@link Address} list. */
function toAddresses(recipients: Recipients): Address[] {
  if (Array.isArray(recipients)) {
    return (recipients as readonly (string | Address)[]).map((addr) => toAddress(addr))
  }
  return [toAddress(recipients as string | Address)]
}

/**
 * The base mailable — the Laravel `Illuminate\Mail\Mailable` equivalent. Use it two ways:
 *
 * 1. **Fluent**: `new Mailable().to('a@b.com').subject('Hi').text('Hello')`.
 * 2. **Subclass**: override {@link Mailable.build} to configure the instance; the {@link Mailer}
 *    invokes `build()` before sending. Constructor arguments become the email's "props".
 *
 * The fluent setters mutate and return `this`, so chains read top-to-bottom like Laravel's.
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
   * Configure the message — the Laravel `Mailable::build()` equivalent. Subclasses override this
   * to call the fluent setters; the {@link Mailer} invokes it once before {@link Mailable.toMessage}.
   * The base implementation is a no-op so fluent usage works without subclassing.
   */
  build(): void {
    /* no-op: overridden by subclasses */
  }

  /**
   * The message's envelope, in the modern declarative style — the Laravel `Mailable::envelope()`
   * equivalent. Override to return an {@link Envelope}; it is read once at send time (see
   * {@link Mailable.prepareForDelivery}) and fed into the fluent internals. Explicit fluent calls
   * win over envelope values: recipients/tags accumulate, while scalar fields (`from`, `subject`,
   * metadata keys) apply only where nothing was set fluently. The base returns `null` (no envelope).
   */
  envelope(): Envelope | null {
    return null
  }

  /**
   * The message's content, in the modern declarative style — the Laravel `Mailable::content()`
   * equivalent. Override to return a {@link Content}; it is read once at send time and fed into
   * the fluent internals, with explicit fluent calls taking precedence (each body field applies
   * only when unset, and `with` props merge under existing ones). The base returns `null`.
   */
  content(): Content | null {
    return null
  }

  /**
   * The message's attachments, in the modern declarative style — the Laravel
   * `Mailable::attachments()` equivalent. Override to return a list of {@link Attachment}s (built
   * by hand or via the `Attachment.fromPath`/`fromData`/`fromUrl` factories); they are appended to
   * any fluently attached files at send time. The base returns an empty list.
   */
  attachments(): Attachment[] {
    return []
  }

  /**
   * Run the full authoring lifecycle exactly once: invoke {@link Mailable.build}, then hydrate the
   * declarative {@link Mailable.envelope}/{@link Mailable.content}/{@link Mailable.attachments}
   * hooks into the fluent internals — the Laravel `prepareMailableForDelivery()` equivalent.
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

  /** Hydrate `envelope` into the fluent state — lists append; scalars fill only unset fields. */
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
  }

  /** Hydrate `content` into the fluent state — each body field applies only where unset. */
  private applyContent(content: Content | null): void {
    if (content === null) return
    if (content.markdown !== null && this._html === null && this._text === null) {
      this.markdown(content.markdown)
    }
    if (content.html !== null && this._html === null) this._html = content.html
    if (content.text !== null && this._text === null) this._text = content.text
    if (content.view !== null && this._view === null) {
      this._view = content.view
      this._html ??= content.view
    }
    for (const [key, value] of Object.entries(content.with)) {
      if (!Object.hasOwn(this._viewData, key)) this._viewData[key] = value
    }
  }

  /** Set the sender. The `from` equivalent. */
  from(addr: string | Address): this {
    this._from = toAddress(addr)
    return this
  }

  /** Append one or more primary recipients. The `to` equivalent. */
  to(recipients: Recipients): this {
    this._to.push(...toAddresses(recipients))
    return this
  }

  /** Append one or more carbon-copy recipients. The `cc` equivalent. */
  cc(recipients: Recipients): this {
    this._cc.push(...toAddresses(recipients))
    return this
  }

  /** Append one or more blind-carbon-copy recipients. The `bcc` equivalent. */
  bcc(recipients: Recipients): this {
    this._bcc.push(...toAddresses(recipients))
    return this
  }

  /** Append one or more reply-to addresses. The `replyTo` equivalent. */
  replyTo(recipients: Recipients): this {
    this._replyTo.push(...toAddresses(recipients))
    return this
  }

  /** Set the subject line. The `subject` equivalent. */
  subject(subject: string): this {
    this._subject = subject
    return this
  }

  /** Set the plain-text body. The `text` equivalent. */
  text(body: string): this {
    this._text = body
    return this
  }

  /** Set the HTML body. The `html` equivalent. */
  html(body: string): this {
    this._html = body
    return this
  }

  /** Append an explicit {@link Attachment} object. */
  attach(attachment: Attachment): this
  /**
   * Append a file by path — the Laravel `Mailable::attach($file, $options)` equivalent. No file is
   * read here: the path is stored on the attachment (with `path: true`) for a real transport to
   * resolve later. `options.as` overrides the presented filename (defaults to the path's basename);
   * `options.mime` sets the content type.
   */
  attach(path: string, options?: AttachmentOptions): this
  attach(fileOrAttachment: Attachment | string, options: AttachmentOptions = {}): this {
    if (typeof fileOrAttachment === 'string') {
      const attachment: Attachment = {
        filename: options.as ?? basename(fileOrAttachment),
        content: fileOrAttachment,
        path: true,
      }
      if (options.mime !== undefined) attachment.contentType = options.mime
      this._attachments.push(attachment)
      return this
    }
    this._attachments.push({ ...fileOrAttachment })
    return this
  }

  /**
   * Append in-memory data as an attachment — the Laravel `Mailable::attachData($data, $name,
   * $options)` equivalent. `options.as` overrides the presented filename (defaults to `name`);
   * `options.mime` sets the content type.
   */
  attachData(content: string | Uint8Array, name: string, options: AttachmentOptions = {}): this {
    const attachment: Attachment = { filename: options.as ?? name, content }
    if (options.mime !== undefined) attachment.contentType = options.mime
    this._attachments.push(attachment)
    return this
  }

  /**
   * Append a list of {@link Attachment}s in one call — handy with the `Attachment.fromPath`/
   * `fromData`/`fromUrl` factories. Each attachment is copied, so later mutation of the inputs
   * never leaks into the mailable.
   */
  attachMany(attachments: readonly Attachment[]): this {
    for (const attachment of attachments) this._attachments.push({ ...attachment })
    return this
  }

  /**
   * Render a list of Markdown lines into this mailable's HTML and plain-text bodies — the Laravel
   * `Mailable::markdown()` equivalent (with the template rendered in-house). Sets both {@link
   * Mailable.html} and {@link Mailable.text} so transports preferring either part are covered. See
   * {@link renderMarkdown} for the supported grammar.
   */
  markdown(lines: readonly string[]): this {
    const { html, text } = renderMarkdown(lines)
    this._html = html
    this._text = text
    return this
  }

  /** Bind a single view "prop" under `key` — the Laravel `Mailable::with($key, $value)` form. */
  with(key: string, value: unknown): this
  /** Merge a bag of view "props" — the Laravel `Mailable::with($array)` form. */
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
   * Set the HTML view `template` (recorded on the message as {@link EmailMessage.view}) and, when
   * given, merge `data` into the view "props" — the Laravel `Mailable::view($template, $data)`
   * equivalent. With no view engine wired in, the template name is the rendered HTML body, so this
   * also sets {@link Mailable.html}; bind props with {@link Mailable.with} or the `data` argument.
   */
  view(template: string, data?: ViewData): this {
    this._view = template
    this._html = template
    if (data !== undefined) Object.assign(this._viewData, data)
    return this
  }

  /** Append a tag — the Laravel `Mailable::tag($name)` equivalent. Tags accumulate in order. */
  tag(name: string): this {
    this._tags.push(name)
    return this
  }

  /** Set a metadata pair under `key` — the Laravel `Mailable::metadata($key, $value)` equivalent. */
  metadata(key: string, value: string | number): this {
    this._metadata[key] = value
    return this
  }

  /** Set the importance level — the Laravel `Mailable::priority($level)` equivalent. */
  priority(level: Priority): this {
    this._priority = level
    return this
  }

  /**
   * Flatten the accumulated state into a transport-ready {@link EmailMessage}. Returns fresh
   * copies of every list so the message is a stable snapshot, independent of later mutation.
   * The Laravel `Mailable::toMail()`/render-to-`Email` equivalent.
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
    if (Object.keys(this._viewData).length > 0) message.viewData = { ...this._viewData }
    if (this._tags.length > 0) message.tags = [...this._tags]
    if (Object.keys(this._metadata).length > 0) message.metadata = { ...this._metadata }
    if (this._priority !== null) message.priority = this._priority
    return message
  }

  /**
   * Run the authoring lifecycle and return the composed {@link EmailMessage} — the Laravel
   * `Mailable::render()` preview equivalent. Unlike {@link Mailable.toMessage} (a raw snapshot of
   * current state), `render()` first runs {@link Mailable.prepareForDelivery} (the `build()` hook
   * plus the declarative `envelope()`/`content()`/`attachments()` hooks, once), so a subclass's
   * configuration is applied. Handy for previewing a mailable in tests without a transport.
   */
  render(): EmailMessage {
    this.prepareForDelivery()
    return this.toMessage()
  }

  /**
   * Assert the built message has `expected` among its primary recipients — the Laravel
   * `Mailable::assertHasTo()` equivalent. A string matches by email; an {@link Address} with a
   * `name` must match both. Runs the authoring lifecycle first, then throws a descriptive
   * {@link Error} when the recipient is missing. Returns `this` so assertions chain.
   */
  assertHasTo(expected: string | Address): this {
    return this.assertHasRecipient('to', this._to, expected)
  }

  /** Assert `expected` is among the carbon-copy recipients — `assertHasCc()`. See {@link Mailable.assertHasTo}. */
  assertHasCc(expected: string | Address): this {
    return this.assertHasRecipient('cc', this._cc, expected)
  }

  /** Assert `expected` is among the blind-carbon-copy recipients — `assertHasBcc()`. See {@link Mailable.assertHasTo}. */
  assertHasBcc(expected: string | Address): this {
    return this.assertHasRecipient('bcc', this._bcc, expected)
  }

  /**
   * Assert the built message's subject is exactly `subject` — the Laravel
   * `Mailable::assertHasSubject()` equivalent. Throws a descriptive {@link Error} on mismatch.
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

  /**
   * Assert the built message's HTML body contains `needle` — the Laravel
   * `Mailable::assertSeeInHtml()` equivalent. Throws when the HTML body is absent or lacks it.
   */
  assertSeeInHtml(needle: string): this {
    this.prepareForDelivery()
    if (!this._html?.includes(needle)) {
      throw new Error(
        `Expected mailable [${this.constructor.name}] HTML body to contain [${needle}], but it does not.`,
      )
    }
    return this
  }

  /**
   * Assert the built message's plain-text body contains `needle` — the Laravel
   * `Mailable::assertSeeInText()` equivalent. Throws when the text body is absent or lacks it.
   */
  assertSeeInText(needle: string): this {
    this.prepareForDelivery()
    if (!this._text?.includes(needle)) {
      throw new Error(
        `Expected mailable [${this.constructor.name}] text body to contain [${needle}], but it does not.`,
      )
    }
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
