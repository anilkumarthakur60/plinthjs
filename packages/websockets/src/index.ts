/**
 * @plinthjs/websockets - a dependency-free WebSocket server (RFC 6455) speaking the Pusher-style channel
 * protocol.
 *
 * Layered: {@link computeAcceptKey}/{@link upgrade} perform the opening handshake;
 * {@link encodeFrame}/{@link decodeFrames} are the frame codec; {@link Connection} wraps a socket and
 * speaks frames; {@link WebSocketServer} routes the channel protocol on
 * top, with {@link ChannelManager} tracking subscriptions. Built on Node built-ins + `@plinthjs/support`.
 */

/** The Plinth version this build of `server` ships with. */
export const VERSION = '0.1.0'

export { computeAcceptKey, HandshakeError, upgrade } from './handshake'

export {
  closeFrame,
  type DecodeResult,
  decodeFrames,
  type EncodeOptions,
  encodeFrame,
  type Frame,
  type Opcode,
  OPCODES,
  pingFrame,
  pongFrame,
} from './frame'

export { Connection, generateSocketId, type SocketLike } from './connection'

export {
  ChannelManager,
  type ClientMessage,
  type PresenceMember,
  WebSocketServer,
  type WebSocketServerOptions,
  type SubscriptionDecision,
} from './server'
