import { describe, expect, it, vi } from 'vitest'

import { RedisConnection } from './connection'
import { RedisManager } from './manager'
import { RedisError } from './resp'

import type { RedisConnectionConfig, SocketFactory, SocketLike } from './connection'

/** Yield to the microtask queue so a settled command can resume the next dependent write. */
async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

/**
 * A fake {@link SocketLike} — the deterministic stand-in for `node:net.Socket` that makes the whole
 * client testable without a live Redis. It records every {@link FakeSocket.write} (so assertions can
 * inspect the exact bytes sent), and {@link FakeSocket.reply}/{@link FakeSocket.emit} push inbound
 * bytes by firing the `'data'` listener, exactly as the kernel would. It fires `'connect'` as soon as
 * a `'connect'` listener attaches, simulating an already-reachable server.
 */
class FakeSocket implements SocketLike {
  /** Every buffer handed to {@link write}, in order. */
  readonly writes: Buffer[] = []
  /** `true` once {@link end} has been called. */
  ended = false
  /** `true` once {@link destroy} has been called. */
  destroyed = false

  private readonly listeners = new Map<string, ((...args: never[]) => void)[]>()

  write(data: Buffer): boolean {
    this.writes.push(data)
    return true
  }

  on(event: string, listener: (...args: never[]) => void): this {
    const bucket = this.listeners.get(event) ?? []
    bucket.push(listener)
    this.listeners.set(event, bucket)
    // Mimic a reachable server: connect resolves as soon as someone is listening.
    if (event === 'connect') this.emit('connect')
    return this
  }

  off(event: string, listener: (...args: never[]) => void): this {
    const bucket = this.listeners.get(event)
    if (bucket)
      this.listeners.set(
        event,
        bucket.filter((fn) => fn !== listener),
      )
    return this
  }

  end(): void {
    this.ended = true
  }

  destroy(): void {
    this.destroyed = true
  }

  /** Fire every listener registered for `event` with `args`. */
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      ;(listener as (...a: unknown[]) => void)(...args)
    }
  }

  /** Push a raw RESP reply string to the connection by firing a `'data'` event. */
  reply(resp: string): void {
    this.emit('data', Buffer.from(resp, 'utf8'))
  }

  /** All bytes written so far, concatenated to a string — for byte-level assertions. */
  written(): string {
    return Buffer.concat(this.writes).toString('utf8')
  }

  /** The bytes of the Nth write (0-based) as a string. */
  writeAt(index: number): string {
    return (this.writes[index] ?? Buffer.alloc(0)).toString('utf8')
  }
}

/** Build a connection wired to a fresh {@link FakeSocket}, returning both. */
function makeConnection(config: Omit<RedisConnectionConfig, 'socketFactory'> = {}): {
  connection: RedisConnection
  socket: FakeSocket
} {
  const socket = new FakeSocket()
  const socketFactory: SocketFactory = () => socket
  const connection = new RedisConnection({ ...config, socketFactory })
  return { connection, socket }
}

/** A throwaway {@link FakeSocket} for manager tests that never exchange real traffic. */
function fakeSocket(): FakeSocket {
  return new FakeSocket()
}

describe('RedisConnection.command', () => {
  it('encodes and writes the command, then resolves with the parsed reply', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.command('PING')
    expect(socket.written()).toContain('*1\r\n$4\r\nPING\r\n')
    socket.reply('+PONG\r\n')
    expect(await pending).toBe('PONG')
  })

  it('rejects the command promise when Redis returns an -ERR reply', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.command('GET')
    socket.reply('-ERR wrong number of arguments\r\n')
    await expect(pending).rejects.toBeInstanceOf(RedisError)
    await expect(pending).rejects.toThrow('wrong number of arguments')
  })

  it('matches replies to commands in FIFO order', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const first = connection.command('GET', 'a')
    const second = connection.command('GET', 'b')
    // Two replies arrive in one chunk; they settle the two commands in order.
    socket.reply('$1\r\nA\r\n$1\r\nB\r\n')
    expect(await first).toBe('A')
    expect(await second).toBe('B')
  })
})

