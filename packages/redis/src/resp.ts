/**
 * The RESP (REdis Serialization Protocol) codec — the wire layer beneath {@link RedisConnection},
 * mirroring the framing that `Illuminate\Redis` delegates to phpredis/predis. It is deliberately
 * socket-free: {@link encodeCommand} turns a command into the bytes Redis expects, and
 * {@link RespParser} reassembles inbound bytes into JavaScript replies. Because neither touches a
 * socket, the entire protocol is unit-testable by feeding {@link Buffer}s directly.
 *
 * RESP2 is the requirement and is implemented in full: simple strings (`+`), errors (`-`), integers
 * (`:`), bulk strings (`$`, including the `$-1` null), and arrays (`*`, including the `*-1` null and
 * nesting). A pragmatic subset of RESP3 (`%` map, `,` double, `#` boolean, `_` null, `$`/`*`-style
 * verbatim and big-number scalars) is decoded too, since those frames are cheap to recognise.
 */

/** The CRLF terminator every RESP frame ends with — bytes 13 (`\r`) then 10 (`\n`). */
const CR = 13
const LF = 10

/**
 * A RESP map (`%`) decodes to a plain record keyed by its (stringified) keys — the RESP3 hash. Modelled
 * as an interface so it can co-recurse with {@link RedisReply} without tripping TS's circular-alias check.
 */
export interface RespMap {
  [key: string]: RedisReply
}

/**
 * A fully-parsed RESP reply. Mirrors the RESP2 type set (string/number/null/array) plus the RESP3
 * scalars this codec recognises (boolean, double-as-number, map-as-record). Errors are surfaced as a
 * thrown/rejected {@link RedisError} rather than appearing in this union.
 */
export type RedisReply = string | number | boolean | null | RedisReply[] | RespMap

/**
 * A Redis error reply (`-ERR ...`) — the `Illuminate\Redis` error equivalent. Carries the server's
 * raw message and its leading `prefix` token (e.g. `WRONGTYPE`, `ERR`, `NOSCRIPT`) so callers can
 * branch on the failure kind without string-matching the whole message.
 */
export class RedisError extends Error {
  /** The leading error token Redis emits before the message (e.g. `ERR`, `WRONGTYPE`), or `null`. */
  readonly prefix: string | null

