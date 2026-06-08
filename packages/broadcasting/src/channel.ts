/**
 * Broadcast channels — the `Illuminate\Broadcasting\Channel` family. A {@link Channel} is the
 * destination a broadcast event is published to; its {@link Channel.name} is the string put on the
 * wire and handed to the client-side broadcaster. {@link PrivateChannel} and {@link PresenceChannel}
 * prefix that wire name with `private-` / `presence-` exactly as Laravel does, which is also how the
 * authorization layer decides whether a channel needs an auth check.
 *
 * Channels are deterministic value objects — no clock, no I/O — so they are trivially comparable in
 * tests by their {@link Channel.name}.
 */

/**
 * A public broadcast channel — the `Illuminate\Broadcasting\Channel` equivalent. Its
 * {@link Channel.name} (the wire name) equals its {@link Channel.baseName}; a public channel needs no
 * authorization. {@link PrivateChannel} / {@link PresenceChannel} extend this with a name prefix.
 */
export class Channel {
  /**
   * @param baseName The channel's logical name without any visibility prefix, e.g. `orders.1`. For a
   *                 public channel this is also the wire name; subclasses prefix it.
   */
  constructor(private readonly baseName: string) {}

  /**
   * The wire name — the string broadcast to and matched against authorization patterns. For a public
   * channel this is the {@link Channel.baseName} unchanged; subclasses prepend their prefix.
   */
  name(): string {
    return this.baseName
  }

  /** The logical channel name without any visibility prefix — the `private-`/`presence-`-free name. */
  base(): string {
    return this.baseName
  }

  /** The wire name, so a channel stringifies to what goes on the wire (template-string friendly). */
  toString(): string {
    return this.name()
  }
}

/**
 * A private broadcast channel — the `Illuminate\Broadcasting\PrivateChannel` equivalent. Its
 * {@link PrivateChannel.name} is the base name prefixed with `private-`, and clients must pass an
 * authorization check (see the channel registry) before subscribing.
 */
export class PrivateChannel extends Channel {
  /** The wire name prefixed with `private-` — e.g. base `orders.1` becomes `private-orders.1`. */
  override name(): string {
    return `private-${this.base()}`
  }
}

/**
 * A presence broadcast channel — the `Illuminate\Broadcasting\PresenceChannel` equivalent. Its
 * {@link PresenceChannel.name} is the base name prefixed with `presence-`. Like a private channel it
 * requires authorization, and the auth callback's returned object becomes the member's presence data.
 */
export class PresenceChannel extends Channel {
  /** The wire name prefixed with `presence-` — e.g. base `room.1` becomes `presence-room.1`. */
  override name(): string {
    return `presence-${this.base()}`
  }
}

/**
 * Build a {@link Channel} of the given `visibility` for `baseName` — the convenience mirroring how
 * Laravel offers `new Channel`, `new PrivateChannel`, `new PresenceChannel`. Defaults to a public
 * channel.
 */
export function channel(baseName: string, visibility?: 'public' | 'private' | 'presence'): Channel {
  switch (visibility ?? 'public') {
    case 'private': {
      return new PrivateChannel(baseName)
    }
    case 'presence': {
      return new PresenceChannel(baseName)
    }
    default: {
      return new Channel(baseName)
    }
  }
}

/** Build a {@link PrivateChannel} for `baseName` — the `new PrivateChannel($name)` shorthand. */
export function privateChannel(baseName: string): PrivateChannel {
  return new PrivateChannel(baseName)
}

/** Build a {@link PresenceChannel} for `baseName` — the `new PresenceChannel($name)` shorthand. */
export function presenceChannel(baseName: string): PresenceChannel {
  return new PresenceChannel(baseName)
}

/** Normalise a single channel or a list of them into an array — the `broadcastOn` return shape. */
export function toChannelArray(channels: Channel | Channel[]): Channel[] {
  return Array.isArray(channels) ? channels : [channels]
}
