/**
 * Testing helpers - a {@link FakeMailer} that records sent and queued mailables instead of
 * delivering them, plus the assertions to verify what a unit of code mailed.
 *
 * Substitute a {@link FakeMailer} (via {@link fake}) for a real {@link Mailer} in tests: `send` and
 * the fluent `to(...).send(...)` record the mailable on {@link FakeMailer.sent}, while `queue`/
 * `later` (and `to(...).queue(...)`) record it on {@link FakeMailer.queued} - nothing reaches a
 * transport. Mailables are prepared (`build()`, `envelope()`, `content()`, `attachments()`)
 * before they are recorded, exactly as the real mailer does, so their message fields are populated.
 * Make expectations with the
 * `assert*` methods, filtering by a {@link Mailable} subclass and/or a predicate.
 */

import { Mailable } from './mailable'
import { PendingMail } from './mailer'

import type { Recipients } from './mailable'
import type { SentMessage } from './transport'

/**
 * A mailable class - anything `new`-able producing a {@link Mailable}. Passed to the `assert*`
 * methods to filter recorded mailables by type, the way most frameworks take `OrderShipped::class`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a mailable class may take any constructor arguments
export type MailableClass<T extends Mailable = Mailable> = new (...args: any[]) => T

/** A predicate refining which recorded mailables of a class an assertion accepts. */
export type MailablePredicate<T extends Mailable> = (mailable: T) => boolean

/** What the two `assert*`-family messages call a recording: a "sent" or a "queued" mailable. */
type Kind = 'sent' | 'queued'

/**
 * `FakeMailer` - records mailables without delivering them, the `MailFake` equivalent and a
 * drop-in for {@link Mailer}. `send`/`to(...).send(...)` append to {@link FakeMailer.sent}; `queue`/
 * `later`/`to(...).queue(...)` append to {@link FakeMailer.queued}. Use the `assert*` methods to make
 * test expectations, optionally narrowed by a {@link Mailable} subclass and/or a predicate.
 */
export class FakeMailer {
  /** Every mailable handed to {@link FakeMailer.send}, in order. Inspect this in tests. */
  readonly sent: Mailable[] = []
  /** Every mailable handed to {@link FakeMailer.queue}/{@link FakeMailer.later}, in order. */
  readonly queued: Mailable[] = []
  private seq = 0

  /**
   * Record `mailable` as sent and resolve with a fake receipt - the faked `Mailer::send()`. No
   * transport runs; the receipt's `message` is a snapshot of the mailable's current state.
   */
  async send(mailable: Mailable): Promise<SentMessage> {
    // Prepare exactly as the real Mailer does, so build()/envelope()/content() are reflected in
    // the recorded message instead of leaving it empty until render() is called.
    mailable.prepareForDelivery()
    this.sent.push(mailable)
    this.seq += 1
    return { id: `fake-${String(this.seq)}`, message: mailable.toMessage() }
  }

  /** Record `mailable` as queued and resolve - the faked `Mailer::queue()`. */
  async queue(mailable: Mailable): Promise<void> {
    mailable.prepareForDelivery()
    this.queued.push(mailable)
  }

  /** Record `mailable` as queued and resolve - the faked `Mailer::later()`. The delay is ignored. */
  async later(_delaySeconds: number, mailable: Mailable): Promise<void> {
    mailable.prepareForDelivery()
    this.queued.push(mailable)
  }

  /**
   * Begin a fluent record bound to `recipients` - the faked `Mail::to(...)`. Chaining
   * {@link PendingMail.send} records as sent; {@link PendingMail.queue}/{@link PendingMail.later}
   * record as queued. Recipients are layered onto the mailable before it is recorded.
   */
  to(recipients: Recipients): PendingMail {
    return new PendingMail(this, recipients)
  }

  /**
   * Record a one-off plain-text message as sent - the faked `Mailer::raw()`. The `configure`
   * callback receives a fresh {@link Mailable} pre-seeded with the text body.
   */
  raw(text: string, configure: (mailable: Mailable) => void): Promise<SentMessage> {
    const mailable = new Mailable().text(text)
    configure(mailable)
    return this.send(mailable)
  }

  /** All recordings of the given {@link Kind} that are instances of `type` and pass `predicate`. */
  private matching<T extends Mailable>(
    kind: Kind,
    type?: MailableClass<T>,
    predicate?: MailablePredicate<T>,
  ): T[] {
    const records = kind === 'sent' ? this.sent : this.queued
    const constructor = type ?? Mailable
    const found = records.filter((mailable): mailable is T => mailable instanceof constructor)
    return predicate ? found.filter((mailable) => predicate(mailable)) : found
  }

