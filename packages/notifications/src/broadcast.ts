/**
 * The broadcast channel — the Laravel `Illuminate\Notifications\Channels\BroadcastChannel` /
 * `BroadcastNotificationCreated` equivalent. A {@link BroadcastChannel} takes a notification's
 * broadcast payload ({@link Notification.toBroadcast}, a {@link BroadcastMessage}) and pushes it
 * through an injected structural {@link Broadcaster} seam — any
 * `{ broadcast(channels, event, payload) }` (a websocket server, an event bus bridge, a test fake)
 * plugs in, so nothing here is bound to a concrete realtime backend.
 *
 * Channel names resolve from the recipient: `routeNotificationFor('broadcast')` may return one
 * name or a list (the `receivesBroadcastNotificationsOn()` equivalent); when it returns nothing,
 * the conventional private channel `notifiable.{key}` is used — Laravel's
 * `App.Models.User.{id}` convention, condensed.
 */

import type { NotificationChannel } from './channels'
import type { Notifiable } from './notifiable'
import type { Notification } from './notification'

/**
 * The delivery seam a {@link BroadcastChannel} pushes through — a structural slice of a realtime
 * broadcaster. Implement it with any backend; the channel awaits the result, so async transports
 * are first-class and synchronous fakes need no ceremony.
 */
export interface Broadcaster {
  /**
   * Push one event onto the named channels.
   *
   * @param channels The channel names to broadcast on.
   * @param event    The event name (the notification's class name).
   * @param payload  The event payload — the broadcast data plus a `type` discriminator.
   */
  broadcast(
    channels: string[],
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> | void
}

/**
 * `BroadcastMessage` — the broadcastable payload value object, the Laravel
 * `Illuminate\Notifications\Messages\BroadcastMessage` equivalent. A notification's
 * {@link Notification.toBroadcast} returns one; the default wraps `toArray()`, exactly as Laravel
 * falls back when no `toBroadcast` is written.
 */
export class BroadcastMessage {
  /**
   * @param data The payload to broadcast.
   */
  constructor(readonly data: Record<string, unknown>) {}
}

/**
 * `BroadcastChannel` — delivers notifications over a realtime broadcaster, the
 * `Illuminate\Notifications\Channels\BroadcastChannel` equivalent. Resolves the recipient's
 * broadcast channels, builds the payload via {@link Notification.toBroadcast}, stamps the
 * notification's class name on it as `type` (Laravel's broadcast `type` field), and hands
 * everything to the injected {@link Broadcaster}.
 */
export class BroadcastChannel implements NotificationChannel {
  /**
   * @param broadcaster The realtime seam events are pushed through.
   */
  constructor(private readonly broadcaster: Broadcaster) {}

  /**
   * Broadcast `notification` for `notifiable` — the `BroadcastChannel::send` equivalent. The event
   * name is the notification's class name (the `broadcastType()` default).
   *
   * @param notifiable   The recipient whose broadcast channels are resolved.
   * @param notification The notification supplying the {@link BroadcastMessage}.
   */
  async send(notifiable: Notifiable, notification: Notification): Promise<void> {
    const message = notification.toBroadcast(notifiable)
    const type = notification.constructor.name
    await this.broadcaster.broadcast(resolveChannels(notifiable), type, {
      ...message.data,
      type,
    })
  }
}

/**
 * Resolve the broadcast channel names for a recipient: `routeNotificationFor('broadcast')` may
 * return a single name or a list of them; anything else falls back to the conventional private
 * channel `notifiable.{key}`.
 */
function resolveChannels(notifiable: Notifiable): string[] {
  const route = notifiable.routeNotificationFor('broadcast')
  if (typeof route === 'string') return [route]
  if (isStringArray(route)) return [...route]
  return [`notifiable.${String(notifiable.getKey())}`]
}

/** Whether `value` is an array of channel-name strings. */
function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}
