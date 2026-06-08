/**
 * Testing helpers — a {@link FakeNotificationSender} that records the notifications it would have
 * sent instead of delivering them, plus assertions to verify what was sent. The Laravel
 * `Notification::fake()` / `Illuminate\Support\Testing\Fakes\NotificationFake` equivalent.
 *
 * Substitute a {@link FakeNotificationSender} (via {@link fake}, or {@link NotificationSender.fake})
 * for a real {@link NotificationSender} in tests: every `send`/`sendNow` records a
 * {@link SentNotification} — the recipient, the notification instance, and the channels its `via()`
 * named (after the {@link Notification.shouldSend} gate) — and resolves without touching a channel.
 * Then check the unit under test with {@link FakeNotificationSender.assertSentTo},
 * {@link FakeNotificationSender.assertNotSentTo}, {@link FakeNotificationSender.assertNothingSent},
 * {@link FakeNotificationSender.assertSentTimes} / {@link FakeNotificationSender.assertCount}, and
 * {@link FakeNotificationSender.assertSentOnChannel}.
 *
 * Dependency-free: assertions throw a plain {@link Error} on failure — no external assertion library.
 */

import type { Notifiable } from './notifiable'
import type { Notification } from './notification'
import type { NotificationQueue } from './queue'

/**
 * A notification class — anything `new`-able producing a {@link Notification}. Passed to the
 * `assert*` helpers to filter recordings by type, the Laravel `assertSentTo($n, MyNotification::class)`
 * equivalent.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a notification class may take any constructor arguments
export type NotificationClass<T extends Notification = Notification> = new (...args: any[]) => T

/**
 * A predicate refining which recorded sends an assertion accepts — the Laravel
 * `assertSentTo($n, MyNotification::class, fn ($notification, $channels, $notifiable) => …)` callback
 * equivalent. Receives the recorded notification, the channels it was sent on, and the recipient.
 */
export type SentPredicate<T extends Notification = Notification> = (
  notification: T,
  channels: readonly string[],
  notifiable: Notifiable,
) => boolean

/** One recorded send captured by a {@link FakeNotificationSender}, for test assertions. */
export interface SentNotification {
  /** The recipient the notification would have been sent to. */
  readonly notifiable: Notifiable
  /** The notification instance that was dispatched. */
  readonly notification: Notification
  /** The channels `via()` named for this recipient, after the {@link Notification.shouldSend} gate. */
  readonly channels: readonly string[]
}

/** Narrow a single recipient vs. a list, preserving the element type past `Array.isArray`'s widening. */
function isNotifiableArray(
  value: Notifiable | readonly Notifiable[],
): value is readonly Notifiable[] {
  return Array.isArray(value)
}

/**
 * `FakeNotificationSender` — records notifications instead of delivering them, the Laravel
 * `NotificationFake` equivalent. A drop-in for {@link NotificationSender}: it exposes the same
 * `send`/`sendNow`/`setQueue` surface, but each send appends a {@link SentNotification} to
 * {@link FakeNotificationSender.sent} and resolves without invoking any channel. Use the `assert*`
 * methods to make test expectations about what was sent, to whom, and on which channels.
 */
export class FakeNotificationSender {
  /** Every send recorded so far, in order — read this (or use the `assert*` methods) in tests. */
  readonly sent: readonly SentNotification[] = []

  /**
   * Record `notification` for one or many recipients instead of sending it — the faked
   * `NotificationSender.send`. Captures, per recipient, the channels `via()` names after the
   * {@link Notification.shouldSend} gate, and resolves without touching a channel.
   *
   * @param notifiables A single recipient or an array of them.
   * @param notification The notification that would have been sent.
   */
  async send(
    notifiables: Notifiable | readonly Notifiable[],
    notification: Notification,
  ): Promise<void> {
    this.record(notifiables, notification)
  }

  /** Record `notification` for one or many recipients — the faked `NotificationSender.sendNow`. */
  async sendNow(
    notifiables: Notifiable | readonly Notifiable[],
    notification: Notification,
  ): Promise<void> {
    this.record(notifiables, notification)
  }

  /** Accepted for drop-in parity with {@link NotificationSender.setQueue}; the fake never queues. */
  setQueue(_queue: NotificationQueue): this {
    return this
  }

  /**
   * The recordings of `type` (optionally narrowed by `predicate`) — the Laravel `sent($notifiable,
   * $notification)` introspection equivalent. Returns an empty array when nothing matched. Use it to
   * make custom assertions beyond the `assert*` helpers.
   *
   * @param type      The notification class to match recordings by.
   * @param predicate An optional predicate further narrowing which recordings count.
   */
  sentNotifications<T extends Notification>(
    type: NotificationClass<T>,
    predicate?: SentPredicate<T>,
  ): SentNotification[] {
    return this.sent.filter(
      (record) =>
        record.notification instanceof type &&
        (predicate === undefined ||
          predicate(record.notification, record.channels, record.notifiable)),
    )
  }

  /**
   * Assert `notification` of `type` was sent to `notifiable` at least once — optionally matching
   * `predicate` — the Laravel `Notification::assertSentTo($notifiable, MyNotification::class, $cb)`
   * equivalent. Recipients are matched by identity, then by `getKey()` for the same class. Throws
   * when no matching send was recorded.
   *
   * @param notifiable The recipient the notification should have gone to.
   * @param type       The notification class that should have been sent.
   * @param predicate  An optional `(notification, channels, notifiable) => boolean` filter.
   */
  assertSentTo<T extends Notification>(
    notifiable: Notifiable,
    type: NotificationClass<T>,
    predicate?: SentPredicate<T>,
  ): this {
    const count = this.matchingRecipient(notifiable, type, predicate).length
    if (count === 0) {
      const suffix = predicate === undefined ? '' : ' matching the given predicate'
      throw new Error(
        `The expected [${type.name}] notification was not sent to the given notifiable${suffix}.`,
      )
    }
    return this
  }

