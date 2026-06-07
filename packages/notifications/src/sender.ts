/**
 * The notification dispatcher — the Laravel `Illuminate\Notifications\NotificationSender` /
 * `ChannelManager` equivalent. A {@link NotificationSender} holds a registry of named
 * {@link NotificationChannel}s and fans a notification out: for each recipient, it asks the
 * notification which channels apply (`via()`) and dispatches the payload down each one.
 *
 * {@link NotificationSender.send} accepts a single {@link Notifiable} or an array, so notifying many
 * recipients at once mirrors `Notification::send($users, ...)`. A channel name returned by `via()`
 * with no matching entry in the registry throws immediately — a misconfigured channel fails loudly
 * rather than dropping the delivery. Pair with {@link onDemand} to notify a raw address with no model.
 */

import type { NotificationChannel } from './channels'
import type { Notifiable } from './notifiable'
import type { Notification } from './notification'

/**
 * Narrow a single recipient vs. a list — a typed wrapper over `Array.isArray`, whose built-in
 * signature widens the array branch to `any[]`. Keeping the guard local preserves the element type.
 *
 * @param value A single {@link Notifiable} or a readonly array of them.
 */
function isNotifiableArray(
  value: Notifiable | readonly Notifiable[],
): value is readonly Notifiable[] {
  return Array.isArray(value)
}

/**
 * `NotificationSender` — dispatches notifications across channels, the
 * `Illuminate\Notifications\NotificationSender` equivalent. Constructed with a `{ name: channel }`
 * registry; {@link NotificationSender.send} routes each recipient's notification to the channels its
 * `via()` names.
 */
export class NotificationSender {
  /**
   * @param channels A `{ channelName: NotificationChannel }` registry — the channels `via()` may
   *                 name (e.g. `{ mail: new MailChannel(...), database: new DatabaseChannel(...) }`).
   */
  constructor(private readonly channels: Readonly<Record<string, NotificationChannel>>) {}

  /**
   * Send `notification` to one or many recipients — the `Notification::send` equivalent. For each
   * {@link Notifiable}, resolves the channels via {@link Notification.via} and dispatches down each.
   * Recipients are processed in order, and channels per recipient in the order `via()` returns them.
   *
   * @param notifiables A single recipient or an array of them.
   * @param notification The notification to deliver.
   * @throws If `via()` names a channel absent from the registry passed to the constructor.
   */
  async send(
    notifiables: Notifiable | readonly Notifiable[],
    notification: Notification,
  ): Promise<void> {
    const recipients: readonly Notifiable[] = isNotifiableArray(notifiables)
      ? notifiables
      : [notifiables]
    for (const notifiable of recipients) {
      for (const channelName of notification.via(notifiable)) {
        await this.channelFor(channelName).send(notifiable, notification)
      }
    }
  }

  /**
   * Resolve a channel name to its registered {@link NotificationChannel} — the `ChannelManager`
   * `driver($name)` equivalent. Throws a descriptive {@link Error} when no channel is registered
   * under `name`, naming the unknown channel and the ones that are available.
   *
   * @param name The channel name returned by a notification's `via()`.
   */
  private channelFor(name: string): NotificationChannel {
    const channel = Object.hasOwn(this.channels, name) ? this.channels[name] : undefined
    if (channel === undefined) {
      const available = Object.keys(this.channels).join(', ') || '(none)'
      throw new Error(
        `No notification channel registered for [${name}]. Available channels: ${available}.`,
      )
    }
    return channel
  }
}
