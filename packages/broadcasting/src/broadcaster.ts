/**
 * Broadcastable events and the broadcaster drivers
 * (`ShouldBroadcast` / `ShouldBroadcastNow` / `Broadcaster`) plus the `LogBroadcaster`,
 * `NullBroadcaster`, and the testing `BroadcastFake` equivalents.
 *
 * An event opts into broadcasting by implementing {@link ShouldBroadcast}: it names the
 * {@link Channel}(s) it goes out on and, optionally, the wire event name ({@link broadcastAs}) and
 * payload ({@link broadcastWith}). {@link eventName} / {@link eventPayload} resolve those with the
 * the usual defaults (the constructor name, and `{}`). A {@link Broadcaster} takes the resolved
 * channels, name, and payload and publishes them; the drivers here log, discard, or record.
 */

import type { Channel } from './channel'

/**
 * An event that should be broadcast.  Implement it to publish an event to one or more {@link Channel}s when it is
 * {@link broadcast}. {@link broadcastAs} / {@link broadcastWith} are optional and fall back to the
 * constructor name and an empty payload via {@link eventName} / {@link eventPayload}.
 */
export interface ShouldBroadcast {
  /** The channel or channels the event is broadcast on - the `broadcastOn()` method. */
  broadcastOn(): Channel | Channel[]
  /** Optional wire event name; defaults to the constructor name - the `broadcastAs()` method. */
  broadcastAs?(): string
  /** Optional broadcast payload; defaults to `{}` - the `broadcastWith()` method. */
  broadcastWith?(): Record<string, unknown>
}

/**
 * Marker for an event that must broadcast synchronously rather than via the queue.
 * Expressed as a sub-interface so
 * it is structurally a {@link ShouldBroadcast}; {@link isShouldBroadcastNow} narrows to it.
 */
export interface ShouldBroadcastNow extends ShouldBroadcast {
  /** Branded flag distinguishing `ShouldBroadcastNow` from a plain {@link ShouldBroadcast}. */
  readonly [SHOULD_BROADCAST_NOW]: true
}

/**
 * Property key marking an event as "broadcast now" - the `ShouldBroadcastNow` interface equivalent,
 * a branded flag because Plinth events are plain objects rather than marker-interface classes. Set it
 * to `true` (most simply via {@link broadcastNow}) so Plinth broadcasts the event inline.
 */
export const SHOULD_BROADCAST_NOW: unique symbol = Symbol('plinth.broadcasting.shouldBroadcastNow')

/**
 * Brand `event` as {@link ShouldBroadcastNow} so it broadcasts inline rather than via the queue - the
 * `implements ShouldBroadcastNow` equivalent for a plain event object. Returns the same object,
 * narrowed, with the {@link SHOULD_BROADCAST_NOW} flag set.
 */
export function broadcastNow<T extends ShouldBroadcast>(event: T): T & ShouldBroadcastNow {
  return Object.assign(event, { [SHOULD_BROADCAST_NOW]: true as const })
}

/** Whether `event` is marked {@link ShouldBroadcastNow} and should be broadcast synchronously. */
export function isShouldBroadcastNow(event: ShouldBroadcast): event is ShouldBroadcastNow {
  return (event as Partial<ShouldBroadcastNow>)[SHOULD_BROADCAST_NOW] === true
}

/**
 * Whether `value` looks like a {@link ShouldBroadcast} - an object exposing a `broadcastOn` method.
 * The runtime guard for `instanceof ShouldBroadcast`, which has no analogue for a structural type.
 */
export function isShouldBroadcast(value: unknown): value is ShouldBroadcast {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { broadcastOn?: unknown }).broadcastOn === 'function'
  )
}

/**
 * The wire event name for `event` - its {@link ShouldBroadcast.broadcastAs} when defined, otherwise
 * the constructor name. Mirrors the usual `broadcastAs() ?: get_class($event)` default (Plinth uses
 * the short constructor name rather than the fully-qualified class name).
 */
export function eventName(event: ShouldBroadcast): string {
  const named = event.broadcastAs?.()
  if (named !== undefined && named !== '') return named
  return event.constructor.name
}

/**
 * The broadcast payload for `event` - its {@link ShouldBroadcast.broadcastWith} when defined,
 * otherwise an empty object. Mirrors the usual `broadcastWith() ?: []` default.
 */
