/**
 * The WebSocket server and Pusher-style channel protocol on
 * Node's `node:http` + the frame codec in this package. Dependency-free.
 *
 * ## Protocol (Pusher channels)
 * Every message is JSON `{ event, data?, channel? }`. On connect the server sends
 * `pusher:connection_established` carrying a socket id. Clients then exchange:
 *
 * - `pusher:subscribe` `{ channel }` → server adds the connection and replies
 *   `pusher_internal:subscription_succeeded` on that channel.
 * - `pusher:unsubscribe` `{ channel }` → server removes the connection from the channel.
 * - `pusher:ping` → server replies `pusher:pong`.
 * - `client-*` events → re-broadcast to the *other* members of the named channel (client events).
 *
 * Server-originated broadcasts use {@link WebSocketServer.broadcast}, which delivers
 * `{ event, channel, data }` to every subscriber of a channel - this is what the broadcasting layer
 * (`@plinthjs/broadcasting`'s WebSocket driver) calls.
 *
 * ## Auth and presence
 * Pusher private (`private-`) and presence (`presence-`) channels require the client to present an
 * HMAC signature on subscribe. The server leaves verification to
 * {@link WebSocketServerOptions.authorizeSubscription}, which may be async and receives the
 * connection, the channel name and the client's `auth` string; without it every subscription is
 * accepted.
 *
 * Presence channels track members. The member identity comes from the authorize hook when it
 * returns a `{ user_id, user_info }` object, otherwise from the client's `channel_data`
 * (`{ user_id, user_info }`), otherwise the connection's socket id is the user id. The
 * `pusher_internal:subscription_succeeded` payload then carries the current member list
 * (`presence.count/ids/hash` in the Pusher shape, plus a `members` array), existing members get
 * `pusher_internal:member_added`, and `pusher_internal:member_removed` fires when the last
 * connection of a user leaves (unsubscribe or disconnect).
 */

import { Connection } from './connection'
import { decodeFrames, OPCODES } from './frame'
import { HandshakeError, upgrade } from './handshake'

import type { SocketLike } from './connection'
import type { Frame } from './frame'
import type { IncomingMessage, Server as HttpServer } from 'node:http'
import type { Duplex } from 'node:stream'

/** A parsed inbound protocol message. All fields beyond `event` are optional. */
export interface ClientMessage {
  /** The event name, e.g. `pusher:subscribe` or `client-typing`. */
  event: string
  /** The event payload. For subscribe/unsubscribe it carries `{ channel }`. */
  data?: unknown
  /** The channel a `client-*` event targets (top-level, per the Pusher client-event shape). */
  channel?: string
}

/** The `{ channel }` shape carried by subscribe/unsubscribe `data`. */
interface SubscriptionData {
  channel?: unknown
  auth?: unknown
}

/** A member of a presence channel, as announced to the other members. */
export interface PresenceMember {
  /** Stable identifier of the user (the same user on two tabs is one member). Always a string. */
  user_id: string
  /** Optional free-form data shown to the other members, e.g. a display name. */
  user_info?: unknown
}

/**
 * Decision returned by an {@link WebSocketServerOptions.authorizeSubscription} hook. Returning `false`
 * (or a rejection) declines the subscription; `true` accepts it.
 */
export type SubscriptionDecision = boolean | { user_id: string | number; user_info?: unknown }

/** Construction options for {@link WebSocketServer}. */
export interface WebSocketServerOptions {
  /**
   * Optional authorisation seam for `private-`/`presence-` channels. Invoked on every
   * `pusher:subscribe` and may be async. It receives the connection, the channel name and the
   * client's `auth` string. Return `false` (or reject) to decline (the client gets a `pusher:error`),
   * `true` to accept, or for a presence channel a `{ user_id, user_info }` object to also set who the
   * member is. When omitted, all subscriptions are accepted. This is where the Pusher HMAC
   * signature would be verified against the app secret.
   */
  authorizeSubscription?: (
    connection: Connection,
    channel: string,
    auth: string | undefined,
  ) => SubscriptionDecision | Promise<SubscriptionDecision>
}

/**
 * Tracks the `channel → Set<Connection>` mapping and offers the membership operations the protocol
 * needs. Kept separate from {@link WebSocketServer} so the
 * routing logic is unit-testable without a transport.
 */
