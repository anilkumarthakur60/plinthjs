/**
 * The mailer — the Laravel `Illuminate\Mail\Mailer` equivalent. A {@link Mailer} wraps a single
 * {@link Transport} and drives the send lifecycle: it invokes a mailable's `build()` hook, flattens
 * it to an {@link EmailMessage}, and hands that to the transport. It also exposes the fluent
 * `Mail::to(...)->send(...)` entry point and a `raw()` shortcut for one-off plain-text mail.
 *
 * The mailer performs no I/O of its own — all delivery is delegated to the injected transport, so
 * a test injects {@link ArrayTransport} and asserts on what was captured.
 */

import { Mailable } from './mailable'

import type { Recipients } from './mailable'
import type { SentMessage, Transport } from './transport'

/** A subclassable mailable, or an already-constructed instance — what {@link Mailer.send} accepts. */
export type Sendable = Mailable

/**
 * A pending send bound to a set of recipients — the Laravel `PendingMail` equivalent, returned by
 * {@link Mailer.to}. Calling {@link PendingMail.send} pushes the recipients onto the mailable and
 * dispatches it through the parent mailer. `cc`/`bcc` mirror Laravel's pending-mail chaining.
 */
export class PendingMail {
  private readonly _cc: Recipients[] = []
  private readonly _bcc: Recipients[] = []

  /**
   * @param mailer The mailer that will perform the dispatch.
   * @param _to    The primary recipients captured by {@link Mailer.to}.
   */
  constructor(
    private readonly mailer: Mailer,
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

  /**
   * Apply the captured recipients to the mailable and dispatch it. The recipients are layered on
   * **before** the mailable's own `build()` runs, matching Laravel's `Mail::to(...)->send(...)`.
   */
  send(mailable: Sendable): Promise<SentMessage> {
    mailable.to(this._to)
    for (const recipients of this._cc) mailable.cc(recipients)
    for (const recipients of this._bcc) mailable.bcc(recipients)
    return this.mailer.send(mailable)
  }
}

/**
 * The mailer — the Laravel `Illuminate\Mail\Mailer` equivalent. Construct it with the
 * {@link Transport} that performs delivery, then {@link Mailer.send} mailables through it.
 */
export class Mailer {
  /**
   * @param transport The transport every message is dispatched through.
   */
  constructor(private readonly transport: Transport) {}

  /**
   * Run a mailable's lifecycle and dispatch it: invoke `build()`, flatten to an
   * {@link EmailMessage}, then hand it to the transport. Resolves to the transport's receipt.
   * The Laravel `Mailer::send()` equivalent.
   */
  async send(mailable: Sendable): Promise<SentMessage> {
    mailable.build()
    return this.transport.send(mailable.toMessage())
  }

  /**
   * Begin a fluent send bound to the given recipients — the Laravel `Mail::to(...)` equivalent.
   * Chain {@link PendingMail.send} (optionally after `cc`/`bcc`) to dispatch.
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