export function eventPayload(event: ShouldBroadcast): Record<string, unknown> {
  return event.broadcastWith?.() ?? {}
}

/** The channels `event` broadcasts on, always as an array - {@link ShouldBroadcast.broadcastOn}. */
export function eventChannels(event: ShouldBroadcast): Channel[] {
  const channels = event.broadcastOn()
  return Array.isArray(channels) ? channels : [channels]
}

/**
 * A broadcaster - (publish side). It
 * takes the resolved `channels`, the wire `event` name, and the `payload`, and publishes the event.
 * May be synchronous or asynchronous; callers await the result so they need not care which.
 */
export interface Broadcaster {
  /** Publish `event` with `payload` to every channel in `channels`. The `broadcast()` method. */
  broadcast(
    channels: Channel[],
    event: string,
    payload: Record<string, unknown>,
  ): void | Promise<void>
}

/**
 * The slice of `@plinthjs/websockets`' `WebSocketServer` the {@link WebSocketBroadcaster} needs.
 * Declared structurally so this package stays free of a dependency on the websocket server; the real
 * server (and any test double) satisfies it.
 */
export interface WebSocketPublisher {
  /** Deliver `event` with `data` to every subscriber of `channel`; returns how many received it. */
  broadcast(channel: string, event: string, data?: unknown): number
}

/**
 * `WebSocketBroadcaster` - the driver that bridges broadcasting to a WebSocket server. Each
 * {@link Channel} is published under its wire name (`private-`/`presence-` prefixes included), so a
 * client subscribed to that name receives `{ event, channel, data }`.
 *
 * @example
 * ```ts
 * const server = new WebSocketServer()
 * const manager = new BroadcastManager({
 *   default: 'ws',
 *   drivers: { ws: () => new WebSocketBroadcaster(server) },
 * })
 * ```
 */
export class WebSocketBroadcaster implements Broadcaster {
  /** @param server The WebSocket server (or anything with its `broadcast(channel, event, data)`). */
  constructor(private readonly server: WebSocketPublisher) {}

  /** Publish to each channel's wire name through the server. */
  broadcast(channels: Channel[], event: string, payload: Record<string, unknown>): void {
    for (const channel of channels) this.server.broadcast(channel.name(), event, payload)
  }
}

/** One broadcast captured by a {@link BroadcastFake} - the channels, event name, and payload. */
export interface RecordedBroadcast {
  /** The wire names of the channels the event went out on. */
  readonly channels: string[]
  /** The wire event name broadcast. */
  readonly event: string
  /** The payload the event was broadcast with. */
  readonly payload: Record<string, unknown>
}

/** A predicate refining a {@link BroadcastFake} assertion by inspecting the recorded broadcast. */
export type BroadcastPredicate = (broadcast: RecordedBroadcast) => boolean

/** Either a wire event name or a {@link BroadcastPredicate} - what the `assert*` helpers accept. */
export type EventOrPredicate = string | BroadcastPredicate

/** The line a {@link LogBroadcaster} writes per broadcast - the injected sink's input. */
export type BroadcastSink = (line: string) => void

/**
 * `LogBroadcaster` - writes a formatted line per broadcast through an injected sink.
 * Publishes nothing over the wire;
 * it records that a broadcast would have happened. The sink defaults to nothing being written only
 * when one is supplied - pass `console.log` to see lines on stdout.
 */
export class LogBroadcaster implements Broadcaster {
  private readonly sink: BroadcastSink

  /** @param sink Receives one formatted line per broadcast - e.g. `console.log`. */
  constructor(sink: BroadcastSink) {
    this.sink = sink
  }

  /** Write a `Broadcasting [event] on channels [a, b] with payload {...}` line through the sink. */
  broadcast(channels: Channel[], event: string, payload: Record<string, unknown>): void {
    const names = channels.map((channel) => channel.name()).join(', ')
    this.sink(
      `Broadcasting [${event}] on channels [${names}] with payload ${JSON.stringify(payload)}`,
    )
  }
}

/**
 * `NullBroadcaster` - discards every broadcast. The no-op driver: events resolve their channels/name/payload as usual
 * but nothing is published. Useful as the default when broadcasting is disabled.
 */
export class NullBroadcaster implements Broadcaster {
  /** Accept and discard the broadcast. No-op. */
  broadcast(_channels: Channel[], _event: string, _payload: Record<string, unknown>): void {
    // Intentionally empty - the null driver publishes nothing.
  }
}