  /**
   * @param message The error text exactly as Redis sent it (without the trailing CRLF).
   */
  constructor(message: string) {
    super(message)
    this.name = 'RedisError'
    const space = message.indexOf(' ')
    this.prefix = space === -1 ? (message === '' ? null : message) : message.slice(0, space)
    // Restore the prototype chain when targeting ES2022 down-levels.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * Encode a command as a RESP array of bulk strings — the exact framing Redis expects on the wire.
 * For example `['SET', 'k', 'v']` becomes `*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$1\r\nv\r\n`. Numbers are
 * stringified; {@link Buffer} arguments are written verbatim so binary-safe values survive intact.
 *
 * @param args The command name followed by its arguments; must be non-empty.
 * @returns The encoded command as a single {@link Buffer} ready to `write()` to the socket.
 */
export function encodeCommand(args: readonly (string | number | Buffer)[]): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`, 'utf8')]
  for (const arg of args) {
    const payload = Buffer.isBuffer(arg)
      ? arg
      : Buffer.from(typeof arg === 'number' ? String(arg) : arg, 'utf8')
    parts.push(Buffer.from(`$${payload.length}\r\n`, 'utf8'), payload, Buffer.from('\r\n', 'utf8'))
  }
  return Buffer.concat(parts)
}

/** The outcome of one parse attempt: either a complete `value` plus how many bytes it consumed. */
interface ParseStep {
  /** The decoded reply. */
  value: RedisReply
  /** The number of bytes consumed from the start of the input buffer. */
  consumed: number
}

/** A thrown {@link RedisError} carried out of a recursive parse so the public API can re-surface it. */
interface ParsedError {
  /** The error reply to reject the pending command with. */
  error: RedisError
  /** The number of bytes consumed by the error frame. */
  consumed: number
}

/** Either a complete value, a complete error, or `null` meaning "need more bytes". */
type ParseResult = ParseStep | ParsedError | null

/** Type guard: a {@link ParseResult} that carries a {@link RedisError}. */
function isParsedError(result: ParseStep | ParsedError): result is ParsedError {
  return 'error' in result
}

/**
 * An incremental RESP reply parser — the inbound half of the codec. Bytes arrive in arbitrary
 * chunks off the socket (`'data'` events), so {@link RespParser.feed} buffers whatever it is given,
 * decodes every *complete* reply it can, retains any trailing partial frame, and resumes once the
 * remaining bytes arrive. A reply split across two chunks therefore parses exactly once, when its
 * last byte lands, and bytes belonging to the next reply are never lost.
 */
export class RespParser {
  /** Bytes received but not yet consumed by a complete reply — the resume buffer. */
  private buffer: Buffer = Buffer.alloc(0)

  /**
   * Append `chunk` to the internal buffer and return every reply now fully available, in order.
   * Each element is either a decoded {@link RedisReply} or a {@link RedisError} (error frames are
   * returned, not thrown, so the caller can map them onto the right pending command). Leftover
   * bytes — an incomplete trailing frame, or the start of the next reply — stay buffered.
   *
   * @param chunk The freshly-received bytes.
   * @returns The replies completed by this chunk; empty when the chunk only extends a partial frame.
   */
  feed(chunk: Buffer): (RedisReply | RedisError)[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    const replies: (RedisReply | RedisError)[] = []
    let offset = 0
    for (;;) {
      const result = parseValue(this.buffer, offset)
      if (result === null) break
      replies.push(isParsedError(result) ? result.error : result.value)
      offset += result.consumed
    }
    this.buffer = offset === 0 ? this.buffer : this.buffer.subarray(offset)
    return replies
  }

  /** The number of bytes currently buffered awaiting more data — `0` when fully drained. */
  get pending(): number {
    return this.buffer.length
  }

  /** Discard any buffered partial frame — used when a connection resets mid-reply. */
  reset(): void {
    this.buffer = Buffer.alloc(0)
  }
}

/**
 * Locate the next CRLF at or after `start`, returning the index of the `\r` or `-1` if the line is
 * not yet terminated. A bare `\r` at the very end (no following `\n`) counts as not-yet-terminated.
 */
function indexOfCrlf(buffer: Buffer, start: number): number {
  for (let index = start; index < buffer.length - 1; index++) {
    if (buffer[index] === CR && buffer[index + 1] === LF) return index
  }
  return -1
}

/**
 * Try to parse one complete RESP value starting at `offset`. Returns `null` when more bytes are
 * needed, a {@link ParseStep} for a value, or a {@link ParsedError} for an error frame. Dispatches
 * on the type byte; recurses for aggregate types (arrays and maps).
 */
function parseValue(buffer: Buffer, offset: number): ParseResult {
  if (offset >= buffer.length) return null
  const type = buffer[offset]
  switch (type) {
    case 0x2b: {
      // '+' simple string
      return parseLine(buffer, offset, (line) => line)
    }
    case 0x2d: {
      // '-' error
      const lineEnd = indexOfCrlf(buffer, offset + 1)
      if (lineEnd === -1) return null
      const message = buffer.toString('utf8', offset + 1, lineEnd)
      return { error: new RedisError(message), consumed: lineEnd + 2 - offset }
    }
    case 0x3a: {
      // ':' integer
      return parseLine(buffer, offset, Number)
    }
    case 0x28: {
      // '(' RESP3 big number — kept as a string to avoid precision loss.
      return parseLine(buffer, offset, (line) => line)
    }
    case 0x2c: {
      // ',' RESP3 double
      return parseLine(buffer, offset, parseDouble)
    }
    case 0x23: {
      // '#' RESP3 boolean
      return parseLine(buffer, offset, (line) => line === 't')
    }
    case 0x5f: {
      // '_' RESP3 null
      const lineEnd = indexOfCrlf(buffer, offset + 1)
      if (lineEnd === -1) return null
      return { value: null, consumed: lineEnd + 2 - offset }
    }
    case 0x24:
    case 0x3d: {
      // '$' bulk string / '=' RESP3 verbatim string
      return parseBulk(buffer, offset, type === 0x3d)
    }
    case 0x2a:
    case 0x7e:
    case 0x3e: {
      // '*' array / '~' RESP3 set / '>' RESP3 push — all decode to an array.
      return parseAggregate(buffer, offset, 1)
    }
    case 0x25: {
      // '%' RESP3 map — two child values per entry, folded into a record.
      return parseMap(buffer, offset)
    }
    default: {
      const hex = (type ?? 0).toString(16)
      throw new RedisError(`Protocol error: unexpected reply type byte 0x${hex}`)
    }
  }
}

/** Parse a single CRLF-terminated line at `offset` (after its 1-byte type tag) via `map`. */
function parseLine(
  buffer: Buffer,
  offset: number,
  map: (line: string) => RedisReply,
): ParseStep | null {
  const lineEnd = indexOfCrlf(buffer, offset + 1)
  if (lineEnd === -1) return null
  const line = buffer.toString('utf8', offset + 1, lineEnd)
  return { value: map(line), consumed: lineEnd + 2 - offset }
}

/** Decode a RESP3 double token, including the `inf`/`-inf`/`nan` spellings. */
function parseDouble(line: string): number {
  if (line === 'inf') return Number.POSITIVE_INFINITY
  if (line === '-inf') return Number.NEGATIVE_INFINITY
  if (line === 'nan') return Number.NaN
  return Number(line)
}

/**
 * Parse a bulk string (`$`) or verbatim string (`=`) at `offset`. A length of `-1` is the RESP2
 * null bulk. Returns `null` until both the length line and the full payload (plus its CRLF) arrive.
 * Verbatim strings carry a 3-byte `txt:`/`mkd:` prefix which is stripped to the human-readable body.
 */
function parseBulk(buffer: Buffer, offset: number, verbatim: boolean): ParseStep | null {
  const lineEnd = indexOfCrlf(buffer, offset + 1)
  if (lineEnd === -1) return null
  const length = Number(buffer.toString('utf8', offset + 1, lineEnd))
  if (length === -1) return { value: null, consumed: lineEnd + 2 - offset }
  const dataStart = lineEnd + 2
  const dataEnd = dataStart + length
  // Need the payload plus its trailing CRLF.
  if (buffer.length < dataEnd + 2) return null
  const raw = buffer.toString('utf8', dataStart, dataEnd)
  const value = verbatim && raw.length >= 4 ? raw.slice(4) : raw
  return { value, consumed: dataEnd + 2 - offset }
}

/**
 * Parse an aggregate (`*` array / `~` set / `>` push) at `offset` whose header announces a count of
 * child values, each parsed recursively. A count of `-1` is the RESP2 null array. Returns `null` if
 * any child is incomplete, so a partially-arrived array re-parses cleanly once the rest lands.
 */
function parseAggregate(buffer: Buffer, offset: number, perItem: number): ParseResult {
  const lineEnd = indexOfCrlf(buffer, offset + 1)
  if (lineEnd === -1) return null
  const count = Number(buffer.toString('utf8', offset + 1, lineEnd))
  if (count === -1) return { value: null, consumed: lineEnd + 2 - offset }
  const items: RedisReply[] = []
  let cursor = lineEnd + 2
  for (let index = 0; index < count * perItem; index++) {
    const child = parseValue(buffer, cursor)
    if (child === null) return null
    if (isParsedError(child)) return child
    items.push(child.value)
    cursor += child.consumed
  }
  return { value: items, consumed: cursor - offset }
}

/**
 * Parse a RESP3 map (`%`) at `offset`: a header count of key/value *pairs*, each child parsed
 * recursively, folded into a record keyed by the stringified key. Returns `null` while incomplete.
 */
function parseMap(buffer: Buffer, offset: number): ParseResult {
  const lineEnd = indexOfCrlf(buffer, offset + 1)
  if (lineEnd === -1) return null
  const pairs = Number(buffer.toString('utf8', offset + 1, lineEnd))
  const record: RespMap = {}
  let cursor = lineEnd + 2
  for (let index = 0; index < pairs; index++) {
    const key = parseValue(buffer, cursor)
    if (key === null) return null
    if (isParsedError(key)) return key
    cursor += key.consumed
    const val = parseValue(buffer, cursor)
    if (val === null) return null
    if (isParsedError(val)) return val
    cursor += val.consumed
    record[toText(key.value)] = val.value
  }
  return { value: record, consumed: cursor - offset }
}

/**
 * Stringify a RESP reply that is expected to be a scalar (the common case for keys, channel names,
 * and bulk-string values). Strings pass through; numbers/booleans coerce; `null` becomes the empty
 * string; an unexpected aggregate is JSON-encoded so it can never produce `[object Object]`.
 */
export function toText(reply: RedisReply): string {
  if (typeof reply === 'string') return reply
  if (typeof reply === 'number' || typeof reply === 'boolean') return String(reply)
  if (reply === null) return ''
  return JSON.stringify(reply)
}