  /**
   * Assert no `notification` of `type` was sent to `notifiable` — optionally only those matching
   * `predicate` — the Laravel `Notification::assertNotSentTo` equivalent. With no `type`, asserts the
   * recipient received nothing at all. Throws when a matching send was recorded.
   *
   * @param notifiable The recipient that should not have been notified.
   * @param type       The notification class to check; omit to assert the recipient got nothing.
   * @param predicate  An optional `(notification, channels, notifiable) => boolean` filter.
   */
  assertNotSentTo<T extends Notification>(
    notifiable: Notifiable,
    type?: NotificationClass<T>,
    predicate?: SentPredicate<T>,
  ): this {
    const matches =
      type === undefined
        ? this.sent.filter((record) => sameRecipient(record.notifiable, notifiable))
        : this.matchingRecipient(notifiable, type, predicate)
    if (matches.length > 0) {
      const what = type === undefined ? 'Notifications' : `[${type.name}] notification(s)`
      throw new Error(
        `Unexpected ${what} were sent to the given notifiable: ${matches.length.toString()} time(s).`,
      )
    }
    return this
  }

  /** Assert nothing at all was sent — the Laravel `Notification::assertNothingSent` equivalent. */
  assertNothingSent(): this {
    if (this.sent.length > 0) {
      const names = [...new Set(this.sent.map((record) => record.notification.constructor.name))]
      throw new Error(
        `Expected nothing to have been sent, but ${this.sent.length.toString()} notification(s) were: [${names.join(', ')}].`,
      )
    }
    return this
  }

  /**
   * Assert exactly `times` notifications of `type` were sent (across all recipients) — the Laravel
   * `Notification::assertSentTimes($notification, $times)` equivalent. Throws on any other count.
   *
   * @param type  The notification class to count.
   * @param times The exact number of sends expected.
   */
  assertSentTimes<T extends Notification>(type: NotificationClass<T>, times: number): this {
    const count = this.sentNotifications(type).length
    if (count !== times) {
      throw new Error(
        `Expected [${type.name}] to have been sent ${times.toString()} time(s), but it was ${count.toString()} time(s).`,
      )
    }
    return this
  }

  /**
   * Assert exactly `count` notifications were sent in total, across every recipient and class — the
   * Laravel `Notification::assertCount($count)` equivalent. Throws on any other count.
   *
   * @param count The exact total number of sends expected.
   */
  assertCount(count: number): this {
    if (this.sent.length !== count) {
      throw new Error(
        `Expected ${count.toString()} notification(s) to have been sent, but ${this.sent.length.toString()} were.`,
      )
    }
    return this
  }

  /**
   * Assert at least one notification of `type` was sent on `channel` (optionally to `notifiable`) —
   * the channel-aware companion to {@link FakeNotificationSender.assertSentTo}, made possible because
   * the fake records the channels each send used. Throws when no matching send carried `channel`.
   *
   * @param channel    The channel name that should have carried the notification (e.g. `mail`).
   * @param type       The notification class that should have been sent on it.
   * @param notifiable An optional recipient to additionally scope the assertion to.
   */
  assertSentOnChannel<T extends Notification>(
    channel: string,
    type: NotificationClass<T>,
    notifiable?: Notifiable,
  ): this {
    const candidates =
      notifiable === undefined
        ? this.sentNotifications(type)
        : this.matchingRecipient(notifiable, type)
    const count = candidates.filter((record) => record.channels.includes(channel)).length
    if (count === 0) {
      const scope = notifiable === undefined ? '' : ' to the given notifiable'
      throw new Error(
        `The expected [${type.name}] notification was not sent on channel [${channel}]${scope}.`,
      )
    }
    return this
  }

  /** Recordings of `type` to `notifiable` (matched by identity, then `getKey()`), narrowed by predicate. */
  private matchingRecipient<T extends Notification>(
    notifiable: Notifiable,
    type: NotificationClass<T>,
    predicate?: SentPredicate<T>,
  ): SentNotification[] {
    return this.sentNotifications(type, predicate).filter((record) =>
      sameRecipient(record.notifiable, notifiable),
    )
  }

  /** Capture one send: resolve each recipient's gated channels and append a {@link SentNotification}. */
  private record(
    notifiables: Notifiable | readonly Notifiable[],
    notification: Notification,
  ): void {
    const recipients = isNotifiableArray(notifiables) ? notifiables : [notifiables]
    for (const notifiable of recipients) {
      const channels = notification
        .via(notifiable)
        .filter((channel) => notification.shouldSend(notifiable, channel))
      ;(this.sent as SentNotification[]).push({ notifiable, notification, channels })
    }
  }
}

/**
 * Whether two recipients are "the same" for assertion purposes — by reference identity first, then by
 * equal `getKey()` when they are instances of the same class. Mirrors how Laravel matches the model a
 * notification was sent to.
 */
function sameRecipient(a: Notifiable, b: Notifiable): boolean {
  if (a === b) return true
  return a.constructor === b.constructor && a.getKey() === b.getKey()
}

/** Create a {@link FakeNotificationSender} — the `Notification::fake()` convenience factory equivalent. */
export function fake(): FakeNotificationSender {
  return new FakeNotificationSender()
}