/**
 * `BroadcastFake` - records broadcasts instead of publishing them, the testing double for a
 * {@link Broadcaster} (the `Broadcast::fake()` / `BroadcastEvent` recording equivalent). Substitute
 * it for a real broadcaster in tests, then verify what was broadcast with the `assert*` helpers
 * (each throws on failure) or inspect {@link BroadcastFake.broadcasts} directly. Also exported as
 * {@link ArrayBroadcaster}.
 */
export class BroadcastFake implements Broadcaster {
  /** Every broadcast captured by {@link BroadcastFake.broadcast}, in order. */
  private readonly recorded: RecordedBroadcast[] = []

  /** Record the broadcast instead of publishing it - channels are stored as their wire names. */
  broadcast(channels: Channel[], event: string, payload: Record<string, unknown>): void {
    this.recorded.push({
      channels: channels.map((channel) => channel.name()),
      event,
      payload,
    })
  }

  /** A snapshot copy of every recorded broadcast, in order - the `broadcasts()` accessor. */
  broadcasts(): RecordedBroadcast[] {
    return [...this.recorded]
  }

  /** Recorded broadcasts matching `matcher` (a wire event name, or a predicate over the record). */
  private matching(matcher: EventOrPredicate): RecordedBroadcast[] {
    const predicate: BroadcastPredicate =
      typeof matcher === 'string' ? (broadcast) => broadcast.event === matcher : matcher
    return this.recorded.filter((broadcast) => predicate(broadcast))
  }

  /** A human label for `matcher` in assertion messages - the event name, or `the given predicate`. */
  private static label(matcher: EventOrPredicate): string {
    return typeof matcher === 'string' ? `[${matcher}]` : 'the given predicate'
  }

  /**
   * Assert at least one broadcast matched `matcher` (a wire event name or predicate) - the
   * `assertBroadcasted` equivalent. Throws when none matched. Returns `this` for chaining.
   */
  assertBroadcasted(matcher: EventOrPredicate): this {
    if (this.matching(matcher).length === 0) {
      throw new Error(
        `Expected ${BroadcastFake.label(matcher)} to have been broadcast, but it was not.`,
      )
    }
    return this
  }

  /**
   * Assert no broadcast matched `matcher` (a wire event name or predicate) - the
   * `assertNotBroadcasted` equivalent. Throws when one or more matched. Returns `this`.
   */
  assertNotBroadcasted(matcher: EventOrPredicate): this {
    const count = this.matching(matcher).length
    if (count > 0) {
      throw new Error(
        `Expected ${BroadcastFake.label(matcher)} not to have been broadcast, but it was ${count} time(s).`,
      )
    }
    return this
  }

  /** Assert nothing at all was broadcast - the `assertNothingBroadcasted` equivalent. Throws if any. */
  assertNothingBroadcasted(): this {
    if (this.recorded.length > 0) {
      const names = [...new Set(this.recorded.map((broadcast) => broadcast.event))].join(', ')
      throw new Error(
        `Expected nothing to have been broadcast, but ${this.recorded.length} broadcast(s) were: [${names}].`,
      )
    }
    return this
  }

  /**
   * Assert at least one broadcast went out on the channel named `channelName` - optionally also
   * matching `matcher` (a wire event name or predicate). The `assertBroadcastedOn` equivalent.
   * Throws when none matched. Returns `this`.
   */
  assertBroadcastedOn(channelName: string, matcher?: EventOrPredicate): this {
    const onChannel = this.recorded.filter((broadcast) => broadcast.channels.includes(channelName))
    const matched =
      matcher === undefined
        ? onChannel
        : onChannel.filter((broadcast) =>
            typeof matcher === 'string' ? broadcast.event === matcher : matcher(broadcast),
          )
    if (matched.length === 0) {
      const suffix = matcher === undefined ? '' : ` matching ${BroadcastFake.label(matcher)}`
      throw new Error(
        `Expected a broadcast on channel [${channelName}]${suffix}, but none was recorded.`,
      )
    }
    return this
  }
}

/**
 * `ArrayBroadcaster` - alias of {@link BroadcastFake}, the in-memory recording driver registered as
 * the `array` driver on the {@link BroadcastManager}. Same recording behaviour and assertions.
 */
export { BroadcastFake as ArrayBroadcaster }
