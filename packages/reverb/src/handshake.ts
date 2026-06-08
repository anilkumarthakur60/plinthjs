/**
 * WebSocket opening handshake (RFC 6455 §4.2.2) — the part of Laravel Reverb's connection setup
 * that upgrades a plain HTTP request to a WebSocket. Built on `node:crypto` only.
 *
 * A client sends `GET … Upgrade: websocket` with a random `Sec-WebSocket-Key`. The server proves it
 * understood the handshake by replying `101 Switching Protocols` with `Sec-WebSocket-Accept`, the
 * base64 SHA-1 of the key concatenated with a fixed GUID. After that the same TCP socket carries
 * WebSocket frames (see {@link "./frame"}).
 */

import { createHash } from 'node:crypto'

import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

/**
 * The "magic string" GUID from RFC 6455 §1.3, appended to the client key before hashing. It is the
 * same constant for every server and exists purely so the accept value can only be produced by a
 * peer that actually knows the handshake algorithm.
 */
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

/**
 * Compute the `Sec-WebSocket-Accept` response value for a given `Sec-WebSocket-Key`:
 * `base64(sha1(key + GUID))`. This is the canonical RFC 6455 derivation — for the spec's example
 * key `dGhlIHNhbXBsZSBub25jZQ==` it yields `s3pPLMBiTxaQ9kYGzzhZRbK+xOo=`.
 */
export function computeAcceptKey(secWebSocketKey: string): string {
  return createHash('sha1')
    .update(secWebSocketKey + WEBSOCKET_GUID)
    .digest('base64')
}

/** Thrown by {@link upgrade} when a request is not a well-formed WebSocket upgrade. */
export class HandshakeError extends Error {
  override readonly name = 'HandshakeError'
}

/** Case-insensitively read a single-valued request header, normalising arrays to their first entry. */
function header(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()]
  if (raw === undefined) return undefined
  return Array.isArray(raw) ? raw[0] : raw
}

/**
 * Validate an HTTP upgrade request and write the `101 Switching Protocols` response to its socket,
 * completing the server side of the handshake. Returns the computed accept key.
 *
 * Throws {@link HandshakeError} (without writing anything) when the request is missing the
 * `Upgrade: websocket` token or a `Sec-WebSocket-Key`; callers that wire this to the `node:http`
 * `'upgrade'` event should catch and destroy the socket on failure.
 */
export function upgrade(req: IncomingMessage, socket: Duplex): string {
  const upgradeHeader = header(req, 'upgrade')
  if (upgradeHeader?.toLowerCase() !== 'websocket') {
    throw new HandshakeError('Request is not a WebSocket upgrade (missing `Upgrade: websocket`).')
  }

  const key = header(req, 'sec-websocket-key')
  if (key === undefined || key.length === 0) {
    throw new HandshakeError('WebSocket upgrade is missing the `Sec-WebSocket-Key` header.')
  }

  const accept = computeAcceptKey(key)
  const response =
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n` +
    '\r\n'
  socket.write(Buffer.from(response, 'utf8'))
  return accept
}
