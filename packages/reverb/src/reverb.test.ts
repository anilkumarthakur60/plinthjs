import { describe, expect, it } from 'vitest'

import { Connection, generateSocketId } from './connection'
import { closeFrame, decodeFrames, encodeFrame, OPCODES, pingFrame, pongFrame } from './frame'
import { computeAcceptKey, HandshakeError, upgrade } from './handshake'
import { ChannelManager, ReverbServer, WebSocketServer } from './server'

import type { SocketLike } from './connection'
import type { Frame } from './frame'

/** A fake socket that records every buffer written to it — no real network involved. */
class FakeSocket implements SocketLike {
  readonly written: Buffer[] = []
  ended = false
  private readonly listeners = new Map<string, ((...args: never[]) => void)[]>()

  write(buffer: Buffer): void {
    this.written.push(buffer)
  }

  end(): void {
    this.ended = true
  }

  on(event: string, listener: (...args: never[]) => void): void {
    const list = this.listeners.get(event) ?? []
    list.push(listener)
    this.listeners.set(event, list)
  }

  /** Test helper: simulate the peer sending bytes by firing the 'data' listeners. */
  emitData(chunk: Buffer): void {
    for (const listener of this.listeners.get('data') ?? []) {
      ;(listener as (chunk: Buffer) => void)(chunk)
    }
  }

  /** Concatenate everything written so far, for decoding in assertions. */
  all(): Buffer {
    return Buffer.concat(this.written)
  }
}

/** Decode the single text/JSON message a fake socket received at frame index `n` (default last). */
function decodeJsonAt(socket: FakeSocket, index = -1): any {
  const { frames } = decodeFrames(socket.all())
  const frame = index < 0 ? frames.at(index) : frames[index]
  return JSON.parse(frame!.payload.toString('utf8'))
}

/** Build a masked client frame the way a browser would (server must unmask on decode). */
function maskedFrame(opcode: number, payload: string): Buffer {
  return encodeFrame(opcode as Frame['opcode'], payload, { mask: true })
}

