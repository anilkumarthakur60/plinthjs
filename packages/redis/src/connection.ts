/**
 * {@link RedisConnection} — a single connection to a Redis server, the `Illuminate\Redis\Connections\
 * Connection` equivalent. It owns a {@link SocketLike} (a structural seam over `node:net.Socket` so
 * tests inject a fake), encodes commands through {@link encodeCommand}, and resolves each reply via a
 * {@link RespParser} fed from the socket's `'data'` stream.
 *
 * Replies are matched to requests by a strict FIFO queue: Redis answers commands in the order it
 * received them, so the connection keeps a queue of pending resolvers and settles them head-first as
 * frames arrive (an error frame rejects with the {@link RedisError}). This same machinery powers
 * {@link RedisConnection.pipeline} (write many, collect in order) and {@link RedisConnection.multi}
 * (MULTI…EXEC). Pub/sub layers on top: once subscribed, inbound `message`/`pmessage` frames are routed
 * to the registered handlers instead of the command queue.
 */

import { createConnection } from 'node:net'

import { encodeCommand, RedisError, RespParser, toText } from './resp'

import type { RedisReply, RespMap } from './resp'

/**
 * The structural socket contract {@link RedisConnection} depends on — the seam that lets tests inject
 * a fake in place of a real `node:net.Socket`. Only the members the connection actually uses are
 * required, so any object shaped like this (including the genuine socket) satisfies it.
 */
export interface SocketLike {
  /** Write bytes to the peer. Returns `false` when the kernel buffer is full (back-pressure). */
  write(data: Buffer): boolean
  /** Subscribe to a socket event — `'data'`/`'error'`/`'close'`/`'connect'` are what we consume. */
  on(event: string, listener: (...args: never[]) => void): this
  /** Remove a previously-registered listener. */
  off?(event: string, listener: (...args: never[]) => void): this
  /** Half-close the connection, optionally flushing a final `payload` first. */
  end(payload?: Buffer): void
  /** Forcibly destroy the socket, optionally with an error. */
  destroy(error?: Error): void
}

/** Builds the underlying {@link SocketLike} for a connection — the `node:net.createConnection` seam. */
export type SocketFactory = (options: { host: string; port: number }) => SocketLike

/** A handler invoked for each `subscribe` message: `(message, channel)`. */
export type MessageHandler = (message: string, channel: string) => void

/** A handler invoked for each `psubscribe` message: `(message, channel, pattern)`. */
export type PMessageHandler = (message: string, channel: string, pattern: string) => void

/** Options for {@link RedisConnection.set} — the expiry and existence flags of Redis `SET`. */
export interface SetOptions {
  /** Set the key's TTL to this many seconds (`EX`). */
  ex?: number
  /** Set the key's TTL to this many milliseconds (`PX`). */
  px?: number
  /** Only set when the key does **not** already exist (`NX`). */
  nx?: boolean
  /** Only set when the key **does** already exist (`XX`). */
  xx?: boolean
  /** Return the old value stored at the key (`GET`, Redis 6.2+). */
  get?: boolean
  /** Retain the existing TTL when overwriting (`KEEPTTL`). */
  keepttl?: boolean
}

/** Configuration for a {@link RedisConnection}. Mirrors a `config/database.php` `redis` entry. */
export interface RedisConnectionConfig {
  /** Server host. Defaults to `127.0.0.1`. */
  host?: string
  /** Server port. Defaults to `6379`. */
  port?: number
  /** Database index to `SELECT` on connect. Omitted means database `0` (no `SELECT` issued). */
  db?: number
  /** Password to `AUTH` with on connect. Omitted means no authentication. */
  password?: string
  /** Username for ACL-style `AUTH <user> <pass>` (Redis 6+). Requires `password`. */
  username?: string
  /** Key prefix transparently prepended to every key argument — the Laravel `options.prefix`. */
  prefix?: string
  /** Socket factory override; defaults to a `node:net` TCP connection. Injected by tests. */
  socketFactory?: SocketFactory
}

/** One queued command awaiting its reply — the resolver pair plus whether errors should reject. */
interface Pending {
  resolve: (reply: RedisReply) => void
  reject: (error: Error) => void
}

