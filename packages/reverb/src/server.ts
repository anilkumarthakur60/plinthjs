/**
 * The WebSocket server and Pusher-style channel protocol — the heart of Laravel Reverb, ported to
 * Node's `node:http` + the frame codec in this package. Dependency-free.
 *
 * ## Protocol (Pusher channels, the dialect Reverb implements)
 * Every message is JSON `{ event, data?, channel? }`. On connect the server sends
 * `pusher:connection_established` carrying a socket id. Clients then exchange:
 *
 * - `pusher:subscribe` `{ channel }` → server adds the connection and replies
 *   `pusher_internal:subscription_succeeded` on that channel.
 * - `pusher:unsubscribe` `{ channel }` → server removes the connection from the channel.
 * - `pusher:ping` → server replies `pusher:pong`.
 * - `client-*` events → re-broadcast to the *other* members of the named channel (client events).
 *
 * Server-originated broadcasts use {@link ReverbServer.broadcast}, which delivers
 * `{ event, channel, data }` to every subscriber of a channel — this is what the broadcasting layer
 * (`@plinthjs/broadcasting`'s Reverb driver) calls.
 *
 * ## Auth seam (not enforced in this core build)
 * Pusher private (`private-`) and presence (`presence-`) channels require the client to present an
 * HMAC signature (computed from the socket id + channel + app secret) on subscribe, and presence
 * channels additionally carry member info and emit `member_added`/`member_removed`. This core build
 * accepts those subscriptions without verifying the signature; signature verification and presence
 * membership are a deliberate extension point — see {@link ReverbServerOptions.authorizeSubscription}.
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

/**
 * Decision returned by an {@link ReverbServerOptions.authorizeSubscription} hook. Returning `false`
 * (or a rejection) declines the subscription; `true` accepts it.
 */
export type SubscriptionDecision = boolean

/** Construction options for {@link ReverbServer}. */
export interface ReverbServerOptions {
  /**
   * Optional authorisation seam for `private-`/`presence-` channels. Invoked on every
   * `pusher:subscribe`; return `false` to reject (the client gets a `pusher:error`). When omitted,
   * all subscriptions are accepted — matching this build's "auth is a seam" contract. This is where
   * a full implementation would verify the Pusher HMAC signature against the app secret.
   */
  authorizeSubscription?: (
    connection: Connection,
    channel: string,
    auth: string | undefined,
  ) => SubscriptionDecision
}

/**
 * Tracks the `channel → Set<Connection>` mapping and offers the membership operations the protocol
 * needs. The Reverb `ChannelManager` equivalent. Kept separate from {@link ReverbServer} so the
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

/**
 * A WebSocket server speaking the Pusher channel protocol — Laravel Reverb in TypeScript. Attach it
 * to a `node:http` server with {@link attach}, or drive it directly in tests by handing
 * {@link handleConnection} a fake socket.
 */
export class ReverbServer {
  /** The channel membership registry. Exposed for inspection/tests. */
  readonly channels: ChannelManager = new ChannelManager()

  /** All currently open connections, keyed by socket id. */
  readonly connections: Map<string, Connection> = new Map<string, Connection>()

  private readonly options: ReverbServerOptions

  constructor(options?: ReverbServerOptions) {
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
        const message = parseMessage(frame.payload)
        if (message !== null) this.handleMessage(connection, message)
        return
      }
      // Continuation/pong frames need no protocol action in this core build.
      case OPCODES.continuation:
      case OPCODES.pong: {
        return
      }
      default: {
        return
      }
    }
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
      if (channel !== undefined) this.channels.unsubscribe(channel, connection)
      return
    }
    if (message.event.startsWith('client-')) {
      this.handleClientEvent(connection, message)
      return
    }
    // Unknown events are ignored, mirroring Pusher's lenient server behaviour.
  }

  /** Handle `pusher:subscribe`: optionally authorise, add to the channel, and acknowledge. */
  private handleSubscribe(connection: Connection, message: ClientMessage): void {
    const channel = channelOf(message.data)
    if (channel === undefined) return

    const authorize = this.options.authorizeSubscription
    if (authorize !== undefined && !authorize(connection, channel, authOf(message.data))) {
      connection.sendJson({
        event: 'pusher:error',
        data: { code: 4009, message: `Subscription to "${channel}" was rejected.` },
      })
      return
    }

    this.channels.subscribe(channel, connection)
    connection.sendJson({
      event: 'pusher_internal:subscription_succeeded',
      channel,
      data: JSON.stringify({}),
    })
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
    this.channels.unsubscribeAll(connection)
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

/** Alias matching the generic name in the brief; identical to {@link ReverbServer}. */
export const WebSocketServer: typeof ReverbServer = ReverbServer
