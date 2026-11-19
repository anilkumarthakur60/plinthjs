/**
 * The broadcast channel - the `BroadcastNotificationCreated` equivalent. A {@link BroadcastChannel} takes a notification's
 * broadcast payload ({@link Notification.toBroadcast}, a {@link BroadcastMessage}) and pushes it
 * through an injected structural {@link Broadcaster} seam - any
 * `{ broadcast(channels, event, payload) }` (a websocket server, an event bus bridge, a test fake)
 * plugs in, so nothing here is bound to a concrete realtime backend.
 *
 * Channel names resolve from the recipient: `routeNotificationFor('broadcast')` may return one
 * name or a list (the `receivesBroadcastNotificationsOn()` equivalent); when it returns nothing,
 * the usual private channel `notifiable.{key}` is used - the `App.Models.User.{id}` convention, condensed.
 */

import type { NotificationChannel } from './channels'
import type { Notifiable } from './notifiable'
import type { Notification } from './notification'

/**
 * The delivery seam a {@link BroadcastChannel} pushes through - a structural slice of a realtime
 * broadcaster. Implement it with any backend; the channel awaits the result, so async transports
 * are first-class and synchronous fakes need no ceremony.
 */
export interface Broadcaster {
  /**
   * Push one event onto the named channels.
   *
   * @param channels The channel names to broadcast on.
   * @param event    The event name (the notification's class name).
   * @param payload  The event payload - the broadcast data plus a `type` discriminator.
   */
  broadcast(
    channels: string[],
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> | void
}

/**
 * A channel object as `@plinthjs/broadcasting` models it - all a driver needs is its wire
 * {@link NamedChannel.name | name}. Declared structurally so this package does not import the
 * broadcasting package; a real `Channel` satisfies it.
 */
export interface NamedChannel {
  /** The wire name, e.g. `private-orders.1`. */
  name(): string
  /** The name without any `private-`/`presence-` prefix. */
  base(): string
  /** The wire name. */
  toString(): string
}

/**
 * The delivery seam for brokers that take channel objects instead of plain names - the shape of
 * `@plinthjs/broadcasting`'s `Broadcaster`, so a driver from its `BroadcastManager` plugs in
 * directly. Method parameter bivariance lets `Broadcaster.broadcast(channels: Channel[], ...)`
 * satisfy this without an adapter.
 */
export interface ChannelObjectBroadcaster {
  /** Push one event onto the named channel objects. */
  broadcast(
    channels: NamedChannel[],
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> | void
}

/** Options for a {@link BroadcastChannel}. */
export interface BroadcastChannelOptions {
  /**
   * Set when the broadcaster takes channel objects (`@plinthjs/broadcasting`'s drivers) rather than
   * plain name strings. The channel then hands it {@link NamedChannel} objects built from the
   * resolved names. Defaults to `false` (names as `string[]`).
   */
  channelObjects?: boolean
}

/**
 * `BroadcastMessage` - the broadcastable payload value object. A notification's
 * {@link Notification.toBroadcast} returns one; the default wraps `toArray()`, exactly as most frameworks fall back when no `toBroadcast` is written.
 */
export class BroadcastMessage {
  /**
   * @param data The payload to broadcast.
   */
  constructor(readonly data: Record<string, unknown>) {}
}

/**
 * `BroadcastChannel` - delivers notifications over a realtime broadcaster.
 * Resolves the recipient's
 * broadcast channels, builds the payload via {@link Notification.toBroadcast}, stamps the
 * notification's class name on it as `type`, and hands
 * everything to the injected {@link Broadcaster}.
 */
export class BroadcastChannel implements NotificationChannel {
  /**
   * @param broadcaster The realtime seam events are pushed through: a name-based
   *                    {@link Broadcaster}, or with `{ channelObjects: true }` a
   *                    {@link ChannelObjectBroadcaster} such as a `@plinthjs/broadcasting` driver.
   * @param options     See {@link BroadcastChannelOptions}.
   */
  constructor(
    private readonly broadcaster: Broadcaster | ChannelObjectBroadcaster,
    private readonly options: BroadcastChannelOptions = {},
  ) {}

  /**
   * Broadcast `notification` for `notifiable` - the `BroadcastChannel::send` equivalent. The event
   * name is the notification's class name (the `broadcastType()` default).
   *
   * @param notifiable   The recipient whose broadcast channels are resolved.
   * @param notification The notification supplying the {@link BroadcastMessage}.
   */
  async send(notifiable: Notifiable, notification: Notification): Promise<void> {
    const message = notification.toBroadcast(notifiable)
    const type = notification.constructor.name
    const names = resolveChannels(notifiable)
    const payload = { ...message.data, type }
    if (this.options.channelObjects === true) {
      await (this.broadcaster as ChannelObjectBroadcaster).broadcast(
        names.map((name) => toNamedChannel(name)),
        type,
        payload,
      )
      return
    }
    await (this.broadcaster as Broadcaster).broadcast(names, type, payload)
  }
}

/** Build a {@link NamedChannel} for a wire name, deriving the base name by dropping the prefix. */
function toNamedChannel(name: string): NamedChannel {
  const base = name.replace(/^(?:private|presence)-/, '')
  return { name: () => name, base: () => base, toString: () => name }
}

/**
 * Resolve the broadcast channel names for a recipient: `routeNotificationFor('broadcast')` may
 * return a single name or a list of them; anything else falls back to the usual private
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