/** A subscription registration, a discriminated union so the right handler signature is invoked. */
type Subscription =
  | { pattern: false; handler: MessageHandler }
  | { pattern: true; handler: PMessageHandler }

/** Reply frames Redis pushes in subscriber mode that this connection routes rather than resolves. */
const PUSH_KINDS = new Set([
  'message',
  'pmessage',
  'subscribe',
  'unsubscribe',
  'psubscribe',
  'punsubscribe',
])

/**
 * `RedisConnection` — a live connection speaking RESP over a {@link SocketLike}. Construct it with a
 * config (host/port/db/password/prefix); call {@link RedisConnection.connect} to open the socket and
 * run the AUTH/SELECT handshake, then issue commands via the typed sugar methods or the raw
 * {@link RedisConnection.command}.
 */
export class RedisConnection {
  private readonly host: string
  private readonly port: number
  private readonly db: number
  private readonly password: string | undefined
  private readonly username: string | undefined
  private readonly keyPrefix: string
  private readonly socketFactory: SocketFactory

  private socket: SocketLike | undefined
  private readonly parser = new RespParser()
  private readonly queue: Pending[] = []
  private readonly subscriptions = new Map<string, Subscription>()
  private subscriberMode = false
  private connectPromise: Promise<void> | undefined

  /**
   * @param config Host/port/db/password/prefix plus the optional socket factory the tests inject.
   */
  constructor(config: RedisConnectionConfig = {}) {
    this.host = config.host ?? '127.0.0.1'
    this.port = config.port ?? 6379
    this.db = config.db ?? 0
    this.password = config.password
    this.username = config.username
    this.keyPrefix = config.prefix ?? ''
    this.socketFactory = config.socketFactory ?? defaultSocketFactory
  }

  /** The configured key prefix applied to every key argument. */
  get prefix(): string {
    return this.keyPrefix
  }

  /** `true` once {@link RedisConnection.subscribe}/`psubscribe` has put the connection in pub/sub mode. */
  get isSubscriber(): boolean {
    return this.subscriberMode
  }

  /**
   * Open the socket and run the connect handshake — `AUTH <password>` (or `AUTH <user> <pass>`) when a
   * password is configured, then `SELECT <db>` for any non-zero database. Idempotent: concurrent or
   * repeated calls share the same in-flight promise and resolve once the socket is connected.
   */
  connect(): Promise<void> {
    if (this.connectPromise !== undefined) return this.connectPromise
    this.connectPromise = this.openSocket()
    return this.connectPromise
  }