describe('RedisConnection connect handshake', () => {
  it('issues AUTH then SELECT on connect when configured (asserts the bytes)', async () => {
    const { connection, socket } = makeConnection({ password: 'secret', db: 3 })
    const connecting = connection.connect()
    // AUTH is written first; reply to it, let the handshake resume, then reply to SELECT.
    expect(socket.writeAt(0)).toBe('*2\r\n$4\r\nAUTH\r\n$6\r\nsecret\r\n')
    socket.reply('+OK\r\n')
    await flush()
    expect(socket.writeAt(1)).toBe('*2\r\n$6\r\nSELECT\r\n$1\r\n3\r\n')
    socket.reply('+OK\r\n')
    await connecting
    expect(socket.writes).toHaveLength(2)
  })

  it('issues AUTH with username and password for ACL auth', async () => {
    const { connection, socket } = makeConnection({ username: 'alice', password: 'pw' })
    const connecting = connection.connect()
    socket.reply('+OK\r\n')
    await connecting
    expect(socket.writeAt(0)).toBe('*3\r\n$4\r\nAUTH\r\n$5\r\nalice\r\n$2\r\npw\r\n')
    expect(socket.writes).toHaveLength(1)
  })

  it('issues no handshake commands for an unauthenticated db-0 connection', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    expect(socket.writes).toHaveLength(0)
  })

  it('connect() is idempotent (shares one in-flight promise)', async () => {
    const { connection } = makeConnection()
    const a = connection.connect()
    const b = connection.connect()
    expect(a).toBe(b)
    await a
  })
})

describe('RedisConnection string commands', () => {
  it('set + get round-trips (OK then the stored value)', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const setting = connection.set('k', 'foo')
    expect(socket.written()).toContain('*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$3\r\nfoo\r\n')
    socket.reply('+OK\r\n')
    expect(await setting).toBe('OK')

    const getting = connection.get('k')
    socket.reply('$3\r\nfoo\r\n')
    expect(await getting).toBe('foo')
  })

  it('set with ex/nx options appends the right flags', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const setting = connection.set('k', 'v', { ex: 60, nx: true })
    socket.reply('+OK\r\n')
    await setting
    const written = socket.written()
    expect(written).toContain('$2\r\nEX\r\n$2\r\n60\r\n')
    expect(written).toContain('$2\r\nNX\r\n')
  })

  it('get returns null for a missing key (null bulk)', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const getting = connection.get('missing')
    socket.reply('$-1\r\n')
    expect(await getting).toBeNull()
  })

  it('incr returns an integer', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const incrementing = connection.incr('counter')
    expect(socket.written()).toContain('*2\r\n$4\r\nINCR\r\n$7\r\ncounter\r\n')
    socket.reply(':1\r\n')
    const result = await incrementing
    expect(result).toBe(1)
    expect(typeof result).toBe('number')
  })

  it('incrby increments by the given amount', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const incrementing = connection.incrby('counter', 5)
    socket.reply(':6\r\n')
    expect(await incrementing).toBe(6)
    expect(socket.written()).toContain('$6\r\nINCRBY\r\n')
  })

  it('exists and del map to integers', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const existing = connection.exists('a', 'b')
    expect(socket.written()).toContain('*3\r\n$6\r\nEXISTS\r\n$1\r\na\r\n$1\r\nb\r\n')
    socket.reply(':2\r\n')
    expect(await existing).toBe(2)

    const deleting = connection.del('a', 'b')
    socket.reply(':2\r\n')
    expect(await deleting).toBe(2)
  })

  it('expire and ttl report timeout state', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const expiring = connection.expire('k', 100)
    socket.reply(':1\r\n')
    expect(await expiring).toBe(true)

    const checking = connection.ttl('k')
    socket.reply(':100\r\n')
    expect(await checking).toBe(100)
  })
})

describe('RedisConnection hash + list + set commands', () => {
  it('hset writes the field and hgetall folds the flat reply into a record', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const setting = connection.hset('h', 'name', 'mason')
    expect(socket.written()).toContain(
      '*4\r\n$4\r\nHSET\r\n$1\r\nh\r\n$4\r\nname\r\n$5\r\nmason\r\n',
    )
    socket.reply(':1\r\n')
    expect(await setting).toBe(1)

    const all = connection.hgetall('h')
    socket.reply('*4\r\n$1\r\na\r\n$1\r\n1\r\n$1\r\nb\r\n$1\r\n2\r\n')
    expect(await all).toStrictEqual({ a: '1', b: '2' })
  })

  it('hgetall maps a RESP3 map reply too', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const all = connection.hgetall('h')
    socket.reply('%1\r\n$1\r\na\r\n$1\r\n1\r\n')
    expect(await all).toStrictEqual({ a: '1' })
  })

  it('lpush/rpush return the length and lrange returns the elements', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pushing = connection.rpush('list', 'a', 'b')
    expect(socket.written()).toContain('*4\r\n$5\r\nRPUSH\r\n$4\r\nlist\r\n$1\r\na\r\n$1\r\nb\r\n')
    socket.reply(':2\r\n')
    expect(await pushing).toBe(2)

    const range = connection.lrange('list', 0, -1)
    socket.reply('*2\r\n$1\r\na\r\n$1\r\nb\r\n')
    expect(await range).toStrictEqual(['a', 'b'])
  })

  it('lpop returns the head or null when empty', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const popping = connection.lpop('list')
    socket.reply('$1\r\na\r\n')
    expect(await popping).toBe('a')

    const empty = connection.lpop('list')
    socket.reply('$-1\r\n')
    expect(await empty).toBeNull()
  })

  it('sadd returns added count and smembers returns the members', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const adding = connection.sadd('s', 'x', 'y')
    socket.reply(':2\r\n')
    expect(await adding).toBe(2)

    const members = connection.smembers('s')
    socket.reply('*2\r\n$1\r\nx\r\n$1\r\ny\r\n')
    const result = await members
    expect(result).toContain('x')
    expect(result).toHaveLength(2)
  })
})

