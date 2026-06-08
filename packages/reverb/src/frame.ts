/**
 * WebSocket frame codec (RFC 6455 §5) — the wire format every message rides on after the
 * {@link "./handshake" | handshake}. This is the byte-level layer beneath Reverb's Pusher-style JSON
 * protocol. Dependency-free: Node `Buffer` only.
 *
 * Frame layout (most significant bit first):
 * ```
 *  0               1               2               3
 *  0 1 2 3 4 5 6 7 0 1 2 3 4 5 6 7 0 1 2 3 4 5 6 7 0 1 2 3 4 5 6 7
 * +-+-+-+-+-------+-+-------------+-------------------------------+
 * |F|R|R|R|opcode |M| Payload len |    Extended payload length    |
 * |I|S|S|S|  (4)  |A|     (7)     |             (16/64)           |
 * |N|V|V|V|       |S|             |                               |
 * | |1|2|3|       |K|             |                               |
 * +-+-+-+-+-------+-+-------------+ - - - - - - - - - - - - - - - +
 * |   Masking-key (0 or 4 bytes)  |          Payload Data         |
 * +-------------------------------+-------------------------------+
 * ```
 * Per the spec, client→server frames MUST be masked and server→client frames MUST NOT be. We mask on
 * decode (incoming) and never mask on encode (outgoing).
 */

/** WebSocket opcodes (RFC 6455 §5.2). Data frames are <8; control frames are ≥8. */
export const OPCODES = {
  /** Continuation of a fragmented message. */
  continuation: 0x0,
  /** A UTF-8 text data frame. */
  text: 0x1,
  /** A binary data frame. */
  binary: 0x2,
  /** Connection close control frame. */
  close: 0x8,
  /** Ping control frame (peer should answer with a pong). */
  ping: 0x9,
  /** Pong control frame (answer to a ping). */
  pong: 0xa,
} as const

/** The numeric opcode union, e.g. `0x1 | 0x2 | 0x8 | …`. */
export type Opcode = (typeof OPCODES)[keyof typeof OPCODES]

/** A single decoded WebSocket frame. `payload` is already unmasked. */
export interface Frame {
  /** Whether this is the final fragment of a message (the FIN bit). */
  fin: boolean
  /** The frame's opcode. */
  opcode: Opcode
  /** The unmasked payload bytes (empty buffer for zero-length payloads). */
  payload: Buffer
}

/** Options for {@link encodeFrame}. */
export interface EncodeOptions {
  /** Whether to set the FIN bit. Defaults to `true` (a complete, unfragmented message). */
  fin?: boolean
  /**
   * Whether to mask the payload. Defaults to `false` — server→client frames are unmasked per the
   * spec. Provided mainly so tests (and a hypothetical client mode) can produce masked frames.
   */
  mask?: boolean
}

/** Largest payload expressible in the 7-bit length field directly (next is the 16-bit form). */
const LEN_7BIT_MAX = 125
/** The 7-bit length sentinel meaning "a 16-bit extended length follows". */
const LEN_16BIT_FLAG = 0x7e
/** The 7-bit length sentinel meaning "a 64-bit extended length follows". */
const LEN_64BIT_FLAG = 0x7f
/** Largest payload expressible with the 16-bit extended length (next is the 64-bit form). */
const LEN_16BIT_MAX = 0xff_ff

/** Generate a fresh 4-byte masking key. Uses `Math.random` — masking is anti-cache-poisoning, not security. */
function makeMaskingKey(): Buffer {
  const key = Buffer.allocUnsafe(4)
  for (let i = 0; i < 4; i++) key[i] = Math.floor(Math.random() * 256)
  return key
}

/** XOR `payload` in place against the 4-byte `mask` (RFC 6455 §5.3). Symmetric: masks and unmasks. */
function applyMask(payload: Buffer, mask: Buffer): void {
  for (let i = 0; i < payload.length; i++) {
    payload[i] = payload[i]! ^ mask[i & 3]!
  }
}

/**
 * Encode a single WebSocket frame. `payload` may be a `Buffer` or a string (encoded as UTF-8).
 * Produces an unmasked frame by default (correct for server→client); pass `mask: true` to mask.
 */