export class ChannelManager {
  private readonly channels = new Map<string, Set<Connection>>()

  /** Add `connection` to `channel`, creating the channel set on first subscriber. */
  subscribe(channel: string, connection: Connection): void {
    let members = this.channels.get(channel)
    if (members === undefined) {
      members = new Set<Connection>()
      this.channels.set(channel, members)
    }
    members.add(connection)
    connection.channels.add(channel)
  }

  /** Remove `connection` from `channel`, dropping the channel entirely once it is empty. */
  unsubscribe(channel: string, connection: Connection): void {
    const members = this.channels.get(channel)
    if (members === undefined) return
    members.delete(connection)
    connection.channels.delete(channel)
    if (members.size === 0) this.channels.delete(channel)
  }

  /** Remove `connection` from every channel it belongs to (used on disconnect). */
  unsubscribeAll(connection: Connection): void {
    // Snapshot first: `unsubscribe` mutates `connection.channels`, which we cannot do mid-iteration.
    const channels = [...connection.channels]
    for (const channel of channels) this.unsubscribe(channel, connection)
  }

  /** The current members of `channel` (empty set if none). The returned set is a copy. */
  members(channel: string): Set<Connection> {
    const members = this.channels.get(channel)
    return members === undefined ? new Set<Connection>() : new Set(members)
  }

  /** How many connections are subscribed to `channel`. */
  count(channel: string): number {
    return this.channels.get(channel)?.size ?? 0
  }

  /** Every channel that currently has at least one subscriber. */
  channelNames(): string[] {
    return [...this.channels.keys()]
  }
}

/** Try to parse an inbound frame payload as a protocol message; returns `null` on malformed JSON. */
function parseMessage(payload: Buffer): ClientMessage | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(payload.toString('utf8'))
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const event = (parsed as { event?: unknown }).event
  if (typeof event !== 'string') return null
  return parsed as ClientMessage
}

/** Pull a string `channel` out of a message's `data` (subscribe/unsubscribe), if present. */
function channelOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const channel = (data as SubscriptionData).channel
  return typeof channel === 'string' ? channel : undefined
}

/** Pull the optional `auth` signature string out of a subscribe message's `data`. */
function authOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const auth = (data as SubscriptionData).auth
  return typeof auth === 'string' ? auth : undefined
}

/** Pull the presence member out of a subscribe message's `channel_data` (object or JSON string). */
function memberOf(data: unknown, fallbackId: string): PresenceMember {
  if (typeof data === 'object' && data !== null) {
    let raw = (data as { channel_data?: unknown }).channel_data
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw)
      } catch {
        raw = undefined
      }
    }
    if (typeof raw === 'object' && raw !== null) {
      const id = (raw as { user_id?: unknown }).user_id
      if (typeof id === 'string' || typeof id === 'number') {
        return { user_id: String(id), user_info: (raw as { user_info?: unknown }).user_info }
      }
    }
  }
  return { user_id: fallbackId }
}

/** Whether `value` is a promise-like (the authorize hook may be async). */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as { then?: unknown } | null)?.then === 'function'
}

/** The fragments of a message being reassembled from continuation frames. */
interface Fragments {
  opcode: number
  chunks: Buffer[]
}

/**
 * A WebSocket server speaking the Pusher channel protocol Attach it
 * to a `node:http` server with {@link attach}, or drive it directly in tests by handing
 * {@link handleConnection} a fake socket.
 */
export class WebSocketServer {
  /** The channel membership registry. Exposed for inspection/tests. */
  readonly channels: ChannelManager = new ChannelManager()

  /** All currently open connections, keyed by socket id. */
  readonly connections: Map<string, Connection> = new Map<string, Connection>()

  private readonly options: WebSocketServerOptions

  /** Presence members per channel, keyed by connection id. */
  private readonly presence = new Map<string, Map<string, PresenceMember>>()

  /** In-progress fragmented messages per connection. */
  private readonly fragments = new WeakMap<Connection, Fragments>()

  constructor(options?: WebSocketServerOptions) {
    this.options = options ?? {}
  }

