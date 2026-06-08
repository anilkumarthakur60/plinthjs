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

/** Construction options for {@link Mailer} — injects the optional {@link MailQueueSeam}. */
export interface MailerOptions {
  /** Where {@link Mailer.queue}/{@link Mailer.later} hand off. When omitted, they send immediately. */
  queue?: MailQueueSeam
}

/**
 * The slice of {@link Mailer} a {@link PendingMail} dispatches through — send plus the queue seam.
 * Keeping this structural lets `PendingMail` accept the real {@link Mailer} or the recording
 * `FakeMailer` interchangeably, without `mailer.ts` value-importing the fake (and the cycle that
 * would create). Mirrors how `@mason/bus` decouples `PendingChain` from `Bus`.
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

  /**
   * @param transport The transport every message is dispatched through.
   * @param options   Optional configuration; {@link MailerOptions.queue} injects the queue seam.
   */
  constructor(
    private readonly transport: Transport,
    options?: MailerOptions,
  ) {
    this.queueSeam = options?.queue ?? null
  }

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
