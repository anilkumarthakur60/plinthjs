/**
 * The mailer — the Laravel `Illuminate\Mail\Mailer` equivalent. A {@link Mailer} wraps a single
 * {@link Transport} and drives the send lifecycle: it invokes a mailable's `build()` hook, flattens
 * it to an {@link EmailMessage}, and hands that to the transport. It also exposes the fluent
 * `Mail::to(...)->send(...)` entry point and a `raw()` shortcut for one-off plain-text mail.
 *
 * The mailer performs no I/O of its own — all delivery is delegated to the injected transport, so
 * a test injects {@link ArrayTransport} and asserts on what was captured.
 */

import { MessageSending, MessageSent } from './events'
import { Mailable } from './mailable'

import type { MailEventDispatcher } from './events'
import type { Address, Attachment, EmailMessage, Recipients } from './mailable'
import type { SentMessage, Transport } from './transport'

/** A subclassable mailable, or an already-constructed instance — what {@link Mailer.send} accepts. */
export type Sendable = Mailable

/**
 * A mailable handed off to the queue seam — the Laravel queued-mail job equivalent, pared down to
 * data. `delay` is the seconds to wait before processing (set by {@link Mailer.later}); it is omitted
 * for an undelayed {@link Mailer.queue}.
 */
export interface QueuedMail {
  /** The mailable to send when the job is processed. */
  mailable: Mailable
  /** Seconds to defer processing, when {@link Mailer.later} was used. */
  delay?: number
}

/**
 * The queue hand-off — the Laravel "connection/queue" seam, dependency-free. A {@link Mailer}
 * configured with one calls it from {@link Mailer.queue}/{@link Mailer.later} instead of sending
 * immediately; the callback owns when (and whether) the mailable is actually dispatched.
 */
export type MailQueueSeam = (job: QueuedMail) => void | Promise<void>

/** Construction options for {@link Mailer} — injects the optional queue and event seams. */
export interface MailerOptions {
  /** Where {@link Mailer.queue}/{@link Mailer.later} hand off. When omitted, they send immediately. */
  queue?: MailQueueSeam
  /** Where {@link MessageSending}/{@link MessageSent} are dispatched. When omitted, no events fire. */
  events?: MailEventDispatcher
}

/**
 * The slice of {@link Mailer} a {@link PendingMail} dispatches through — send plus the queue seam.
 * Keeping this structural lets `PendingMail` accept the real {@link Mailer} or the recording
 * `FakeMailer` interchangeably, without `mailer.ts` value-importing the fake (and the cycle that
 * would create). Mirrors how `@plinthjs/bus` decouples `PendingChain` from `Bus`.
 */
export interface MailDispatcher {
  /** Build and dispatch the mailable, resolving to the transport receipt. */
  send(mailable: Sendable): Promise<SentMessage>
  /** Queue the mailable for delivery. */
  queue(mailable: Sendable): Promise<void>
  /** Queue the mailable for delayed delivery. */
  later(delaySeconds: number, mailable: Sendable): Promise<void>
}

/**
 * A pending send bound to a set of recipients — the Laravel `PendingMail` equivalent, returned by
 * {@link Mailer.to}. Calling {@link PendingMail.send} pushes the recipients onto the mailable and
 * dispatches it through the parent mailer; {@link PendingMail.queue}/{@link PendingMail.later} hand
 * it to the mailer's queue seam instead. `cc`/`bcc` mirror Laravel's pending-mail chaining.
 */
export class PendingMail {
  private readonly _cc: Recipients[] = []
  private readonly _bcc: Recipients[] = []

  /**
   * @param mailer The mailer (or recording fake) that will perform the dispatch.
   * @param _to    The primary recipients captured by {@link Mailer.to}.
   */
  constructor(
    private readonly mailer: MailDispatcher,
    private readonly _to: Recipients,
  ) {}

  /** Add carbon-copy recipients to the pending send. */
  cc(recipients: Recipients): this {
    this._cc.push(recipients)
    return this
  }

  /** Add blind-carbon-copy recipients to the pending send. */
  bcc(recipients: Recipients): this {
    this._bcc.push(recipients)
    return this
  }

  /** Layer the captured recipients onto `mailable`, in `to`/`cc`/`bcc` order. */
  private apply(mailable: Sendable): void {
    mailable.to(this._to)
    for (const recipients of this._cc) mailable.cc(recipients)
    for (const recipients of this._bcc) mailable.bcc(recipients)
  }

  /**
   * Apply the captured recipients to the mailable and dispatch it. The recipients are layered on
   * **before** the mailable's own `build()` runs, matching Laravel's `Mail::to(...)->send(...)`.
   */
  send(mailable: Sendable): Promise<SentMessage> {
    this.apply(mailable)
    return this.mailer.send(mailable)
  }