  /** Create the socket, wire its event handlers, and resolve once `'connect'` fires. */
  private openSocket(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const socket = this.socketFactory({ host: this.host, port: this.port })
      this.socket = socket
      socket.on('data', (chunk: Buffer) => {
        this.onData(chunk)
      })
      socket.on('error', (error: Error) => {
        this.onError(error)
      })
      socket.on('close', () => {
        this.onClose()
      })
      socket.on('connect', () => {
        void this.handshake().then(resolve, reject)
      })
    })
  }

  /** Issue the AUTH/SELECT handshake commands in order. */
  private async handshake(): Promise<void> {
    if (this.password !== undefined) {
      await (this.username === undefined
        ? this.command('AUTH', this.password)
        : this.command('AUTH', this.username, this.password))
    }
    if (this.db !== 0) {
      await this.command('SELECT', this.db)
    }
  }

  /**
   * Send a raw command and resolve with its parsed reply — the `Redis::command` equivalent. The
   * command is encoded to RESP, written to the socket, and a resolver is queued; the next inbound
   * frame settles it (an error frame rejects with the {@link RedisError}). Auto-connects on first use.
   *
   * @param args The command name followed by its arguments.
   * @returns The parsed reply, or a rejection carrying the server's {@link RedisError}.
   */
  command(...args: (string | number | Buffer)[]): Promise<RedisReply> {
    return new Promise<RedisReply>((resolve, reject) => {
      const socket = this.socket
      if (socket === undefined) {
        reject(new RedisError('Connection is not open. Call connect() first.'))
        return
      }
      this.queue.push({ resolve, reject })
      socket.write(encodeCommand(args))
    })
  }

  /**
   * Run several commands as a pipeline — all are written back-to-back, then their replies are
   * collected in order. This is throughput, not atomicity (use {@link RedisConnection.multi} for a
   * transaction). Each element of `commands` is a full argument list, e.g. `['SET', 'k', 'v']`.
   *
   * @param commands The command argument lists to pipeline.
   * @returns The replies, one per command, in the same order.
   */
  pipeline(commands: (string | number | Buffer)[][]): Promise<RedisReply[]> {
    const replies = commands.map(
      (args) =>
        new Promise<RedisReply>((resolve, reject) => {
          const socket = this.socket
          if (socket === undefined) {
            reject(new RedisError('Connection is not open. Call connect() first.'))
            return
          }
          this.queue.push({ resolve, reject })
          socket.write(encodeCommand(args))
        }),
    )
    return Promise.all(replies)
  }

  /**
   * Run `commands` inside a `MULTI`/`EXEC` transaction — the `Redis::transaction` equivalent. The
   * commands are queued on the server between `MULTI` and `EXEC`; the resolved value is the array
   * `EXEC` returns, one entry per queued command (or `null` if the transaction was aborted).
   *
   * @param commands The command argument lists to run atomically.
   * @returns The `EXEC` reply: an array of per-command replies, or `null` when discarded.
   */
  async multi(commands: (string | number | Buffer)[][]): Promise<RedisReply> {
    const frames: (string | number | Buffer)[][] = [['MULTI'], ...commands, ['EXEC']]
    const replies = await this.pipeline(frames)
    return replies.at(-1) ?? null
  }

  /**
   * Enter subscriber mode and register `handler` for messages on each of `channels` — the
   * `Redis::subscribe` equivalent. Inbound `message` frames invoke `handler(message, channel)`.
   * The returned promise resolves once the `SUBSCRIBE` acknowledgement has been received.
   *
   * @param channels The channel name(s) to subscribe to.
   * @param handler Invoked with `(message, channel)` for each published message.
   */
  async subscribe(channels: string | string[], handler: MessageHandler): Promise<void> {
    const list = Array.isArray(channels) ? channels : [channels]
    for (const channel of list) {
      this.subscriptions.set(channel, { pattern: false, handler })
    }
    this.subscriberMode = true
    await this.command('SUBSCRIBE', ...list)
  }

  /**
   * Enter subscriber mode and register `handler` for each glob `patterns` — the `Redis::psubscribe`
   * equivalent. Inbound `pmessage` frames invoke `handler(message, channel, pattern)`.
   *
   * @param patterns The glob pattern(s) to subscribe to.
   * @param handler Invoked with `(message, channel, pattern)` for each matching message.
   */
  async psubscribe(patterns: string | string[], handler: PMessageHandler): Promise<void> {
    const list = Array.isArray(patterns) ? patterns : [patterns]
    for (const pattern of list) {
      this.subscriptions.set(pattern, { pattern: true, handler })
    }
    this.subscriberMode = true
    await this.command('PSUBSCRIBE', ...list)
  }

  /**
   * Stop receiving messages on `channels` (or all subscribed channels when omitted), the
   * `Redis::unsubscribe` equivalent. Sends `UNSUBSCRIBE` and forgets the local handlers.
   *
   * @param channels The channel(s) to drop; all current subscriptions when omitted.
   */
  async unsubscribe(channels?: string | string[]): Promise<void> {
    const list = channels === undefined ? [] : Array.isArray(channels) ? channels : [channels]
    for (const channel of list.length === 0 ? [...this.subscriptions.keys()] : list) {
      this.subscriptions.delete(channel)
    }
    await this.command('UNSUBSCRIBE', ...list)
    if (this.subscriptions.size === 0) this.subscriberMode = false
  }

  /**
   * Publish `message` to `channel` — the `Redis::publish` equivalent. Resolves with the number of
   * subscribers that received it.
   *
   * @param channel The channel to publish on.
   * @param message The payload to send.
   * @returns The count of clients that received the message.
   */
  async publish(channel: string, message: string): Promise<number> {
    return asInteger(await this.command('PUBLISH', channel, message))
  }

  // ── Command sugar (the typed `Redis::get`/`Redis::set`/… surface) ────────────────────────────────

  /** `GET key` — the bulk-string value, or `null` when the key is missing. Prefix-aware. */
  async get(key: string): Promise<string | null> {
    return asStringOrNull(await this.command('GET', this.applyPrefix(key)))
  }

  /**
   * `SET key value [EX|PX] [NX|XX] [GET] [KEEPTTL]` — the `Redis::set` equivalent. Resolves to `'OK'`
   * on a successful write, or `null` when an `NX`/`XX` guard prevented it (or, with `GET`, the prior
   * value). Prefix-aware.
   *
   * @param key The key to write.
   * @param value The value to store.
   * @param options Expiry/existence flags ({@link SetOptions}).
   */
  async set(key: string, value: string | number, options?: SetOptions): Promise<string | null> {
    const args: (string | number)[] = ['SET', this.applyPrefix(key), value]
    const opts = options ?? {}
    if (opts.ex !== undefined) args.push('EX', opts.ex)
    if (opts.px !== undefined) args.push('PX', opts.px)
    if (opts.keepttl === true) args.push('KEEPTTL')
    if (opts.nx === true) args.push('NX')
    if (opts.xx === true) args.push('XX')
    if (opts.get === true) args.push('GET')
    return asStringOrNull(await this.command(...args))
  }

  /** `SETEX key seconds value` — set with a second-resolution TTL in one round trip. Prefix-aware. */
  async setex(key: string, seconds: number, value: string | number): Promise<string | null> {
    return asStringOrNull(await this.command('SETEX', this.applyPrefix(key), seconds, value))
  }

  /** `DEL key [key …]` — the number of keys actually removed. Prefix-aware. */
  async del(...keys: string[]): Promise<number> {
    return asInteger(await this.command('DEL', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `EXISTS key [key …]` — how many of the given keys exist (`0` when none). Prefix-aware. */
  async exists(...keys: string[]): Promise<number> {
    return asInteger(await this.command('EXISTS', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `EXPIRE key seconds` — `true` if the timeout was set, `false` if the key does not exist. */
  async expire(key: string, seconds: number): Promise<boolean> {
    return asInteger(await this.command('EXPIRE', this.applyPrefix(key), seconds)) === 1
  }

  /** `TTL key` — remaining seconds, `-1` if no expiry, `-2` if the key is missing. Prefix-aware. */
  async ttl(key: string): Promise<number> {
    return asInteger(await this.command('TTL', this.applyPrefix(key)))
  }

  /** `INCR key` — the value after incrementing by one. Prefix-aware. */
  async incr(key: string): Promise<number> {
    return asInteger(await this.command('INCR', this.applyPrefix(key)))
  }

  /** `INCRBY key amount` — the value after incrementing by `amount`. Prefix-aware. */
  async incrby(key: string, amount: number): Promise<number> {
    return asInteger(await this.command('INCRBY', this.applyPrefix(key), amount))
  }

  /** `DECR key` — the value after decrementing by one. Prefix-aware. */
  async decr(key: string): Promise<number> {
    return asInteger(await this.command('DECR', this.applyPrefix(key)))
  }

  /** `DECRBY key amount` — the value after decrementing by `amount`. Prefix-aware. */
  async decrby(key: string, amount: number): Promise<number> {
    return asInteger(await this.command('DECRBY', this.applyPrefix(key), amount))
  }

  /** `HGET key field` — the field's value, or `null` when the field/key is absent. Prefix-aware. */
  async hget(key: string, field: string): Promise<string | null> {
    return asStringOrNull(await this.command('HGET', this.applyPrefix(key), field))
  }

  /** `HSET key field value` — the number of newly-created fields (`0` when it only updated). */
  async hset(key: string, field: string, value: string | number): Promise<number> {
    return asInteger(await this.command('HSET', this.applyPrefix(key), field, value))
  }

  /** `HGETALL key` — every field/value folded into a record (empty `{}` when the key is missing). */
  async hgetall(key: string): Promise<Record<string, string>> {
    return asRecord(await this.command('HGETALL', this.applyPrefix(key)))
  }

  /** `HDEL key field [field …]` — the number of fields actually removed. Prefix-aware. */
  async hdel(key: string, ...fields: string[]): Promise<number> {
    return asInteger(await this.command('HDEL', this.applyPrefix(key), ...fields))
  }

  /** `LPUSH key value [value …]` — the list length after the push. Prefix-aware. */
  async lpush(key: string, ...values: (string | number)[]): Promise<number> {
    return asInteger(await this.command('LPUSH', this.applyPrefix(key), ...values))
  }

  /** `RPUSH key value [value …]` — the list length after the push. Prefix-aware. */
  async rpush(key: string, ...values: (string | number)[]): Promise<number> {
    return asInteger(await this.command('RPUSH', this.applyPrefix(key), ...values))
  }

  /** `LPOP key` — the popped head element, or `null` when the list is empty. Prefix-aware. */
  async lpop(key: string): Promise<string | null> {
    return asStringOrNull(await this.command('LPOP', this.applyPrefix(key)))
  }

  /** `RPOP key` — the popped tail element, or `null` when the list is empty. Prefix-aware. */
  async rpop(key: string): Promise<string | null> {
    return asStringOrNull(await this.command('RPOP', this.applyPrefix(key)))
  }

  /** `LRANGE key start stop` — the elements in `[start, stop]` (inclusive, supports negatives). */
  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    return asStringArray(await this.command('LRANGE', this.applyPrefix(key), start, stop))
  }

  /** `LLEN key` — the length of the list (`0` when the key is missing). Prefix-aware. */
  async llen(key: string): Promise<number> {
    return asInteger(await this.command('LLEN', this.applyPrefix(key)))
  }

  /** `SADD key member [member …]` — the number of members newly added to the set. Prefix-aware. */
  async sadd(key: string, ...members: (string | number)[]): Promise<number> {
    return asInteger(await this.command('SADD', this.applyPrefix(key), ...members))
  }

  /** `SMEMBERS key` — every member of the set as an array (empty when the key is missing). */
  async smembers(key: string): Promise<string[]> {
    return asStringArray(await this.command('SMEMBERS', this.applyPrefix(key)))
  }

  /** `SREM key member [member …]` — the number of members actually removed. Prefix-aware. */
  async srem(key: string, ...members: (string | number)[]): Promise<number> {
    return asInteger(await this.command('SREM', this.applyPrefix(key), ...members))
  }

  /** `FLUSHDB` — clear the current database. Resolves to `'OK'`. */
  async flushdb(): Promise<string | null> {
    return asStringOrNull(await this.command('FLUSHDB'))
  }

  /**
   * `PING [message]` — health check. With no argument resolves to `'PONG'`; with a `message` echoes
   * it back.
   *
   * @param message Optional payload Redis echoes back instead of `PONG`.
   */
  async ping(message?: string): Promise<string | null> {
    return asStringOrNull(
      await (message === undefined ? this.command('PING') : this.command('PING', message)),
    )
  }

  /**
   * `EVAL script numkeys key [key …] arg [arg …]` — run a Lua script server-side, the `Redis::eval`
   * equivalent. Keys are prefix-applied (matching Laravel's behaviour); the raw reply is returned
   * untouched so the script's own return shape (int/string/array) is preserved.
   *
   * @param script The Lua source.
   * @param keys The `KEYS` array (prefix is applied to each).
   * @param args The `ARGV` array.
   */
  async eval(script: string, keys?: string[], args?: (string | number)[]): Promise<RedisReply> {
    const keyList = keys ?? []
    return this.command(
      'EVAL',
      script,
      keyList.length,
      ...keyList.map((key) => this.applyPrefix(key)),
      ...(args ?? []),
    )
  }

  /**
   * Gracefully close the connection with a `QUIT` — the `Redis::disconnect` equivalent. Sends `QUIT`,
   * waits for the `+OK`, then half-closes the socket. Safe to call when never connected (no-op).
   */
  async quit(): Promise<void> {
    if (this.socket === undefined) return
    try {
      await this.command('QUIT')
    } catch {
      // A server that drops the connection before replying to QUIT is an acceptable outcome.
    }
    this.socket.end()
    this.socket = undefined
    this.connectPromise = undefined
  }

  /** Forcibly tear down the socket without a `QUIT`, rejecting any in-flight commands. */
  disconnect(): void {
    this.socket?.destroy()
    this.socket = undefined
    this.connectPromise = undefined
    this.failPending(new RedisError('Connection closed.'))
  }

  /** Apply the configured key prefix to a single key. */
  protected applyPrefix(key: string): string {
    return this.keyPrefix === '' ? key : `${this.keyPrefix}${key}`
  }

  /** Feed inbound bytes to the parser and route each completed frame to a handler or the queue. */
  private onData(chunk: Buffer): void {
    const replies = this.parser.feed(chunk)
    for (const reply of replies) {
      if (reply instanceof RedisError) {
        this.settleError(reply)
        continue
      }
      if (this.subscriberMode && this.isPushFrame(reply)) {
        this.dispatchPush(reply)
        continue
      }
      this.settleValue(reply)
    }
  }

  /** Is this reply a pub/sub push frame (an array whose first element is a known push kind)? */
  private isPushFrame(reply: RedisReply): reply is RedisReply[] {
    return Array.isArray(reply) && typeof reply[0] === 'string' && PUSH_KINDS.has(reply[0])
  }

  /** Route a pub/sub push frame to the matching subscription handler (or drop ack frames). */
  private dispatchPush(frame: RedisReply[]): void {
    const kind = frame[0]
    if (kind === 'message') {
      const channel = toText(frame[1] ?? null)
      const sub = this.subscriptions.get(channel)
      if (sub?.pattern === false) {
        sub.handler(toText(frame[2] ?? null), channel)
      }
      return
    }
    if (kind === 'pmessage') {
      const pattern = toText(frame[1] ?? null)
      const sub = this.subscriptions.get(pattern)
      if (sub?.pattern === true) {
        sub.handler(toText(frame[3] ?? null), toText(frame[2] ?? null), pattern)
      }
      return
    }
    // subscribe/unsubscribe/psubscribe/punsubscribe acks also settle the awaiting command.
    this.settleValue(frame)
  }

  /** Resolve the head of the queue with a value. */
  private settleValue(reply: RedisReply): void {
    this.queue.shift()?.resolve(reply)
  }

  /** Reject the head of the queue with an error reply. */
  private settleError(error: RedisError): void {
    this.queue.shift()?.reject(error)
  }

  /** Reject every queued command — used on socket error/close. */
  private failPending(error: Error): void {
    while (this.queue.length > 0) {
      this.queue.shift()?.reject(error)
    }
  }

  /** Socket-level error: reject everything in flight. */
  private onError(error: Error): void {
    this.failPending(error)
  }

  /** Socket closed: reject everything in flight and clear the parser's partial frame. */
  private onClose(): void {
    this.parser.reset()
    this.failPending(new RedisError('Connection closed.'))
    this.socket = undefined
    this.connectPromise = undefined
  }
}

/** Coerce a reply expected to be an integer, defaulting a null/absent reply to `0`. */
export function asInteger(reply: RedisReply): number {
  return typeof reply === 'number' ? reply : reply === null ? 0 : Number(toText(reply))
}

/** Coerce a reply expected to be a (nullable) bulk string. */
export function asStringOrNull(reply: RedisReply): string | null {
  return reply === null ? null : toText(reply)
}

/** Coerce a reply expected to be a flat array of bulk strings. */
export function asStringArray(reply: RedisReply): string[] {
  return Array.isArray(reply) ? reply.map((item) => toText(item)) : []
}

/** Fold a flat `[field, value, field, value, ...]` reply into a record — the HGETALL shape. */
export function asRecord(reply: RedisReply): Record<string, string> {
  const record: Record<string, string> = {}
  if (isRespMap(reply)) {
    for (const key of Object.keys(reply)) {
      record[key] = toText(reply[key] ?? null)
    }
    return record
  }
  if (!Array.isArray(reply)) return record
  for (let index = 0; index + 1 < reply.length; index += 2) {
    record[toText(reply[index] ?? null)] = toText(reply[index + 1] ?? null)
  }
  return record
}

/** Narrow a reply to a RESP3 map (a plain object that is neither an array nor null). */
function isRespMap(reply: RedisReply): reply is RespMap {
  return typeof reply === 'object' && reply !== null && !Array.isArray(reply)
}

/**
 * The default {@link SocketFactory}: open a real TCP connection via `node:net`. Tests bypass this by
 * injecting their own factory, so the genuine socket is only ever constructed in production use.
 */
const defaultSocketFactory: SocketFactory = ({ host, port }) =>
  createConnection({ host, port }) as unknown as SocketLike