export function encodeFrame(
  opcode: Opcode,
  payload: Buffer | string,
  opts?: EncodeOptions,
): Buffer {
  const body = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload
  const fin = opts?.fin ?? true
  const mask = opts?.mask ?? false
  const length = body.length

  // Byte 0: FIN flag + opcode. (RSV1-3 stay zero — no extensions.)
  const firstByte = (fin ? 0x80 : 0x00) | opcode

  // Determine how the length is encoded and size the header accordingly.
  let header: Buffer
  if (length <= LEN_7BIT_MAX) {
    header = Buffer.allocUnsafe(2)
    header[1] = length
  } else if (length <= LEN_16BIT_MAX) {
    header = Buffer.allocUnsafe(4)
    header[1] = LEN_16BIT_FLAG
    header.writeUInt16BE(length, 2)
  } else {
    header = Buffer.allocUnsafe(10)
    header[1] = LEN_64BIT_FLAG
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  header[0] = firstByte

  if (!mask) {
    // Set the MASK bit to 0 (it shares byte 1 with the length) and concat header + payload.
    header[1] = header[1] & 0x7f
    return Buffer.concat([header, body], header.length + length)
  }

  // Masked frame: set the MASK bit, append the key, and emit a masked copy (leave caller's untouched).
  header[1] = header[1] | 0x80
  const key = makeMaskingKey()
  const masked = Buffer.from(body)
  applyMask(masked, key)
  return Buffer.concat([header, key, masked], header.length + 4 + length)
}

/** A control frame's opcode (≥0x8); always sent unfragmented with a ≤125-byte payload. */
function controlFrame(opcode: Opcode, payload?: Buffer): Buffer {
  return encodeFrame(opcode, payload ?? Buffer.alloc(0))
}

/**
 * Build a close control frame (opcode 0x8). With a `code`, the body is the 2-byte big-endian status
 * code (RFC 6455 §5.5.1) followed by an optional UTF-8 `reason`; with no code the body is empty.
 */
export function closeFrame(code?: number, reason?: string): Buffer {
  if (code === undefined) return controlFrame(OPCODES.close)

  const reasonBytes = reason === undefined ? Buffer.alloc(0) : Buffer.from(reason, 'utf8')
  const body = Buffer.allocUnsafe(2 + reasonBytes.length)
  body.writeUInt16BE(code, 0)
  reasonBytes.copy(body, 2)
  return controlFrame(OPCODES.close, body)
}

/** Build a ping control frame (opcode 0x9) with an optional ≤125-byte application payload. */
export function pingFrame(payload?: Buffer): Buffer {
  return controlFrame(OPCODES.ping, payload)
}

/** Build a pong control frame (opcode 0xA) with an optional ≤125-byte application payload. */
export function pongFrame(payload?: Buffer): Buffer {
  return controlFrame(OPCODES.pong, payload)
}

/** The result of {@link decodeFrames}: fully parsed frames plus any trailing incomplete bytes. */
export interface DecodeResult {
  /** Every complete frame found, in order. Payloads are already unmasked. */
  frames: Frame[]
  /** Leftover bytes that form the start of an as-yet-incomplete frame (feed back in next call). */
  rest: Buffer
}

/**
 * Parse as many complete frames as possible from `buffer`, unmasking client→server payloads. Stops
 * at the first frame that is not yet fully buffered and returns those trailing bytes as `rest`, so a
 * caller accumulating from a stream can prepend `rest` to the next chunk. Never throws on a short
 * buffer; it simply parses nothing and returns the whole buffer as `rest`.
 */
export function decodeFrames(buffer: Buffer): DecodeResult {
  const frames: Frame[] = []
  let offset = 0

  while (offset + 2 <= buffer.length) {
    const start = offset
    const firstByte = buffer[offset]!
    const secondByte = buffer[offset + 1]!
    offset += 2

    const fin = (firstByte & 0x80) !== 0
    const opcode = (firstByte & 0x0f) as Opcode
    const masked = (secondByte & 0x80) !== 0
    let length = secondByte & 0x7f

    // Resolve the extended payload length, bailing out (restoring `start`) if it isn't all here yet.
    if (length === LEN_16BIT_FLAG) {
      if (offset + 2 > buffer.length) {
        offset = start
        break
      }
      length = buffer.readUInt16BE(offset)
      offset += 2
    } else if (length === LEN_64BIT_FLAG) {
      if (offset + 8 > buffer.length) {
        offset = start
        break
      }
      // Payloads beyond Number.MAX_SAFE_INTEGER are not representable as a Buffer length anyway.
      length = Number(buffer.readBigUInt64BE(offset))
      offset += 8
    }

    const maskKey = masked ? buffer.subarray(offset, offset + 4) : undefined
    if (masked) offset += 4

    if (offset + length > buffer.length) {
      // Header is complete but the payload hasn't fully arrived — leave the whole frame in `rest`.
      offset = start
      break
    }

    // Copy the payload out so callers own it independently of the source buffer, then unmask.
    const payload = Buffer.from(buffer.subarray(offset, offset + length))
    offset += length
    if (maskKey !== undefined) applyMask(payload, maskKey)

    frames.push({ fin, opcode, payload })
  }

  return { frames, rest: buffer.subarray(offset) }
}
