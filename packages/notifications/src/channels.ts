/**
 * The delivery channels — the Laravel `Illuminate\Notifications\Channels\*` equivalents. A
 * {@link NotificationChannel} takes a built {@link Notification} plus its {@link Notifiable} and
 * actually delivers it; the {@link NotificationSender} owns a registry of these keyed by the channel
 * names a notification's `via()` returns.
 *
 * Three channels ship here. {@link ArrayChannel} is the test double — it records every send into a
 * public `sent` array instead of delivering, mirroring Laravel's `Notification::fake()`.
 * {@link DatabaseChannel} persists `notification.toDatabase()` through an injected store, and
 * {@link MailChannel} renders `notification.toMail()` and hands it to an injected transport. Both
 * real channels take their I/O as a dependency so nothing here is bound to a concrete backend.
 */

import type { MailMessage } from './mail-message'
import type { Notifiable } from './notifiable'
import type { Notification } from './notification'

/**
 * `NotificationChannel` — a single delivery channel, the `Illuminate\Notifications\Channels` contract
 * (the per-driver `send($notifiable, $notification)` method). Implementations resolve the recipient's
 * route via {@link Notifiable.routeNotificationFor} and deliver the channel's payload.
 */
export interface NotificationChannel {
  /**
   * Deliver `notification` to `notifiable` on this channel — the `Channel::send` equivalent.
   *
   * @param notifiable   The recipient to deliver to.
   * @param notification The notification carrying the per-channel payload builders.
   */
  send(notifiable: Notifiable, notification: Notification): Promise<void>
}

/** One recorded delivery captured by an {@link ArrayChannel}, for test assertions. */
export interface RecordedNotification {
  /** The recipient the notification was "sent" to. */
  notifiable: Notifiable
  /** The notification instance that was dispatched. */
  notification: Notification
  /** The array payload (`notification.toArray(notifiable)`) at send time. */
  payload: Record<string, unknown>
}

/**
 * `ArrayChannel` — an in-memory channel that records instead of delivering, the test-double behind
 * Laravel's `Notification::fake()`. Every {@link ArrayChannel.send} appends a {@link RecordedNotification}
 * to the public readonly {@link ArrayChannel.sent} array, so tests can assert what would have gone out.
 */
export class ArrayChannel implements NotificationChannel {
  /** Every delivery recorded so far, in send order — read this in tests to assert dispatches. */
  readonly sent: readonly RecordedNotification[] = []

  /**
   * Record the would-be delivery of `notification` to `notifiable` — captures the array payload via
   * {@link Notification.toArray} and appends a {@link RecordedNotification} to {@link ArrayChannel.sent}.
   *
   * @param notifiable   The recipient.
   * @param notification The notification being recorded.
   */
  async send(notifiable: Notifiable, notification: Notification): Promise<void> {
    ;(this.sent as RecordedNotification[]).push({
      notifiable,
      notification,
      payload: notification.toArray(notifiable),
    })
  }
}

/** A row a {@link DatabaseChannel} persists — the `notifications` table shape, in miniature. */
export interface DatabaseNotificationRecord {
  /** The primary key of the recipient (`notifiable.getKey()`). */
  notifiableKey: string | number
  /** The notification's class name, mirroring Laravel's stored `type` column. */
  type: string
  /** The serialised payload, from {@link Notification.toDatabase}. */
  data: Record<string, unknown>
}

/**
 * The persistence seam for {@link DatabaseChannel} — the injected store it writes rows through. A
 * thin stand-in for the Eloquent `notifications` table; provide any backend with an `insert`.
 */
export interface DatabaseNotificationStore {
  /**
   * Persist one notification row.
   *
   * @param record The row to insert.
   */
  insert(record: DatabaseNotificationRecord): Promise<void>
}

/**
 * `DatabaseChannel` — persists notifications, the `Illuminate\Notifications\Channels\DatabaseChannel`
 * equivalent. {@link DatabaseChannel.send} builds the row from {@link Notification.toDatabase} (which
 * defaults to `toArray`) and writes it through the injected {@link DatabaseNotificationStore}.
 */
export class DatabaseChannel implements NotificationChannel {
  /**
   * @param store The persistence backend rows are inserted through.
   */
  constructor(private readonly store: DatabaseNotificationStore) {}

  /**
   * Persist `notification` for `notifiable` — stamps the recipient's key and the notification's
   * class name, serialises via {@link Notification.toDatabase}, and inserts the row.
   *
   * @param notifiable   The recipient whose key the row is stamped with.
   * @param notification The notification being stored.
   */
  async send(notifiable: Notifiable, notification: Notification): Promise<void> {
    await this.store.insert({
      notifiableKey: notifiable.getKey(),
      type: notification.constructor.name,
      data: notification.toDatabase(notifiable),
    })
  }
}

/**
 * The delivery seam for {@link MailChannel} — the injected mail transport it hands rendered messages
 * to. A thin stand-in for Laravel's `Mailer`; provide any transport with a `send`.
 */
export interface MailTransport {
  /**
   * Deliver a rendered mail message to a recipient.
   *
   * @param to      The recipient's mail route (from `routeNotificationFor('mail')`).
   * @param message The built {@link MailMessage} to deliver.
   */
  send(to: unknown, message: MailMessage): Promise<void>
}

/**
 * `MailChannel` — sends email notifications, the `Illuminate\Notifications\Channels\MailChannel`
 * equivalent. {@link MailChannel.send} builds the message via {@link Notification.toMail}, resolves
 * the recipient's `mail` route, and hands both to the injected {@link MailTransport}.
 */
export class MailChannel implements NotificationChannel {
  /**
   * @param transport The mail transport built messages are delivered through.
   */
  constructor(private readonly transport: MailTransport) {}

  /**
   * Deliver `notification` to `notifiable` by email — resolves the `mail` route via
   * {@link Notifiable.routeNotificationFor}, builds the {@link MailMessage} via
   * {@link Notification.toMail}, and forwards both to the transport.
   *
   * @param notifiable   The recipient whose `mail` route is resolved.
   * @param notification The notification supplying the {@link MailMessage}.
   */
  async send(notifiable: Notifiable, notification: Notification): Promise<void> {
    const to = notifiable.routeNotificationFor('mail')
    await this.transport.send(to, notification.toMail(notifiable))
  }
}
