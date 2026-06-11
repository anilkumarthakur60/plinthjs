/**
 * The modern authoring value objects — the Laravel `Illuminate\Mail\Mailables\Envelope` and
 * `Illuminate\Mail\Mailables\Content` equivalents. Instead of (or alongside) the fluent
 * `build()` style, a {@link Mailable} subclass can describe itself declaratively by overriding
 * `envelope()`, `content()`, and `attachments()`:
 *
 * ```ts
 * class OrderShipped extends Mailable {
 *   override envelope(): Envelope {
 *     return new Envelope({ subject: 'Order Shipped', tags: ['shipment'] })
 *   }
 *   override content(): Content {
 *     return new Content({ markdown: ['# Your order is on its way'] })
 *   }
 * }
 * ```
 *
 * Both classes are immutable bags of normalized data: an {@link Envelope} carries the addressing
 * (from/to/cc/bcc/replyTo), subject, tags, and metadata; a {@link Content} carries the body
 * definition (view/html/text/markdown) plus its view "props". The {@link Mailable} reads the hooks
 * at send time and feeds them into its fluent internals, with explicit fluent calls taking
 * precedence over hook-supplied values.
 */

import type { Address, Metadata, Recipients, ViewData } from './mailable'

/** Normalize a single string/{@link Address} into a fresh {@link Address}. */
function toAddress(addr: string | Address): Address {
  return typeof addr === 'string' ? { email: addr } : { ...addr }
}

/** Normalize one-or-many (possibly omitted) recipients into a flat {@link Address} list. */
function toAddressList(recipients: Recipients | undefined): Address[] {
  if (recipients === undefined) return []
  if (Array.isArray(recipients)) {
    return (recipients as readonly (string | Address)[]).map((addr) => toAddress(addr))
  }
  return [toAddress(recipients as string | Address)]
}

/**
 * Constructor options for {@link Envelope} — every field of the Laravel
 * `Envelope(from:, to:, cc:, bcc:, replyTo:, subject:, tags:, metadata:)` named arguments.
 */
export interface EnvelopeOptions {
  /** The sender address. */
  from?: string | Address
  /** The primary recipients. */
  to?: Recipients
  /** The carbon-copy recipients. */
  cc?: Recipients
  /** The blind-carbon-copy recipients. */
  bcc?: Recipients
  /** The reply-to addresses. */
  replyTo?: Recipients
  /** The subject line. */
  subject?: string
  /** The message's tags. */
  tags?: readonly string[]
  /** The message's metadata key/value pairs. */
  metadata?: Metadata
}

/**
 * `Envelope` — the message's addressing and identity, the Laravel
 * `Illuminate\Mail\Mailables\Envelope` equivalent. Returned from a mailable's `envelope()` hook;
 * every recipient field is normalized to a concrete {@link Address} list at construction so the
 * envelope is a stable, immutable snapshot.
 */
export class Envelope {
  /** The sender, or `null` to defer to the mailer's global "from". */
  readonly from: Address | null
  /** The primary recipients. */
  readonly to: readonly Address[]
  /** The carbon-copy recipients. */
  readonly cc: readonly Address[]
  /** The blind-carbon-copy recipients. */
  readonly bcc: readonly Address[]
  /** The reply-to addresses. */
  readonly replyTo: readonly Address[]
  /** The subject line, or `null` when the envelope sets none. */
  readonly subject: string | null
  /** The message's tags, in declaration order. */
  readonly tags: readonly string[]
  /** The message's metadata key/value pairs. */
  readonly metadata: Readonly<Metadata>

  /**
   * @param options The envelope fields; every one is optional, mirroring Laravel's named arguments.
   */
  constructor(options: EnvelopeOptions = {}) {
    this.from = options.from === undefined ? null : toAddress(options.from)
    this.to = toAddressList(options.to)
    this.cc = toAddressList(options.cc)
    this.bcc = toAddressList(options.bcc)
    this.replyTo = toAddressList(options.replyTo)
    this.subject = options.subject ?? null
    this.tags = [...(options.tags ?? [])]
    this.metadata = { ...options.metadata }
  }
}

/**
 * Constructor options for {@link Content} — the Laravel
 * `Content(view:, html:, text:, markdown:, with:)` named arguments. `markdown` is a list of
 * Markdown lines rendered by the in-house renderer (see `renderMarkdown`), standing in for
 * Laravel's Markdown template name.
 */
export interface ContentOptions {
  /** The HTML view/template name (with no view engine wired in, also the rendered HTML body). */
  view?: string
  /** The literal HTML body. */
  html?: string
  /** The literal plain-text body. */
  text?: string
  /** Markdown lines rendered into both the HTML and plain-text bodies. */
  markdown?: readonly string[]
  /** The view "props" merged into the mailable's view data — the `with:` argument. */
  with?: ViewData
}

/**
 * `Content` — the message's body definition, the Laravel `Illuminate\Mail\Mailables\Content`
 * equivalent. Returned from a mailable's `content()` hook. Immutable: every field is snapshotted
 * at construction.
 */
export class Content {
  /** The view/template name, or `null` when none was given. */
  readonly view: string | null
  /** The literal HTML body, or `null`. */
  readonly html: string | null
  /** The literal plain-text body, or `null`. */
  readonly text: string | null
  /** The Markdown lines for the body, or `null` when the content is not Markdown-based. */
  readonly markdown: readonly string[] | null
  /** The view "props" to merge into the mailable's view data. */
  readonly with: Readonly<ViewData>

  /**
   * @param options The content fields; every one is optional, mirroring Laravel's named arguments.
   */
  constructor(options: ContentOptions = {}) {
    this.view = options.view ?? null
    this.html = options.html ?? null
    this.text = options.text ?? null
    this.markdown = options.markdown === undefined ? null : [...options.markdown]
    this.with = { ...options.with }
  }
}