  /**
   * Apply the captured recipients to the mailable and queue it — the Laravel
   * `Mail::to(...)->queue(...)` equivalent. Recipients are layered on before any later `build()`.
   */
  queue(mailable: Sendable): Promise<void> {
    this.apply(mailable)
    return this.mailer.queue(mailable)
  }

  /**
   * Apply the captured recipients to the mailable and queue it for delayed delivery — the Laravel
   * `Mail::to(...)->later($delay, ...)` equivalent.
   */
  later(delaySeconds: number, mailable: Sendable): Promise<void> {
    this.apply(mailable)
    return this.mailer.later(delaySeconds, mailable)
  }
}

/**
 * The mailer — the Laravel `Illuminate\Mail\Mailer` equivalent. Construct it with the
 * {@link Transport} that performs delivery, then {@link Mailer.send} mailables through it.
 */
export class Mailer {
  /** The queue hand-off, or `null` when {@link Mailer.queue}/{@link Mailer.later} send immediately. */
  private readonly queueSeam: MailQueueSeam | null
  /** The event seam, or `null` when no {@link MessageSending}/{@link MessageSent} should fire. */
  private readonly events: MailEventDispatcher | null
  /** The global "from" applied to messages that set none — see {@link Mailer.alwaysFrom}. */
  private globalFrom: Address | null = null
  /** The global reply-to added to every message — see {@link Mailer.alwaysReplyTo}. */
  private globalReplyTo: Address | null = null
  /** The test-mode recipient trap — see {@link Mailer.alwaysTo}. */
  private globalTo: Address | null = null
  /** The global return-path address — see {@link Mailer.alwaysReturnPath}. */
  private globalReturnPath: string | null = null

  /**
   * @param transport The transport every message is dispatched through.
   * @param options   Optional configuration; {@link MailerOptions.queue} injects the queue seam and
   *                  {@link MailerOptions.events} the event dispatcher.
   */
  constructor(
    private readonly transport: Transport,
    options?: MailerOptions,
  ) {
    this.queueSeam = options?.queue ?? null
    this.events = options?.events ?? null
  }

  /**
   * Set the global "from" address applied to every message that does not set its own — the Laravel
   * `Mailer::alwaysFrom()` equivalent. A mailable's explicit `from(...)` always wins.
   */
  alwaysFrom(address: string | Address, name?: string): this {
    this.globalFrom = normalizeGlobalAddress(address, name)
    return this
  }

  /**
   * Set a global reply-to added to every message — the Laravel `Mailer::alwaysReplyTo()`
   * equivalent. Appended alongside any reply-to addresses the mailable sets (deduplicated by
   * email, so a mailable that already replies to the same address is left untouched).
   */
  alwaysReplyTo(address: string | Address, name?: string): this {
    this.globalReplyTo = normalizeGlobalAddress(address, name)
    return this
  }

  /**
   * Set the global return-path address — the Laravel `Mailer::alwaysReturnPath()` equivalent.
   * Recorded as a `Return-Path` header on every message; the in-memory transports do nothing more
   * with it (faithful to Laravel, where the Symfony SMTP transport is what honours it).
   */
  alwaysReturnPath(address: string): this {
    this.globalReturnPath = address
    return this
  }

  /**
   * Trap every message to a single recipient — the Laravel `Mailer::alwaysTo()` development/test
   * equivalent. When set, each sent message has its `to` replaced by this address and its `cc`/
   * `bcc` cleared, with the original recipients recorded in `X-To`/`X-Cc`/`X-Bcc` headers
   * (mirroring Laravel's address debug headers) so nothing real is ever mailed but the intended
   * audience remains inspectable.
   */
  alwaysTo(address: string | Address, name?: string): this {
    this.globalTo = normalizeGlobalAddress(address, name)
    return this
  }

  /**
   * Run a mailable's lifecycle and dispatch it: run {@link Mailable.prepareForDelivery} (the
   * `build()` hook plus the declarative `envelope()`/`content()`/`attachments()` hooks), flatten
   * to an {@link EmailMessage}, resolve any URL-backed attachments via the global `fetch`, apply
   * the mailer-level `always*` defaults, then hand it to the transport — firing
   * {@link MessageSending}/{@link MessageSent} around the hand-off when an event seam was
   * injected. Resolves to the transport's receipt. The Laravel `Mailer::send()` equivalent.
   */
  async send(mailable: Sendable): Promise<SentMessage> {
    mailable.prepareForDelivery()
    const message = mailable.toMessage()
    await resolveUrlAttachments(message)
    this.applyGlobals(message)
    this.events?.dispatch(new MessageSending(message))
    const receipt = await this.transport.send(message)
    this.events?.dispatch(new MessageSent(receipt))
    return receipt
  }

