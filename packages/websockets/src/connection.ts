/**
 * A single client connection - the Reverb `Connection` equivalent. Wraps the upgraded socket and
 * speaks frames (via the {@link "./frame" | codec}) on top of it, while tracking which channels the
 * client is subscribed to.
 *
 * The socket is accepted structurally ({@link SocketLike}) rather than as a concrete `net.Socket`, so
 * tests can substitute a fake that merely records the buffers written to it - no real network needed.
 */

import { randomBytes } from 'node:crypto'

import { closeFrame, encodeFrame, OPCODES, pingFrame } from './frame'

/**
 * The minimal socket surface a {@link Connection} needs. A `net.Socket`/`Duplex` satisfies this
 * structurally; so does any object with these three members, which is what the tests rely on.
 */
export interface SocketLike {
  /** Write raw bytes to the peer. */
  write(buffer: Buffer): void
  /** Close the underlying transport. */
  end(): void
  /** Subscribe to a socket event (`'data'`, `'close'`, `'error'`, …). */
  on(event: string, listener: (...args: never[]) => void): void
}

/**
 * Generate a Pusher-style socket id of the form `<digits>.<digits>`. Reverb hands one to every
 * client in the `pusher:connection_established` payload; the format is opaque but conventionally
 * two dot-separated random integers.
 */
export function generateSocketId(): string {
  const left = randomBytes(4).readUInt32BE(0)
  const right = randomBytes(4).readUInt32BE(0)
  return `${left}.${right}`
}

/** A client connection over an upgraded WebSocket. */
export class Connection {
  /** A stable identifier for this connection - the Pusher "socket id". */
  readonly id: string

  /** The channels this connection is currently subscribed to. */
  readonly channels: Set<string> = new Set<string>()

  private readonly socket: SocketLike
  private closed = false

  /**
   * @param socket The upgraded transport (real or fake) this connection writes frames to.
   * @param id     An explicit socket id; defaults to a freshly generated Pusher-style id.
   */
  constructor(socket: SocketLike, id?: string) {
    this.socket = socket
    this.id = id ?? generateSocketId()
  }

  /** Send a UTF-8 text message as a single (unmasked) text frame. */
  send(text: string): void {
    if (this.closed) return
    this.socket.write(encodeFrame(OPCODES.text, text))
  }

  /** JSON-encode `payload` and send it as a text frame - the workhorse for the channel protocol. */
  sendJson(payload: unknown): void {
    this.send(JSON.stringify(payload))
  }

  /** Send a binary message as a single (unmasked) binary frame. */
  sendBinary(data: Buffer): void {
    if (this.closed) return
    this.socket.write(encodeFrame(OPCODES.binary, data))
  }

  /** Send a ping control frame (the peer should answer with a pong). */
  ping(): void {
    if (this.closed) return
    this.socket.write(pingFrame())
  }

  /** Send a pong control frame, optionally echoing a ping's application payload. */
  pong(payload?: Buffer): void {
    if (this.closed) return
    this.socket.write(encodeFrame(OPCODES.pong, payload ?? Buffer.alloc(0)))
  }

  /**
   * Send a close control frame and end the transport. Idempotent - subsequent sends become no-ops.
   * @param code   Optional WebSocket close status code (RFC 6455 §7.4); defaults to 1000 (normal).
   * @param reason Optional human-readable close reason.
   */
  close(code?: number, reason?: string): void {
    if (this.closed) return
    this.closed = true
    this.socket.write(closeFrame(code ?? 1000, reason))
    this.socket.end()
  }

  /** Whether {@link close} has been called on this connection. */
  get isClosed(): boolean {
    return this.closed
  }
}
