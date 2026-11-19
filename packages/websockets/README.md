# @plinthjs/websockets

A dependency-free WebSocket server for Plinth. It performs the RFC
6455 handshake and framing itself on top of `node:http`, and speaks the Pusher channel protocol
(`pusher:subscribe`, `pusher:ping`, `client-*` whispers), so Pusher-compatible clients such as
the conventional Echo can connect to it. A `ChannelManager` tracks which connections are subscribed to which
channels, and `broadcast()` pushes server events to every subscriber.

## Install

```sh
npm install @plinthjs/websockets
```

## Usage

```ts
import { createServer } from 'node:http'

import { WebSocketServer } from '@plinthjs/websockets'

const server = new WebSocketServer({
  // Optional: gate private/presence channels. Return false to reject with pusher:error 4009.
  authorizeSubscription: (connection, channel, auth) =>
    !channel.startsWith('private-') || verifySignature(connection.id, channel, auth),
})

const http = createServer()
server.attach(http) // handles 'upgrade' requests; bad handshakes are destroyed
http.listen(8080)

// From anywhere in the app: deliver an event to every subscriber of a channel.
const delivered = server.broadcast('orders', 'OrderShipped', { id: 42 }) // number of recipients
```

`WebSocketServer` is an alias of `WebSocketServer`.

## Protocol

On connect each client receives `pusher:connection_established` with its `socket_id`. The server
then handles:

- `pusher:subscribe` / `pusher:unsubscribe` with `{ channel, auth? }`; a successful subscription
  is acknowledged with `pusher_internal:subscription_succeeded`.
- `pusher:ping`, answered with `pusher:pong`. WebSocket ping frames are answered with pong frames.
- `client-*` events on a channel the sender has joined, relayed to every other member.

Unknown events and malformed JSON are ignored. Closing the socket unsubscribes the connection
from every channel.

## Channels and connections

```ts
server.channels.count('orders') // subscriber count
server.channels.members('orders') // Set<Connection> (a copy)
server.channels.channelNames() // every channel with at least one member
server.connections.get(socketId) // live connections keyed by socket id

for (const connection of server.channels.members('orders')) {
  connection.sendJson({ event: 'Ping', channel: 'orders', data: {} })
  connection.channels // the channels this connection has joined
}
```

A `Connection` wraps a socket with `send(text)`, `sendJson(payload)`, `sendBinary(data)`, `ping()`,
`pong(payload?)` and `close(code?, reason?)`.

## Low-level pieces

```ts
import { computeAcceptKey, decodeFrames, encodeFrame, OPCODES, upgrade } from '@plinthjs/websockets'

computeAcceptKey('dGhlIHNhbXBsZSBub25jZQ==') // 's3pPLMBiTxaQ9kYGzzhZRbK+xOo='
const frame = encodeFrame(OPCODES.text, 'hello') // unmasked server-to-client frame
const { frames, rest } = decodeFrames(buffer) // complete frames plus leftover bytes
```

`upgrade(req, socket)` completes a handshake on a raw `upgrade` socket (throwing `HandshakeError`
on an invalid request), `closeFrame`, `pingFrame` and `pongFrame` build control frames, and
`server.handleConnection(socket)` adopts an already-upgraded socket, which is handy in tests.
