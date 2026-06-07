/**
 * Mailables — the Laravel `Illuminate\Mail\Mailable` equivalent. A {@link Mailable} is a
 * self-describing email: subclasses override {@link Mailable.build} to configure themselves with
 * the fluent setters (`to`, `cc`, `subject`, `html`, …), and {@link Mailable.toMessage} flattens
 * the accumulated state into a normalized {@link EmailMessage} a transport can send.
 *
 * Nothing here performs I/O or reads the wall clock — a `Mailable` is pure data plus a `build`
 * hook, so it is trivially deterministic in tests.
 */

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
  /** The attachment body — a string or raw bytes. */
  content: string | Uint8Array
  /** Optional MIME type, e.g. `application/pdf`. */
  contentType?: string
}

/**
 * The resolved, transport-ready message — the Laravel `Symfony\Component\Mime\Email` equivalent.
 * Every recipient list is concrete (never `undefined`); a {@link Mailable} produces one of these
 * via {@link Mailable.toMessage}.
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

  /**
   * Configure the message — the Laravel `Mailable::build()` equivalent. Subclasses override this
   * to call the fluent setters; the {@link Mailer} invokes it once before {@link Mailable.toMessage}.
   * The base implementation is a no-op so fluent usage works without subclassing.
   */
  build(): void {
    /* no-op: overridden by subclasses */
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

  /** Append an attachment. The `attach` equivalent. */
  attach(attachment: Attachment): this {
    this._attachments.push({ ...attachment })
    return this
  }

  /**
   * Flatten the accumulated state into a transport-ready {@link EmailMessage}. Returns fresh
   * copies of every list so the message is a stable snapshot, independent of later mutation.
   * The Laravel `Mailable::toMail()`/render-to-`Email` equivalent.
   */
  toMessage(): EmailMessage {
    return {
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
  }
}