  /** A human label for `type` in assertion messages - the class name, or `Mailable` when omitted. */
  private static label(type?: MailableClass): string {
    return type?.name ?? Mailable.name
  }

  /**
   * Assert at least one mailable was sent - optionally an instance of `type`, optionally matching
   * `predicate`. Throws when none matched.
   */
  assertSent<T extends Mailable>(type?: MailableClass<T>, predicate?: MailablePredicate<T>): void {
    if (this.matching('sent', type, predicate).length === 0) {
      const suffix = predicate ? ' matching the given predicate' : ''
      throw new Error(
        `Expected [${FakeMailer.label(type)}]${suffix} to have been sent, but it was not.`,
      )
    }
  }

  /**
   * Assert no mailable was sent - optionally only those of `type`/matching `predicate`. Throws when one or more matched.
   */
  assertNotSent<T extends Mailable>(
    type?: MailableClass<T>,
    predicate?: MailablePredicate<T>,
  ): void {
    const count = this.matching('sent', type, predicate).length
    if (count > 0) {
      const suffix = predicate ? ' matching the given predicate' : ''
      throw new Error(
        `Expected [${FakeMailer.label(type)}]${suffix} not to have been sent, but it was ${String(count)} time(s).`,
      )
    }
  }

  /** Assert nothing at all was sent. */
  assertNothingSent(): void {
    if (this.sent.length > 0) {
      const names = this.sent.map((mailable) => mailable.constructor.name).join(', ')
      throw new Error(
        `Expected nothing to have been sent, but ${String(this.sent.length)} mailable(s) were: [${names}].`,
      )
    }
  }

  /**
   * Assert exactly `count` mailables were sent - optionally only those of `type`. Throws when the count differs.
   */
  assertSentCount(count: number, type?: MailableClass): void {
    const actual = this.matching('sent', type).length
    if (actual !== count) {
      throw new Error(
        `Expected [${FakeMailer.label(type)}] to have been sent ${String(count)} time(s), but it was ${String(actual)} time(s).`,
      )
    }
  }

  /**
   * Assert at least one mailable was queued - optionally an instance of `type`, optionally matching
   * `predicate`. Throws when none matched.
   */
  assertQueued<T extends Mailable>(
    type?: MailableClass<T>,
    predicate?: MailablePredicate<T>,
  ): void {
    if (this.matching('queued', type, predicate).length === 0) {
      const suffix = predicate ? ' matching the given predicate' : ''
      throw new Error(
        `Expected [${FakeMailer.label(type)}]${suffix} to have been queued, but it was not.`,
      )
    }
  }

  /**
   * Assert no mailable was queued - optionally only those of `type`/matching `predicate`. Throws when one or more matched.
   */
  assertNotQueued<T extends Mailable>(
    type?: MailableClass<T>,
    predicate?: MailablePredicate<T>,
  ): void {
    const count = this.matching('queued', type, predicate).length
    if (count > 0) {
      const suffix = predicate ? ' matching the given predicate' : ''
      throw new Error(
        `Expected [${FakeMailer.label(type)}]${suffix} not to have been queued, but it was ${String(count)} time(s).`,
      )
    }
  }

  /** Assert nothing at all was queued. */
  assertNothingQueued(): void {
    if (this.queued.length > 0) {
      const names = this.queued.map((mailable) => mailable.constructor.name).join(', ')
      throw new Error(
        `Expected nothing to have been queued, but ${String(this.queued.length)} mailable(s) were: [${names}].`,
      )
    }
  }

  /** Assert that `count` mailables were queued - of `type`, when it is given. */
  assertQueuedCount(count: number, type?: MailableClass): void {
    const actual = this.matching('queued', type).length
    if (actual !== count) {
      throw new Error(
        `Expected ${String(count)} [${FakeMailer.label(type)}] mailable(s) to be queued, but ${String(actual)} were.`,
      )
    }
  }

  /** Assert that `count` mailables were sent or queued - of `type`, when it is given. */
  assertOutgoingCount(count: number, type?: MailableClass): void {
    const actual = this.matching('sent', type).length + this.matching('queued', type).length
    if (actual !== count) {
      throw new Error(
        `Expected ${String(count)} [${FakeMailer.label(type)}] mailable(s) to be sent or queued, but ${String(actual)} were.`,
      )
    }
  }

  /** Assert that nothing was sent or queued. */
  assertNothingOutgoing(): void {
    this.assertNothingSent()
    this.assertNothingQueued()
  }
}

/** Create a {@link FakeMailer} - the `Mail::fake()` convenience factory equivalent. */
export function fake(): FakeMailer {
  return new FakeMailer()
}
