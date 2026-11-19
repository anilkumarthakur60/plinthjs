# WebSockets

## Introduction

`@plinthjs/websockets` is a WebSocket server written for Plinth with no dependencies. It performs the RFC 6455 handshake and frame encoding itself on top of `node:http`, and speaks the Pusher channel protocol, so Pusher-compatible browser clients can connect, subscribe to channels and receive the events you broadcast.

Use it as the delivery half of [Broadcasting](/digging-deeper/broadcasting): your application announces an event, and this server pushes it to every browser subscribed to the channel.

```bash
pnpm add @plinthjs/websockets
```

::: info
The server implements the core of the protocol: connecting, subscribing, unsubscribing, ping and pong, and client events between members of a channel. It does not verify private channel signatures on its own (you supply that check, see [Authenticating private and presence channels](#authenticating-private-and-presence-channels)) and it does not track presence membership. Its behaviour was verified in-process against fake sockets, not against a browser client.
:::

## Running the server

Create a `WebSocketServer` (also exported as `WebSocketServer`) and attach it to a `node:http` server. It listens for the `upgrade` event, completes the handshake, and manages each connection from then on. A request with a bad handshake has its socket destroyed.

```ts
import { createServer } from 'node:http'

import { WebSocketServer } from '@plinthjs/websockets'

const websockets = new WebSocketServer()

const http = createServer()
websockets.attach(http)
http.listen(8080)
```

The server can share an HTTP server that also serves your application, because `attach` only handles upgrade requests. From anywhere in your code, push an event to every subscriber of a channel. `broadcast` returns how many connections received it.

```ts
const delivered = websockets.broadcast('orders', 'OrderShipped', { id: 42 })
// => number of subscribers that received it
```

To connect it to your broadcasting events, see [Delivering through the WebSocket server](/digging-deeper/broadcasting#delivering-through-the-websocket-server).

## The channel protocol

Every message is JSON with an `event` name and optionally a `channel` and `data`. When a client connects, the server first sends a `pusher:connection_established` event whose data contains the connection's `socket_id`. The client then sends these events:

| Client event         | What the server does                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `pusher:subscribe`   | Adds the connection to `data.channel` and replies `pusher_internal:subscription_succeeded` |
| `pusher:unsubscribe` | Removes the connection from `data.channel`                                                 |
| `pusher:ping`        | Replies `pusher:pong`                                                                      |
| `client-*`           | Relays the event to the other members of the named channel                                 |

A subscribe message looks like this:

```json
{ "event": "pusher:subscribe", "data": { "channel": "orders" } }
```

and the server's acknowledgement is:

```json
{ "event": "pusher_internal:subscription_succeeded", "channel": "orders", "data": "{}" }
```

Client events (those starting with `client-`) are only relayed when the sender has joined the channel they name, and the sender does not receive its own event back. Unknown events and malformed JSON are ignored. WebSocket-level ping frames are answered with pong frames, a close frame removes the connection, and closing the socket unsubscribes it from every channel.

Events you send from the server with `broadcast(channel, event, data)` arrive as `{ event, channel, data }`, with `data` exactly as you passed it.

## Authenticating private and presence channels

By default every subscription is accepted. To gate channels, pass `authorizeSubscription` when you create the server. It runs on every `pusher:subscribe` and receives the connection, the channel name and the `auth` string the client sent. Return `false` and the client receives a `pusher:error` event with code `4009` and the subscription is refused.

The client obtains its `auth` string from your application's authorization route, which signs `socketId:channelName` with your app secret (see [The authorization route](/digging-deeper/broadcasting#the-authorization-route)). The server recomputes the signature and compares:

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

import { WebSocketServer } from '@plinthjs/websockets'

const APP_KEY = 'app-key'
const APP_SECRET = 'app-secret'

function sign(socketId: string, channel: string): string {
  const hmac = createHmac('sha256', APP_SECRET).update(`${socketId}:${channel}`).digest('hex')
  return `${APP_KEY}:${hmac}`
}

const websockets = new WebSocketServer({
  authorizeSubscription(connection, channel, auth) {
    const isProtected = channel.startsWith('private-') || channel.startsWith('presence-')
    if (!isProtected) return true
    if (auth === undefined) return false

    const expected = sign(connection.id, channel)
    return (
      auth.length === expected.length && timingSafeEqual(Buffer.from(auth), Buffer.from(expected))
    )
  },
})
```

The hook is synchronous. It does not receive the signed-in user, which is why the signature does the work: only your HTTP application, having authorized the user, can produce a valid one.

::: warning
The hook sees only the channel and `auth` string. Presence channels sign a longer string that includes the member data, and the server does not send member lists or member added and removed events. Treat presence support as a seam you build on, not a complete feature.
:::

## Connections and channels

The server exposes what it is tracking.

```ts
websockets.connections.size // open connections, keyed by socket id
websockets.connections.get('328207309.343694922') // a Connection

websockets.channels.count('orders') // => subscriber count
websockets.channels.members('orders') // Set of Connection (a copy)
websockets.channels.channelNames() // every channel with at least one member
```

A `Connection` has an `id`, the set of `channels` it has joined, and methods to talk to that one client: `send(text)`, `sendJson(payload)`, `sendBinary(data)`, `ping()`, `pong(payload?)` and `close(code?, reason?)`. `isClosed` reports whether it has been closed.

```ts
for (const connection of websockets.channels.members('orders')) {
  connection.sendJson({ event: 'Ping', channel: 'orders', data: {} })
}
```

## Low-level pieces

The handshake and frame codec are exported separately, which is useful for tests and for building your own transport.

```ts
import { computeAcceptKey, decodeFrames, encodeFrame, OPCODES, upgrade } from '@plinthjs/websockets'

computeAcceptKey('dGhlIHNhbXBsZSBub25jZQ==') // => 's3pPLMBiTxaQ9kYGzzhZRbK+xOo='

const frame = encodeFrame(OPCODES.text, 'hello') // an unmasked server-to-client frame
const clientFrame = encodeFrame(OPCODES.text, 'hello', { mask: true }) // as a browser sends it

const { frames, rest } = decodeFrames(frame)
frames[0]?.payload.toString() // => 'hello'
// rest is any trailing partial frame, to prepend to the next chunk
```

`upgrade(req, socket)` writes the `101 Switching Protocols` response for a raw upgrade request, and throws `HandshakeError` when `Upgrade: websocket` or `Sec-WebSocket-Key` is missing. `closeFrame`, `pingFrame` and `pongFrame` build control frames. Fragmented messages are not reassembled: continuation frames are ignored.

## Testing without a network

You do not need to bind a port. `handleConnection(socket)` adopts any object with `write`, `end` and `on`, so a fake socket stands in for the network. Feed it masked frames to play the client, and decode what it wrote.

```ts
import {
  decodeFrames,
  encodeFrame,
  OPCODES,
  WebSocketServer,
  type SocketLike,
} from '@plinthjs/websockets'

class FakeSocket implements SocketLike {
  written: Buffer[] = []
  private listeners = new Map<string, Array<(...args: never[]) => void>>()

  write(buffer: Buffer) {
    this.written.push(buffer)
  }
  end() {}
  on(event: string, listener: (...args: never[]) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
  }

  // Play the client: send a JSON message in a masked frame.
  send(message: unknown) {
    const chunk = encodeFrame(OPCODES.text, JSON.stringify(message), { mask: true })
    for (const listener of this.listeners.get('data') ?? [])
      (listener as (c: Buffer) => void)(chunk)
  }

  // Decode every JSON message the server wrote.
  messages() {
    const { frames } = decodeFrames(Buffer.concat(this.written))
    return frames.map((f) => JSON.parse(f.payload.toString('utf8')))
  }
}

const websockets = new WebSocketServer()
const socket = new FakeSocket()
websockets.handleConnection(socket)

socket.send({ event: 'pusher:subscribe', data: { channel: 'orders' } })
websockets.channels.count('orders') // => 1

websockets.broadcast('orders', 'OrderShipped', { id: 42 })
socket.messages().at(-1)
// => { event: 'OrderShipped', channel: 'orders', data: { id: 42 } }
```

To exercise the HTTP wiring without listening on a port, call `attach` on a `node:http` server you never `listen` on, and emit its `upgrade` event with a request carrying `Upgrade: websocket` and a `Sec-WebSocket-Key` header and your fake socket.

```ts
import { createServer } from 'node:http'

const http = createServer()
websockets.attach(http)

http.emit(
  'upgrade',
  { headers: { upgrade: 'websocket', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } },
  socket,
)
// socket.written[0] is the '101 Switching Protocols' response
```