describe('RedisConnection eval / ping / flushdb', () => {
  it('ping resolves PONG and echoes a message', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const p1 = connection.ping()
    socket.reply('+PONG\r\n')
    expect(await p1).toBe('PONG')

    const p2 = connection.ping('hi')
    socket.reply('$2\r\nhi\r\n')
    expect(await p2).toBe('hi')
  })

  it('eval writes the script, numkeys, keys and args; returns the raw reply', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const running = connection.eval('return 1', ['k1'], ['a1'])
    const written = socket.written()
    expect(written).toContain('$4\r\nEVAL\r\n')
    // numkeys is the keys length (1), then the key, then the arg.
    expect(written).toContain('$1\r\n1\r\n$2\r\nk1\r\n$2\r\na1\r\n')
    socket.reply(':1\r\n')
    expect(await running).toBe(1)
  })

  it('flushdb resolves OK', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const flushing = connection.flushdb()
    expect(socket.written()).toContain('*1\r\n$7\r\nFLUSHDB\r\n')
    socket.reply('+OK\r\n')
    expect(await flushing).toBe('OK')
  })
})

describe('RedisConnection key prefix', () => {
  it('prepends the configured prefix to key arguments', async () => {
    const { connection, socket } = makeConnection({ prefix: 'app:' })
    await connection.connect()
    expect(connection.prefix).toBe('app:')
    const getting = connection.get('user')
    expect(socket.written()).toContain('$8\r\napp:user\r\n')
    socket.reply('$-1\r\n')
    expect(await getting).toBeNull()
  })

  it('applies the prefix to every key of a multi-key command', async () => {
    const { connection, socket } = makeConnection({ prefix: 'p:' })
    await connection.connect()
    const deleting = connection.del('a', 'b')
    const written = socket.written()
    expect(written).toContain('$3\r\np:a\r\n')
    expect(written).toContain('$3\r\np:b\r\n')
    socket.reply(':2\r\n')
    expect(await deleting).toBe(2)
  })
})

describe('RedisConnection.pipeline and multi', () => {
  it('pipeline writes all commands and collects replies in order', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.pipeline([
      ['SET', 'k', 'v'],
      ['INCR', 'n'],
      ['GET', 'k'],
    ])
    // All three were written before any reply arrived.
    expect(socket.writes).toHaveLength(3)
    socket.reply('+OK\r\n:1\r\n$1\r\nv\r\n')
    expect(await pending).toStrictEqual(['OK', 1, 'v'])
  })

  it('multi wraps the commands in MULTI/EXEC and returns the EXEC array', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.multi([
      ['SET', 'k', 'v'],
      ['INCR', 'n'],
    ])
    expect(socket.writeAt(0)).toContain('MULTI')
    expect(socket.writeAt(3)).toContain('EXEC')
    // MULTI -> +OK, queued cmds -> +QUEUED, EXEC -> array of results.
    socket.reply('+OK\r\n+QUEUED\r\n+QUEUED\r\n*2\r\n+OK\r\n:1\r\n')
    expect(await pending).toStrictEqual(['OK', 1])
  })
})