  /** Apply the `always*` defaults to a resolved message, in from/reply-to/headers/trap order. */
  private applyGlobals(message: EmailMessage): void {
    if (message.from === null && this.globalFrom !== null) {
      message.from = { ...this.globalFrom }
    }
    const replyTo = this.globalReplyTo
    if (replyTo !== null && !message.replyTo.some((addr) => addr.email === replyTo.email)) {
      message.replyTo.push({ ...replyTo })
    }
    const headers: Record<string, string> = { ...message.headers }
    if (this.globalReturnPath !== null) {
      headers['Return-Path'] = `<${this.globalReturnPath}>`
    }
    if (this.globalTo !== null) {
      if (message.to.length > 0) headers['X-To'] = formatAddressList(message.to)
      if (message.cc.length > 0) headers['X-Cc'] = formatAddressList(message.cc)
      if (message.bcc.length > 0) headers['X-Bcc'] = formatAddressList(message.bcc)
      message.to = [{ ...this.globalTo }]
      message.cc = []
      message.bcc = []
    }
    if (Object.keys(headers).length > 0) message.headers = headers
  }

  /**
   * Queue a mailable for delivery — the Laravel `Mailer::queue()` equivalent. When a queue seam was
   * injected it receives the job and owns dispatch; otherwise the mailable is sent immediately
   * (the sync-queue behaviour), so `queue()` always does something without an external broker.
   */
  async queue(mailable: Sendable): Promise<void> {
    if (this.queueSeam === null) {
      await this.send(mailable)
      return
    }
    await this.queueSeam({ mailable })
  }

  /**
   * Queue a mailable for delayed delivery — the Laravel `Mailer::later()` equivalent. The `delay` is
   * passed to the queue seam as {@link QueuedMail.delay}; without a seam the mailable is sent now
   * (the delay cannot be honoured by the dependency-free sync fallback).
   */
  async later(delaySeconds: number, mailable: Sendable): Promise<void> {
    if (this.queueSeam === null) {
      await this.send(mailable)
      return
    }
    await this.queueSeam({ mailable, delay: delaySeconds })
  }

  /**
   * Begin a fluent send bound to the given recipients — the Laravel `Mail::to(...)` equivalent.
   * Chain {@link PendingMail.send}/{@link PendingMail.queue} (optionally after `cc`/`bcc`).
   */
  to(recipients: Recipients): PendingMail {
    return new PendingMail(this, recipients)
  }

  /**
   * Send a one-off plain-text message — the Laravel `Mailer::raw()` equivalent. The `configure`
   * callback receives a fresh {@link Mailable} pre-seeded with the text body, so recipients and a
   * subject can be set fluently before dispatch.
   */
  raw(text: string, configure: (mailable: Mailable) => void): Promise<SentMessage> {
    const mailable = new Mailable().text(text)
    configure(mailable)
    return this.send(mailable)
  }
}

/** Normalize an `always*` argument pair into an {@link Address}; `name` applies to the string form. */
function normalizeGlobalAddress(address: string | Address, name?: string): Address {
  if (typeof address === 'string') {
    const normalized: Address = { email: address }
    if (name !== undefined) normalized.name = name
    return normalized
  }
  return { ...address }
}

/** Format an address list as `Name <email>, email, …` for the `X-To`-style debug headers. */
function formatAddressList(addresses: readonly Address[]): string {
  return addresses
    .map((addr) => (addr.name === undefined ? addr.email : `${addr.name} <${addr.email}>`))
    .join(', ')
}

/**
 * Resolve every URL-backed attachment (built by `Attachment.fromUrl`) in place: fetch each URL via
 * the global `fetch` (a Node builtin — no dependency), replace the attachment's content with the
 * downloaded bytes, and fill in the content type from the response when none was set. Throws a
 * descriptive {@link Error} on a non-2xx response so a broken URL fails the send loudly.
 */
async function resolveUrlAttachments(message: EmailMessage): Promise<void> {
  for (const [index, attachment] of message.attachments.entries()) {
    if (attachment.url !== true || typeof attachment.content !== 'string') continue
    const response = await fetch(attachment.content)
    if (!response.ok) {
      throw new Error(
        `Failed to fetch attachment [${attachment.content}]: HTTP ${response.status}.`,
      )
    }
    const resolved: Attachment = {
      filename: attachment.filename,
      content: new Uint8Array(await response.arrayBuffer()),
    }
    const contentType =
      attachment.contentType ?? response.headers.get('content-type')?.split(';')[0]?.trim()
    if (contentType !== undefined && contentType !== '') {
      resolved.contentType = contentType
    }
    message.attachments[index] = resolved
  }
}