  /**
   * Wire this server to a `node:http` server's `'upgrade'` event. Each successful upgrade becomes a
   * managed {@link Connection}; a malformed handshake destroys the socket.
   */
  attach(httpServer: HttpServer): void {
    httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
      try {
        upgrade(req, socket)
      } catch (error) {
        if (error instanceof HandshakeError) {
          socket.destroy()
          return
        }
        throw error
      }
      this.handleConnection(socket)
    })
  }

  /**
   * Register an already-upgraded socket as a connection: create the {@link Connection}, send
   * `pusher:connection_established`, and start routing inbound frames. Accepts any
   * {@link SocketLike}, so tests can pass a fake. Returns the created connection.
   */
  handleConnection(socket: SocketLike, id?: string): Connection {
    const connection = new Connection(socket, id)
    this.connections.set(connection.id, connection)

    // Mirror Pusher's handshake event. `data` is itself a JSON-encoded string in the real protocol.
    connection.sendJson({
      event: 'pusher:connection_established',
      data: JSON.stringify({ socket_id: connection.id, activity_timeout: 30 }),
    })

    let buffered: Buffer = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk])
      const { frames, rest } = decodeFrames(buffered)
      buffered = rest
      for (const frame of frames) this.handleFrame(connection, frame)
    })

    const cleanup = (): void => {
      this.handleDisconnect(connection)
    }
    socket.on('close', cleanup)
    socket.on('end', cleanup)

    return connection
  }

  /** Dispatch a single decoded frame: control frames are handled here; data frames are parsed as JSON. */
  private handleFrame(connection: Connection, frame: Frame): void {
    switch (frame.opcode) {
      case OPCODES.ping: {
        connection.pong(frame.payload)
        return
      }
      case OPCODES.close: {
        this.handleDisconnect(connection)
        connection.close()
        return
      }
      case OPCODES.text:
      case OPCODES.binary: {
        if (frame.fin) {
          this.fragments.delete(connection)
          this.handlePayload(connection, frame.payload)
        } else {
          // First fragment of a fragmented message: hold it until the FIN continuation arrives.
          this.fragments.set(connection, { opcode: frame.opcode, chunks: [frame.payload] })
        }
        return
      }
      case OPCODES.continuation: {
        const pending = this.fragments.get(connection)
        if (pending === undefined) return // stray continuation: nothing to extend
        pending.chunks.push(frame.payload)
        if (frame.fin) {
          this.fragments.delete(connection)
          this.handlePayload(connection, Buffer.concat(pending.chunks))
        }
        return
      }
      case OPCODES.pong: {
        return
      }
      default: {
        return
      }
    }
  }

  /** Parse a complete (reassembled) data payload as a protocol message and route it. */
  private handlePayload(connection: Connection, payload: Buffer): void {
    const message = parseMessage(payload)
    if (message !== null) this.handleMessage(connection, message)
  }

  /** Route a parsed protocol message to the matching handler. */
  private handleMessage(connection: Connection, message: ClientMessage): void {
    if (message.event === 'pusher:ping') {
      connection.sendJson({ event: 'pusher:pong', data: {} })
      return
    }
    if (message.event === 'pusher:subscribe') {
      this.handleSubscribe(connection, message)
      return
    }
    if (message.event === 'pusher:unsubscribe') {
      const channel = channelOf(message.data)
      if (channel !== undefined) this.leave(connection, channel)
      return
    }
    if (message.event.startsWith('client-')) {
      this.handleClientEvent(connection, message)
      return
    }
    // Unknown events are ignored, mirroring Pusher's lenient server behaviour.
  }

  /** Handle `pusher:subscribe`: optionally authorise (sync or async), join, and acknowledge. */
  private handleSubscribe(connection: Connection, message: ClientMessage): void {
    const channel = channelOf(message.data)
    if (channel === undefined) return

    const authorize = this.options.authorizeSubscription
    if (authorize === undefined) {
      this.completeSubscribe(connection, channel, message.data, true)
      return
    }
    let decision: SubscriptionDecision | Promise<SubscriptionDecision>
    try {
      decision = authorize(connection, channel, authOf(message.data))
    } catch {
      decision = false
    }
    if (isThenable(decision)) {
      decision.then(
        (resolved) => {
          this.completeSubscribe(connection, channel, message.data, resolved)
        },
        () => {
          this.completeSubscribe(connection, channel, message.data, false)
        },
      )
      return
    }
    this.completeSubscribe(connection, channel, message.data, decision)
  }

  /** Finish a subscribe once the auth decision is known: reject, or join and acknowledge. */
  private completeSubscribe(
    connection: Connection,
    channel: string,
    data: unknown,
    decision: SubscriptionDecision,
  ): void {
    if (decision === false || !this.connections.has(connection.id)) {
      if (this.connections.has(connection.id)) {
        connection.sendJson({
          event: 'pusher:error',
          data: { code: 4009, message: `Subscription to "${channel}" was rejected.` },
        })
      }
      return
    }
    const alreadyIn = connection.channels.has(channel)
    this.channels.subscribe(channel, connection)

    if (!channel.startsWith('presence-')) {
      connection.sendJson({
        event: 'pusher_internal:subscription_succeeded',
        channel,
        data: JSON.stringify({}),
      })
      return
    }

    let members = this.presence.get(channel)
    if (members === undefined) {
      members = new Map<string, PresenceMember>()
      this.presence.set(channel, members)
    }
    const member =
      typeof decision === 'object'
        ? { user_id: String(decision.user_id), user_info: decision.user_info }
        : memberOf(data, connection.id)
    const isNewUser = ![...members.values()].some((m) => m.user_id === member.user_id)
    members.set(connection.id, member)

    const roster = this.roster(channel)
    connection.sendJson({
      event: 'pusher_internal:subscription_succeeded',
      channel,
      data: JSON.stringify({
        presence: {
          count: roster.length,
          ids: roster.map((m) => m.user_id),
          hash: Object.fromEntries(roster.map((m) => [m.user_id, m.user_info ?? null])),
        },
        members: roster,
      }),
    })
    if (isNewUser && !alreadyIn) {
      for (const other of this.channels.members(channel)) {
        if (other === connection) continue
        other.sendJson({
          event: 'pusher_internal:member_added',
          channel,
          data: JSON.stringify(member),
        })
      }
    }
  }

  /** The distinct members currently present on `channel`, one entry per user id. */
  private roster(channel: string): PresenceMember[] {
    const byUser = new Map<string, PresenceMember>()
    for (const member of this.presence.get(channel)?.values() ?? []) {
      if (!byUser.has(member.user_id)) byUser.set(member.user_id, member)
    }
    return [...byUser.values()]
  }

  /** The presence members of `channel` (distinct users); empty for a non-presence channel. */
  members(channel: string): PresenceMember[] {
    return this.roster(channel)
  }

  /** Remove `connection` from `channel`, announcing `member_removed` when its user fully leaves. */
  private leave(connection: Connection, channel: string): void {
    this.channels.unsubscribe(channel, connection)
    const members = this.presence.get(channel)
    const member = members?.get(connection.id)
    if (members === undefined || member === undefined) return
    members.delete(connection.id)
    if (members.size === 0) this.presence.delete(channel)
    if ([...members.values()].some((m) => m.user_id === member.user_id)) return
    for (const other of this.channels.members(channel)) {
      other.sendJson({
        event: 'pusher_internal:member_removed',
        channel,
        data: JSON.stringify({ user_id: member.user_id }),
      })
    }
  }

  /**
   * Relay a `client-*` event to the channel's *other* members. Per the Pusher protocol the sender is
   * never echoed its own client event, and only members of the targeted channel receive it.
   */
  private handleClientEvent(connection: Connection, message: ClientMessage): void {
    const channel = message.channel
    if (channel === undefined || !connection.channels.has(channel)) return
    for (const member of this.channels.members(channel)) {
      if (member === connection) continue
      member.sendJson({ event: message.event, channel, data: message.data })
    }
  }

  /** Remove a connection from all channels and the registry. Safe to call more than once. */
  handleDisconnect(connection: Connection): void {
    // Snapshot: leave() mutates connection.channels.
    const joined = [...connection.channels]
    for (const channel of joined) this.leave(connection, channel)
    this.connections.delete(connection.id)
  }

  /**
   * Broadcast a server-originated event to every subscriber of `channel`. This is the entry point
   * the broadcasting layer uses to push events out. Returns the number of connections delivered to.
   */
  broadcast(channel: string, event: string, data?: unknown): number {
    const members = this.channels.members(channel)
    for (const member of members) {
      member.sendJson({ event, channel, data })
    }
    return members.size
  }
}