describe('RedisConnection pub/sub', () => {
  it('subscribe enters subscriber mode and routes a message frame to the handler', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const received: { message: string; channel: string }[] = []
    const subscribing = connection.subscribe('news', (message, channel) => {
      received.push({ message, channel })
    })
    expect(socket.written()).toContain('*2\r\n$9\r\nSUBSCRIBE\r\n$4\r\nnews\r\n')
    // Subscribe acknowledgement, then an inbound published message.
    socket.reply('*3\r\n$9\r\nsubscribe\r\n$4\r\nnews\r\n:1\r\n')
    await subscribing
    expect(connection.isSubscriber).toBe(true)

    socket.reply('*3\r\n$7\r\nmessage\r\n$4\r\nnews\r\n$5\r\nhello\r\n')
    expect(received).toStrictEqual([{ message: 'hello', channel: 'news' }])
  })

  it('psubscribe routes a pmessage frame with the pattern', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const handler = vi.fn()
    const subscribing = connection.psubscribe('news.*', handler)
    socket.reply('*3\r\n$10\r\npsubscribe\r\n$6\r\nnews.*\r\n:1\r\n')
    await subscribing

    socket.reply('*4\r\n$8\r\npmessage\r\n$6\r\nnews.*\r\n$9\r\nnews.tech\r\n$2\r\nhi\r\n')
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith('hi', 'news.tech', 'news.*')
  })

  it('publish writes PUBLISH and returns the subscriber count', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const publishing = connection.publish('news', 'hello')
    expect(socket.written()).toContain('*3\r\n$7\r\nPUBLISH\r\n$4\r\nnews\r\n$5\r\nhello\r\n')
    socket.reply(':2\r\n')
    expect(await publishing).toBe(2)
  })
})

describe('RedisConnection lifecycle', () => {
  it('quit sends QUIT and half-closes the socket', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const quitting = connection.quit()
    socket.reply('+OK\r\n')
    await quitting
    expect(socket.written()).toContain('*1\r\n$4\r\nQUIT\r\n')
    expect(socket.ended).toBe(true)
  })

  it('disconnect destroys the socket and rejects in-flight commands', async () => {
    const { connection, socket } = makeConnection()
    await connection.connect()
    const pending = connection.command('GET', 'k')
    connection.disconnect()
    expect(socket.destroyed).toBe(true)
    await expect(pending).rejects.toThrow('Connection closed.')
  })

  it('rejects commands issued before connect', async () => {
    const { connection } = makeConnection()
    await expect(connection.command('PING')).rejects.toThrow('Connection is not open')
  })
})

describe('RedisManager', () => {
  it('resolves the default connection and caches it', () => {
    const manager = new RedisManager({
      connections: { default: { host: '127.0.0.1', port: 6379 } },
      socketFactory: fakeSocket,
    })
    expect(manager.getDefaultConnection()).toBe('default')
    const a = manager.connection()
    expect(a).toBeInstanceOf(RedisConnection)
    expect(manager.connection()).toBe(a)
  })

  it('resolves a named connection distinct from the default', () => {
    const manager = new RedisManager({
      connections: { default: {}, cache: { db: 2 } },
      socketFactory: fakeSocket,
    })
    const def = manager.connection('default')
    const cache = manager.connection('cache')
    expect(cache).toBeInstanceOf(RedisConnection)
    expect(cache).not.toBe(def)
  })

  it('honours a configured default name', () => {
    const manager = new RedisManager({
      default: 'cache',
      connections: { cache: {} },
      socketFactory: fakeSocket,
    })
    expect(manager.getDefaultConnection()).toBe('cache')
    expect(manager.connection()).toBe(manager.connection('cache'))
  })

  it('extend registers a custom factory, returns this, and re-resolves after replacement', () => {
    const manager = new RedisManager()
    const built: RedisConnection[] = []
    const result = manager.extend('custom', () => {
      const c = new RedisConnection({ socketFactory: fakeSocket })
      built.push(c)
      return c
    })
    expect(result).toBe(manager)
    const first = manager.connection('custom')
    expect(first).toBeInstanceOf(RedisConnection)

    manager.extend('custom', () => {
      const c = new RedisConnection({ socketFactory: fakeSocket })
      built.push(c)
      return c
    })
    const second = manager.connection('custom')
    expect(second).not.toBe(first)
  })

  it('throws for an unknown connection name', () => {
    const manager = new RedisManager()
    expect(() => manager.connection('nope')).toThrow('Redis connection [nope] is not defined.')
  })

  it('disconnectAll tears down resolved connections', async () => {
    const sockets: FakeSocket[] = []
    const manager = new RedisManager({
      connections: { default: {} },
      socketFactory: () => {
        const s = fakeSocket()
        sockets.push(s)
        return s
      },
    })
    const connection = manager.connection()
    await connection.connect()
    manager.disconnectAll()
    expect(sockets[0]!.destroyed).toBe(true)
    // After teardown a fresh instance is built.
    expect(manager.connection()).not.toBe(connection)
  })
})