describe('handshake', () => {
  it('computeAcceptKey matches the RFC 6455 example', () => {
    expect(computeAcceptKey('dGhlIHNhbXBsZSBub25jZQ==')).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=')
    // Deterministic: the same key always hashes to the same accept value.
    expect(computeAcceptKey('dGhlIHNhbXBsZSBub25jZQ==')).toBe(
      computeAcceptKey('dGhlIHNhbXBsZSBub25jZQ=='),
    )
  })

  it('computeAcceptKey differs for different keys', () => {
    expect(computeAcceptKey('abc')).not.toBe(computeAcceptKey('def'))
    expect(computeAcceptKey('abc')).toMatch(/^[A-Za-z0-9+/]+=*$/)
  })

  it('upgrade writes a 101 response with the accept key', () => {
    const socket = new FakeSocket()
    const req = {
      headers: { upgrade: 'websocket', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' },
    } as any
    const accept = upgrade(req, socket as any)

    const response = socket.all().toString('utf8')
    expect(response).toContain('HTTP/1.1 101 Switching Protocols')
    expect(response).toContain(`Sec-WebSocket-Accept: ${accept}`)
    expect(accept).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=')
  })

  it('upgrade is case-insensitive on the Upgrade token and header casing', () => {
    const socket = new FakeSocket()
    const req = { headers: { upgrade: 'WebSocket', 'sec-websocket-key': 'abc' } } as any
    expect(() => upgrade(req, socket as any)).not.toThrow()
    expect(socket.all().toString('utf8')).toContain('101 Switching Protocols')
  })

  it('upgrade rejects non-websocket and keyless requests', () => {
    const socket = new FakeSocket()
    expect(() => upgrade({ headers: {} } as any, socket as any)).toThrow(HandshakeError)
    expect(() => upgrade({ headers: { upgrade: 'websocket' } } as any, socket as any)).toThrow(
      HandshakeError,
    )
    // Nothing should have been written on a rejected handshake.
    expect(socket.written).toHaveLength(0)
  })
})

describe('frame codec', () => {
  it('round-trips a small text frame', () => {
    const { frames, rest } = decodeFrames(encodeFrame(OPCODES.text, 'hello'))
    expect(frames).toHaveLength(1)
    expect(frames[0]!.opcode).toBe(OPCODES.text)
    expect(frames[0]!.payload.toString('utf8')).toBe('hello')
    expect(frames[0]!.fin).toBe(true)
    expect(rest).toHaveLength(0)
  })

  it('round-trips a binary frame preserving bytes', () => {
    const data = Buffer.from([0x00, 0xff, 0x10, 0x7f, 0x80])
    const { frames } = decodeFrames(encodeFrame(OPCODES.binary, data))
    expect(frames[0]!.opcode).toBe(OPCODES.binary)
    expect(frames[0]!.payload.equals(data)).toBe(true)
  })

  it('round-trips a 16-bit-length payload (126..65535)', () => {
    const text = 'x'.repeat(1000)
    const { frames } = decodeFrames(encodeFrame(OPCODES.text, text))
    expect(frames[0]!.payload).toHaveLength(1000)
    expect(frames[0]!.payload.toString('utf8')).toBe(text)
  })

  it('round-trips a large 64-bit-length payload (>65535)', () => {
    const text = 'y'.repeat(70_000)
    const { frames, rest } = decodeFrames(encodeFrame(OPCODES.text, text))
    expect(frames[0]!.payload).toHaveLength(70_000)
    expect(frames[0]!.payload.toString('utf8')).toBe(text)
    expect(rest).toHaveLength(0)
  })

  it('decodes a MASKED client frame and unmasks correctly', () => {
    const frame = maskedFrame(OPCODES.text, 'masked payload')
    // The MASK bit (byte 1, high bit) must be set on the wire.
    expect((frame[1]! & 0x80) !== 0).toBe(true)
    const { frames } = decodeFrames(frame)
    expect(frames[0]!.payload.toString('utf8')).toBe('masked payload')
  })

  it('unmasks a large masked payload byte-for-byte', () => {
    const data = Buffer.from(Array.from({ length: 500 }, (_, i) => i % 256))
    const masked = encodeFrame(OPCODES.binary, data, { mask: true })
    const { frames } = decodeFrames(masked)
    expect(frames[0]!.payload.equals(data)).toBe(true)
  })

  it('builds and decodes a close frame with code and reason', () => {
    const { frames } = decodeFrames(closeFrame(1000, 'bye'))
    expect(frames[0]!.opcode).toBe(OPCODES.close)
    expect(frames[0]!.payload.readUInt16BE(0)).toBe(1000)
    expect(frames[0]!.payload.subarray(2).toString('utf8')).toBe('bye')
  })

  it('builds an empty close frame when given no code', () => {
    const { frames } = decodeFrames(closeFrame())
    expect(frames[0]!.opcode).toBe(OPCODES.close)
    expect(frames[0]!.payload).toHaveLength(0)
  })

  it('builds ping and pong control frames', () => {
    const ping = decodeFrames(pingFrame()).frames[0]!
    const pong = decodeFrames(pongFrame()).frames[0]!
    expect(ping.opcode).toBe(OPCODES.ping)
    expect(pong.opcode).toBe(OPCODES.pong)
  })

  it('decodes multiple frames from one buffer', () => {
    const buffer = Buffer.concat([
      encodeFrame(OPCODES.text, 'one'),
      encodeFrame(OPCODES.text, 'two'),
    ])
    const { frames } = decodeFrames(buffer)
    expect(frames).toHaveLength(2)
    expect(frames.map((f) => f.payload.toString('utf8'))).toEqual(['one', 'two'])
  })

  it('handles a partial buffer by returning the leftover as rest', () => {
    const full = encodeFrame(OPCODES.text, 'incomplete payload')
    const partial = full.subarray(0, -5)
    const { frames, rest } = decodeFrames(partial)
    expect(frames).toHaveLength(0)
    expect(rest.equals(partial)).toBe(true)
    // Feeding the remainder completes the frame.
    const completed = decodeFrames(Buffer.concat([rest, full.subarray(-5)]))
    expect(completed.frames[0]!.payload.toString('utf8')).toBe('incomplete payload')
  })

  it('handles a partial extended-length header as rest', () => {
    // Only the first 3 bytes of a 16-bit-length frame: opcode + 0x7E + 1 length byte.
    const full = encodeFrame(OPCODES.text, 'z'.repeat(300))
    const partial = full.subarray(0, 3)
    const { frames, rest } = decodeFrames(partial)
    expect(frames).toHaveLength(0)
    expect(rest.equals(partial)).toBe(true)
  })
})

describe('Connection', () => {
  it('exposes an id and sends a decodable text frame over a fake socket', () => {
    const socket = new FakeSocket()
    const connection = new Connection(socket, '123.456')
    connection.send('hello world')

    expect(connection.id).toBe('123.456')
    expect(socket.written).toHaveLength(1)
    const { frames } = decodeFrames(socket.all())
    expect(frames[0]!.opcode).toBe(OPCODES.text)
    expect(frames[0]!.payload.toString('utf8')).toBe('hello world')
  })

  it('sendJson encodes JSON as a text frame', () => {
    const socket = new FakeSocket()
    const connection = new Connection(socket)
    connection.sendJson({ event: 'test', n: 1 })

    const { frames } = decodeFrames(socket.all())
    expect(frames[0]!.opcode).toBe(OPCODES.text)
    expect(JSON.parse(frames[0]!.payload.toString('utf8'))).toEqual({ event: 'test', n: 1 })
  })

  it('ping writes a ping control frame', () => {
    const socket = new FakeSocket()
    const connection = new Connection(socket)
    connection.ping()

    const { frames } = decodeFrames(socket.all())
    expect(frames).toHaveLength(1)
    expect(frames[0]!.opcode).toBe(OPCODES.ping)
  })

  it('close sends a close frame, ends the socket, and is idempotent', () => {
    const socket = new FakeSocket()
    const connection = new Connection(socket)
    connection.close(1001, 'going away')

    const { frames } = decodeFrames(socket.all())
    expect(frames[0]!.opcode).toBe(OPCODES.close)
    expect(frames[0]!.payload.readUInt16BE(0)).toBe(1001)
    expect(socket.ended).toBe(true)
    expect(connection.isClosed).toBe(true)

    // Second close (and subsequent sends) are no-ops.
    connection.close()
    connection.send('after close')
    expect(socket.written).toHaveLength(1)
  })

  it('tracks subscribed channels on its channels set', () => {
    const connection = new Connection(new FakeSocket())
    connection.channels.add('orders')
    expect(connection.channels.has('orders')).toBe(true)
    expect(connection.channels.size).toBe(1)
  })

  it('generateSocketId produces distinct dot-separated ids', () => {
    const a = generateSocketId()
    const b = generateSocketId()
    expect(a).toMatch(/^\d+\.\d+$/)
    expect(a).not.toBe(b)
  })
})

describe('ChannelManager', () => {
  it('subscribe adds members and reflects on the connection', () => {
    const manager = new ChannelManager()
    const connection = new Connection(new FakeSocket())
    manager.subscribe('chat', connection)

    expect(manager.count('chat')).toBe(1)
    expect(manager.members('chat').has(connection)).toBe(true)
    expect(connection.channels.has('chat')).toBe(true)
  })

  it('unsubscribe removes a member and prunes the empty channel', () => {
    const manager = new ChannelManager()
    const connection = new Connection(new FakeSocket())
    manager.subscribe('chat', connection)
    manager.unsubscribe('chat', connection)

    expect(manager.count('chat')).toBe(0)
    expect(connection.channels.has('chat')).toBe(false)
    expect(manager.channelNames()).not.toContain('chat')
  })

  it('unsubscribeAll removes a connection from every channel', () => {
    const manager = new ChannelManager()
    const connection = new Connection(new FakeSocket())
    // Use several channels: deleting mid-iteration over the connection's set would skip some.
    const names = ['a', 'b', 'c', 'd']
    for (const name of names) manager.subscribe(name, connection)
    manager.unsubscribeAll(connection)

    for (const name of names) expect(manager.count(name)).toBe(0)
    expect(connection.channels.size).toBe(0)
    expect(manager.channelNames()).toHaveLength(0)
  })
})

describe('ReverbServer', () => {
  it('sends pusher:connection_established on connect with a socket id', () => {
    const server = new ReverbServer()
    const socket = new FakeSocket()
    const connection = server.handleConnection(socket, '111.222')

    const message = decodeJsonAt(socket, 0)
    expect(message.event).toBe('pusher:connection_established')
    expect(JSON.parse(message.data).socket_id).toBe('111.222')
    expect(server.connections.get('111.222')).toBe(connection)
  })

  it('subscribe adds to a channel and acks subscription_succeeded', () => {
    const server = new ReverbServer()
    const socket = new FakeSocket()
    const connection = server.handleConnection(socket)
    socket.emitData(
      maskedFrame(
        OPCODES.text,
        JSON.stringify({
          event: 'pusher:subscribe',
          data: { channel: 'orders' },
        }),
      ),
    )

    expect(server.channels.count('orders')).toBe(1)
    expect(connection.channels.has('orders')).toBe(true)
    const ack = decodeJsonAt(socket)
    expect(ack.event).toBe('pusher_internal:subscription_succeeded')
    expect(ack.channel).toBe('orders')
  })

  it('broadcast reaches every subscriber of a channel', () => {
    const server = new ReverbServer()
    const a = new FakeSocket()
    const b = new FakeSocket()
    server.handleConnection(a)
    server.handleConnection(b)
    for (const s of [a, b]) {
      s.emitData(
        maskedFrame(
          OPCODES.text,
          JSON.stringify({
            event: 'pusher:subscribe',
            data: { channel: 'news' },
          }),
        ),
      )
    }

    const delivered = server.broadcast('news', 'story.published', { id: 7 })
    expect(delivered).toBe(2)
    const last = decodeJsonAt(a)
    expect(last.event).toBe('story.published')
    expect(last.channel).toBe('news')
    expect(last.data).toEqual({ id: 7 })
  })

  it('unsubscribe removes the connection from the channel', () => {
    const server = new ReverbServer()
    const socket = new FakeSocket()
    const connection = server.handleConnection(socket)
    socket.emitData(
      maskedFrame(
        OPCODES.text,
        JSON.stringify({
          event: 'pusher:subscribe',
          data: { channel: 'orders' },
        }),
      ),
    )
    expect(server.channels.count('orders')).toBe(1)

    socket.emitData(
      maskedFrame(
        OPCODES.text,
        JSON.stringify({
          event: 'pusher:unsubscribe',
          data: { channel: 'orders' },
        }),
      ),
    )
    expect(server.channels.count('orders')).toBe(0)
    expect(connection.channels.has('orders')).toBe(false)
  })

  it('relays client-* events to other channel members but not the sender', () => {
    const server = new ReverbServer()
    const sender = new FakeSocket()
    const other = new FakeSocket()
    server.handleConnection(sender)
    server.handleConnection(other)
    for (const s of [sender, other]) {
      s.emitData(
        maskedFrame(
          OPCODES.text,
          JSON.stringify({
            event: 'pusher:subscribe',
            data: { channel: 'room' },
          }),
        ),
      )
    }

    const senderFramesBefore = decodeFrames(sender.all()).frames.length
    sender.emitData(
      maskedFrame(
        OPCODES.text,
        JSON.stringify({
          event: 'client-typing',
          channel: 'room',
          data: { user: 'ann' },
        }),
      ),
    )

    // The other member received the relayed event...
    const received = decodeJsonAt(other)
    expect(received.event).toBe('client-typing')
    expect(received.data).toEqual({ user: 'ann' })
    // ...but the sender did not get its own event echoed back.
    expect(decodeFrames(sender.all()).frames.length).toBe(senderFramesBefore)
  })

  it('answers pusher:ping with pusher:pong', () => {
    const server = new ReverbServer()
    const socket = new FakeSocket()
    server.handleConnection(socket)
    socket.emitData(maskedFrame(OPCODES.text, JSON.stringify({ event: 'pusher:ping' })))

    const pong = decodeJsonAt(socket)
    expect(pong.event).toBe('pusher:pong')
  })

  it('answers a ping control frame with a pong control frame', () => {
    const server = new ReverbServer()
    const socket = new FakeSocket()
    server.handleConnection(socket)
    socket.emitData(pingFrame(Buffer.from('hb')))

    const { frames } = decodeFrames(socket.all())
    const pong = frames.at(-1)!
    expect(pong.opcode).toBe(OPCODES.pong)
    expect(pong.payload.toString('utf8')).toBe('hb')
  })

  it('removes a connection on a close frame', () => {
    const server = new ReverbServer()
    const socket = new FakeSocket()
    const connection = server.handleConnection(socket)
    expect(server.connections.has(connection.id)).toBe(true)

    socket.emitData(closeFrame(1000))
    expect(server.connections.has(connection.id)).toBe(false)
  })

  it('honours the authorizeSubscription seam by rejecting unauthorised channels', () => {
    const server = new ReverbServer({
      authorizeSubscription: (_conn, channel) => !channel.startsWith('private-'),
    })
    const socket = new FakeSocket()
    server.handleConnection(socket)
    socket.emitData(
      maskedFrame(
        OPCODES.text,
        JSON.stringify({
          event: 'pusher:subscribe',
          data: { channel: 'private-secret', auth: 'sig' },
        }),
      ),
    )

    expect(server.channels.count('private-secret')).toBe(0)
    const error = decodeJsonAt(socket)
    expect(error.event).toBe('pusher:error')
    expect(error.data.code).toBe(4009)
  })

  it('WebSocketServer is an alias of ReverbServer', () => {
    expect(WebSocketServer).toBe(ReverbServer)
    expect(new WebSocketServer()).toBeInstanceOf(ReverbServer)
  })
})
