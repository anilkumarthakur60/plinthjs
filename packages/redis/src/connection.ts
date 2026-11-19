/**
 * {@link RedisConnection} - a single connection to a Redis server. It owns a {@link SocketLike} (a structural seam over `node:net.Socket` so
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
 * The structural socket contract {@link RedisConnection} depends on - the seam that lets tests inject
 * a fake in place of a real `node:net.Socket`. Only the members the connection actually uses are
 * required, so any object shaped like this (including the genuine socket) satisfies it.
 */
export interface SocketLike {
  /** Write bytes to the peer. Returns `false` when the kernel buffer is full (back-pressure). */
  write(data: Buffer): boolean
  /** Subscribe to a socket event - `'data'`/`'error'`/`'close'`/`'connect'` are what we consume. */
  on(event: string, listener: (...args: never[]) => void): this
  /** Remove a previously-registered listener. */
  off?(event: string, listener: (...args: never[]) => void): this
  /** Half-close the connection, optionally flushing a final `payload` first. */
  end(payload?: Buffer): void
  /** Forcibly destroy the socket, optionally with an error. */
  destroy(error?: Error): void
}

/** Builds the underlying {@link SocketLike} for a connection - the `node:net.createConnection` seam. */
export type SocketFactory = (options: { host: string; port: number }) => SocketLike

/** A handler invoked for each `subscribe` message: `(message, channel)`. */
export type MessageHandler = (message: string, channel: string) => void

/** A handler invoked for each `psubscribe` message: `(message, channel, pattern)`. */
export type PMessageHandler = (message: string, channel: string, pattern: string) => void

/** Options for {@link RedisConnection.set} - the expiry and existence flags of Redis `SET`. */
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

/** Options for {@link RedisConnection.getex} - the expiry mutations `GETEX` can apply. */
export interface GetExOptions {
  /** Set the TTL to this many seconds (`EX`). */
  ex?: number
  /** Set the TTL to this many milliseconds (`PX`). */
  px?: number
  /** Expire at this Unix timestamp in seconds (`EXAT`). */
  exat?: number
  /** Expire at this Unix timestamp in milliseconds (`PXAT`). */
  pxat?: number
  /** Remove any existing TTL (`PERSIST`). */
  persist?: boolean
}

/** The `MATCH`/`COUNT` modifiers shared by every `SCAN`-family command. */
export interface MatchCountOptions {
  /** Only return elements matching this glob pattern (`MATCH`). The key prefix is applied. */
  match?: string
  /** A hint for how much work the server does per page (`COUNT`). */
  count?: number
}

/** Options for {@link RedisConnection.scan} - `MATCH`/`COUNT` plus the key-space `TYPE` filter. */
export interface ScanOptions extends MatchCountOptions {
  /** Only return keys of this storage type (`TYPE`, Redis 6+). */
  type?: string
}

/** One page of a `SCAN` walk: the cursor to resume from and the keys found. */
export interface ScanPage {
  /** The cursor for the next page; `'0'` means the walk is complete. */
  cursor: string
  /** The keys this page yielded. */
  keys: string[]
}

/** One page of an `HSCAN` walk: the resume cursor and the field/value entries found. */
export interface HscanPage {
  /** The cursor for the next page; `'0'` means the walk is complete. */
  cursor: string
  /** The field/value entries this page yielded. */
  entries: Record<string, string>
}

/** One page of an `SSCAN` walk: the resume cursor and the members found. */
export interface SscanPage {
  /** The cursor for the next page; `'0'` means the walk is complete. */
  cursor: string
  /** The members this page yielded. */
  members: string[]
}

/** One page of a `ZSCAN` walk: the resume cursor and the member/score pairs found. */
export interface ZscanPage {
  /** The cursor for the next page; `'0'` means the walk is complete. */
  cursor: string
  /** The member/score pairs this page yielded. */
  members: ZMember[]
}

/** A sorted-set member with its score - the decoded `WITHSCORES` pair. */
export interface ZMember {
  /** The member value. */
  member: string
  /** The member's score. */
  score: number
}

/** One member to add via {@link RedisConnection.zadd}. */
export interface ZAddEntry {
  /** The score to file the member under. */
  score: number
  /** The member value. */
  member: string
}

/** Options for {@link RedisConnection.zadd} - the `NX`/`XX`/`GT`/`LT`/`CH` flags of `ZADD`. */
export interface ZAddOptions {
  /** Only add new members; never update existing ones (`NX`). */
  nx?: boolean
  /** Only update existing members; never add new ones (`XX`). */
  xx?: boolean
  /** Only update when the new score is greater than the current one (`GT`). */
  gt?: boolean
  /** Only update when the new score is less than the current one (`LT`). */
  lt?: boolean
  /** Resolve with the changed count (added + updated) instead of only added (`CH`). */
  ch?: boolean
}

/** An `offset`/`count` window for the `LIMIT` clause of the sorted-set range commands. */
export interface ZRangeLimit {
  /** How many elements to skip. */
  offset: number
  /** The maximum number of elements to return (`-1` for all remaining). */
  count: number
}

/** Options for {@link RedisConnection.zrange} - the `BYSCORE`/`BYLEX`/`REV`/`LIMIT` modifiers. */
export interface ZRangeOptions {
  /** Interpret the bounds as scores (`BYSCORE`). */
  byscore?: boolean
  /** Interpret the bounds as lexicographic ranges (`BYLEX`). */
  bylex?: boolean
  /** Reverse the ordering (`REV`). */
  rev?: boolean
  /** Paginate with `LIMIT offset count` (requires `BYSCORE` or `BYLEX`). */
  limit?: ZRangeLimit
}

/** Options for the score-bounded ranges (`ZRANGEBYSCORE`/`ZREVRANGEBYSCORE`). */
export interface ZRangeByScoreOptions {
  /** Paginate with `LIMIT offset count`. */
  limit?: ZRangeLimit
}

/** Options for {@link RedisConnection.zinterstore}/`zunionstore` - `WEIGHTS` and `AGGREGATE`. */
export interface ZStoreOptions {
  /** A score multiplier per source set, in `keys` order (`WEIGHTS`). */
  weights?: number[]
  /** How scores are combined across the sets (`AGGREGATE`); Redis defaults to `SUM`. */
  aggregate?: 'SUM' | 'MIN' | 'MAX'
}

/** Options for {@link RedisConnection.lpos} - the `RANK` and `COUNT` modifiers. */
export interface LposOptions {
  /** Start from the Nth match; negative ranks search from the tail (`RANK`). */
  rank?: number
  /** Return up to this many matching indexes as an array (`COUNT`, `0` for all). */
  count?: number
}

/** A list end - the `LEFT`/`RIGHT` argument of `LMOVE`. */
export type ListDirection = 'LEFT' | 'RIGHT'

/** Where `LINSERT` places the new element relative to the pivot. */
export type InsertPosition = 'BEFORE' | 'AFTER'

/** One decoded stream entry: its ID plus the field/value payload (the `XADD` shape). */
export interface StreamEntry {
  /** The entry ID (`<ms>-<seq>`). */
  id: string
  /** The entry's field/value payload. */
  fields: Record<string, string>
}

/** The per-stream slice of an `XREAD` reply: the stream's key and its new entries. */
export interface StreamMessages {
  /** The stream key exactly as the server reported it (prefix included). */
  stream: string
  /** The entries read from that stream. */
  entries: StreamEntry[]
}

/** Options for {@link RedisConnection.xread} - the non-blocking `COUNT` modifier. */
export interface XReadOptions {
  /** The maximum number of entries to return per stream (`COUNT`). */
  count?: number
}

/** The decoded `TIME` reply: Unix seconds plus the microseconds within that second. */
export interface ServerTime {
  /** The Unix timestamp in seconds. */
  seconds: number
  /** Microseconds elapsed within the current second. */
  microseconds: number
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
  /** Key prefix transparently prepended to every key argument - the `options.prefix`. */
  prefix?: string
  /** Socket factory override; defaults to a `node:net` TCP connection. Injected by tests. */
  socketFactory?: SocketFactory
}

/** One queued command awaiting its reply - the resolver pair plus whether errors should reject. */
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
 * `RedisConnection` - a live connection speaking RESP over a {@link SocketLike}. Construct it with a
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
   * Open the socket and run the connect handshake - `AUTH <password>` (or `AUTH <user> <pass>`) when a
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
   * Send a raw command and resolve with its parsed reply - the `Redis::command` equivalent. The
   * command is encoded to RESP, written to the socket, and a resolver is queued; the next inbound
   * frame settles it (an error frame rejects with the {@link RedisError}). Connects lazily: the first
   * command on a connection that is not open (never connected, or closed since) runs
   * {@link RedisConnection.connect} first, so an explicit `connect()` is optional.
   *
   * @param args The command name followed by its arguments.
   * @returns The parsed reply, or a rejection carrying the server's {@link RedisError}.
   */
  command(...args: (string | number | Buffer)[]): Promise<RedisReply> {
    if (this.socket === undefined) {
      return this.connect().then(() => this.command(...args))
    }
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
   * Run several commands as a pipeline - all are written back-to-back, then their replies are
   * collected in order. This is throughput, not atomicity (use {@link RedisConnection.multi} for a
   * transaction). Each element of `commands` is a full argument list, e.g. `['SET', 'k', 'v']`.
   *
   * @param commands The command argument lists to pipeline.
   * @returns The replies, one per command, in the same order.
   */
  pipeline(commands: (string | number | Buffer)[][]): Promise<RedisReply[]> {
    if (this.socket === undefined) {
      return this.connect().then(() => this.pipeline(commands))
    }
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
   * Run `commands` inside a `MULTI`/`EXEC` transaction - the `Redis::transaction` equivalent. The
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
   * Enter subscriber mode and register `handler` for messages on each of `channels` - the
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
   * Enter subscriber mode and register `handler` for each glob `patterns` - the `Redis::psubscribe`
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
   * Publish `message` to `channel` - the `Redis::publish` equivalent. Resolves with the number of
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

  /** `GET key` - the bulk-string value, or `null` when the key is missing. Prefix-aware. */
  async get(key: string): Promise<string | null> {
    return asStringOrNull(await this.command('GET', this.applyPrefix(key)))
  }

  /**
   * `SET key value [EX|PX] [NX|XX] [GET] [KEEPTTL]` - the `Redis::set` equivalent. Resolves to `'OK'`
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

  /** `SETEX key seconds value` - set with a second-resolution TTL in one round trip. Prefix-aware. */
  async setex(key: string, seconds: number, value: string | number): Promise<string | null> {
    return asStringOrNull(await this.command('SETEX', this.applyPrefix(key), seconds, value))
  }

  /** `DEL key [key …]` - the number of keys actually removed. Prefix-aware. */
  async del(...keys: string[]): Promise<number> {
    return asInteger(await this.command('DEL', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `EXISTS key [key …]` - how many of the given keys exist (`0` when none). Prefix-aware. */
  async exists(...keys: string[]): Promise<number> {
    return asInteger(await this.command('EXISTS', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `EXPIRE key seconds` - `true` if the timeout was set, `false` if the key does not exist. */
  async expire(key: string, seconds: number): Promise<boolean> {
    return asInteger(await this.command('EXPIRE', this.applyPrefix(key), seconds)) === 1
  }

  /** `TTL key` - remaining seconds, `-1` if no expiry, `-2` if the key is missing. Prefix-aware. */
  async ttl(key: string): Promise<number> {
    return asInteger(await this.command('TTL', this.applyPrefix(key)))
  }

  /** `INCR key` - the value after incrementing by one. Prefix-aware. */
  async incr(key: string): Promise<number> {
    return asInteger(await this.command('INCR', this.applyPrefix(key)))
  }

  /** `INCRBY key amount` - the value after incrementing by `amount`. Prefix-aware. */
  async incrby(key: string, amount: number): Promise<number> {
    return asInteger(await this.command('INCRBY', this.applyPrefix(key), amount))
  }

  /** `DECR key` - the value after decrementing by one. Prefix-aware. */
  async decr(key: string): Promise<number> {
    return asInteger(await this.command('DECR', this.applyPrefix(key)))
  }

  /** `DECRBY key amount` - the value after decrementing by `amount`. Prefix-aware. */
  async decrby(key: string, amount: number): Promise<number> {
    return asInteger(await this.command('DECRBY', this.applyPrefix(key), amount))
  }

  /** `HGET key field` - the field's value, or `null` when the field/key is absent. Prefix-aware. */
  async hget(key: string, field: string): Promise<string | null> {
    return asStringOrNull(await this.command('HGET', this.applyPrefix(key), field))
  }

  /** `HSET key field value` - the number of newly-created fields (`0` when it only updated). */
  async hset(key: string, field: string, value: string | number): Promise<number> {
    return asInteger(await this.command('HSET', this.applyPrefix(key), field, value))
  }

  /** `HGETALL key` - every field/value folded into a record (empty `{}` when the key is missing). */
  async hgetall(key: string): Promise<Record<string, string>> {
    return asRecord(await this.command('HGETALL', this.applyPrefix(key)))
  }

  /** `HDEL key field [field …]` - the number of fields actually removed. Prefix-aware. */
  async hdel(key: string, ...fields: string[]): Promise<number> {
    return asInteger(await this.command('HDEL', this.applyPrefix(key), ...fields))
  }

  /** `LPUSH key value [value …]` - the list length after the push. Prefix-aware. */
  async lpush(key: string, ...values: (string | number)[]): Promise<number> {
    return asInteger(await this.command('LPUSH', this.applyPrefix(key), ...values))
  }

  /** `RPUSH key value [value …]` - the list length after the push. Prefix-aware. */
  async rpush(key: string, ...values: (string | number)[]): Promise<number> {
    return asInteger(await this.command('RPUSH', this.applyPrefix(key), ...values))
  }

  /** `LPOP key` - the popped head element, or `null` when the list is empty. Prefix-aware. */
  async lpop(key: string): Promise<string | null> {
    return asStringOrNull(await this.command('LPOP', this.applyPrefix(key)))
  }

  /** `RPOP key` - the popped tail element, or `null` when the list is empty. Prefix-aware. */
  async rpop(key: string): Promise<string | null> {
    return asStringOrNull(await this.command('RPOP', this.applyPrefix(key)))
  }

  /** `LRANGE key start stop` - the elements in `[start, stop]` (inclusive, supports negatives). */
  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    return asStringArray(await this.command('LRANGE', this.applyPrefix(key), start, stop))
  }

  /** `LLEN key` - the length of the list (`0` when the key is missing). Prefix-aware. */
  async llen(key: string): Promise<number> {
    return asInteger(await this.command('LLEN', this.applyPrefix(key)))
  }

  /** `SADD key member [member …]` - the number of members newly added to the set. Prefix-aware. */
  async sadd(key: string, ...members: (string | number)[]): Promise<number> {
    return asInteger(await this.command('SADD', this.applyPrefix(key), ...members))
  }

  /** `SMEMBERS key` - every member of the set as an array (empty when the key is missing). */
  async smembers(key: string): Promise<string[]> {
    return asStringArray(await this.command('SMEMBERS', this.applyPrefix(key)))
  }

  /** `SREM key member [member …]` - the number of members actually removed. Prefix-aware. */
  async srem(key: string, ...members: (string | number)[]): Promise<number> {
    return asInteger(await this.command('SREM', this.applyPrefix(key), ...members))
  }

  /** `FLUSHDB` - clear the current database. Resolves to `'OK'`. */
  async flushdb(): Promise<string | null> {
    return asStringOrNull(await this.command('FLUSHDB'))
  }

  /**
   * `PING [message]` - health check. With no argument resolves to `'PONG'`; with a `message` echoes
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
   * `EVAL script numkeys key [key …] arg [arg …]` - run a Lua script server-side, the `Redis::eval`
   * equivalent. Keys are prefix-applied; the raw reply is returned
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

  // ── Strings (extended) ───────────────────────────────────────────────────────────────────────

  /** `MGET key [key …]` - every value in order, `null` per missing key. Prefix-aware. */
  async mget(...keys: string[]): Promise<(string | null)[]> {
    return asNullableStrings(
      await this.command('MGET', ...keys.map((key) => this.applyPrefix(key))),
    )
  }

  /** `MSET key value [key value …]` - set several keys atomically; resolves `'OK'`. Prefix-aware. */
  async mset(entries: Record<string, string | number>): Promise<string | null> {
    const args: (string | number)[] = ['MSET']
    for (const [key, value] of Object.entries(entries)) {
      args.push(this.applyPrefix(key), value)
    }
    return asStringOrNull(await this.command(...args))
  }

  /** `MSETNX key value [key value …]` - set all keys only when none exist; `true` when written. */
  async msetnx(entries: Record<string, string | number>): Promise<boolean> {
    const args: (string | number)[] = ['MSETNX']
    for (const [key, value] of Object.entries(entries)) {
      args.push(this.applyPrefix(key), value)
    }
    return asInteger(await this.command(...args)) === 1
  }

  /** `GETSET key value` - atomically set and return the previous value (`null` when new). */
  async getset(key: string, value: string | number): Promise<string | null> {
    return asStringOrNull(await this.command('GETSET', this.applyPrefix(key), value))
  }

  /** `GETDEL key` - read the value and delete the key (`null` when missing). Prefix-aware. */
  async getdel(key: string): Promise<string | null> {
    return asStringOrNull(await this.command('GETDEL', this.applyPrefix(key)))
  }

  /** `GETEX key [EX|PX|EXAT|PXAT|PERSIST]` - read the value while mutating its expiry. */
  async getex(key: string, options: GetExOptions = {}): Promise<string | null> {
    const args: (string | number)[] = ['GETEX', this.applyPrefix(key)]
    if (options.ex !== undefined) args.push('EX', options.ex)
    if (options.px !== undefined) args.push('PX', options.px)
    if (options.exat !== undefined) args.push('EXAT', options.exat)
    if (options.pxat !== undefined) args.push('PXAT', options.pxat)
    if (options.persist === true) args.push('PERSIST')
    return asStringOrNull(await this.command(...args))
  }

  /** `APPEND key value` - the string length after appending. Prefix-aware. */
  async append(key: string, value: string | number): Promise<number> {
    return asInteger(await this.command('APPEND', this.applyPrefix(key), value))
  }

  /** `STRLEN key` - the length of the stored string (`0` when missing). Prefix-aware. */
  async strlen(key: string): Promise<number> {
    return asInteger(await this.command('STRLEN', this.applyPrefix(key)))
  }

  /** `SETNX key value` - set only when absent; `true` when the key was written. Prefix-aware. */
  async setnx(key: string, value: string | number): Promise<boolean> {
    return asInteger(await this.command('SETNX', this.applyPrefix(key), value)) === 1
  }

  /** `SETRANGE key offset value` - overwrite bytes from `offset`; the resulting length. */
  async setrange(key: string, offset: number, value: string): Promise<number> {
    return asInteger(await this.command('SETRANGE', this.applyPrefix(key), offset, value))
  }

  /** `GETRANGE key start end` - the substring in `[start, end]` (empty when missing). */
  async getrange(key: string, start: number, end: number): Promise<string> {
    return asStringOrNull(await this.command('GETRANGE', this.applyPrefix(key), start, end)) ?? ''
  }

  /** `INCRBYFLOAT key amount` - the value after the float increment. Prefix-aware. */
  async incrbyfloat(key: string, amount: number): Promise<number> {
    return asFloat(await this.command('INCRBYFLOAT', this.applyPrefix(key), amount))
  }

  // ── Keys ─────────────────────────────────────────────────────────────────────────────────────

  /** `KEYS pattern` - every key matching the glob. The prefix is applied to the pattern. */
  async keys(pattern: string): Promise<string[]> {
    return asStringArray(await this.command('KEYS', this.applyPrefix(pattern)))
  }

  /** `SCAN cursor [MATCH] [COUNT] [TYPE]` - one page of a key-space walk ({@link ScanPage}). */
  async scan(cursor: string | number, options: ScanOptions = {}): Promise<ScanPage> {
    const args: (string | number)[] = ['SCAN', cursor]
    if (options.match !== undefined) args.push('MATCH', this.applyPrefix(options.match))
    if (options.count !== undefined) args.push('COUNT', options.count)
    if (options.type !== undefined) args.push('TYPE', options.type)
    const page = scanPair(await this.command(...args))
    return { cursor: page.cursor, keys: page.items.map((item) => toText(item)) }
  }

  /** Lazily iterate every key of a full `SCAN` walk, fetching pages until the cursor wraps to 0. */
  async *scanIterator(options: ScanOptions = {}): AsyncGenerator<string, void, undefined> {
    let cursor = '0'
    do {
      const page = await this.scan(cursor, options)
      cursor = page.cursor
      yield* page.keys
    } while (cursor !== '0')
  }

  /** `TYPE key` - the storage type (`string`/`list`/`set`/`zset`/`hash`/`stream`, `none` when missing). */
  async type(key: string): Promise<string> {
    return toText(await this.command('TYPE', this.applyPrefix(key)))
  }

  /** `RENAME key newkey` - rename, overwriting any existing `newkey`. Resolves `'OK'`. */
  async rename(key: string, newKey: string): Promise<string | null> {
    return asStringOrNull(
      await this.command('RENAME', this.applyPrefix(key), this.applyPrefix(newKey)),
    )
  }

  /** `RENAMENX key newkey` - rename only when `newkey` is free; `true` when renamed. */
  async renamenx(key: string, newKey: string): Promise<boolean> {
    return (
      asInteger(await this.command('RENAMENX', this.applyPrefix(key), this.applyPrefix(newKey))) ===
      1
    )
  }

  /** `RANDOMKEY` - a random existing key, or `null` when the database is empty. */
  async randomkey(): Promise<string | null> {
    return asStringOrNull(await this.command('RANDOMKEY'))
  }

  /** `TOUCH key [key …]` - refresh access times; how many of the keys exist. Prefix-aware. */
  async touch(...keys: string[]): Promise<number> {
    return asInteger(await this.command('TOUCH', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `UNLINK key [key …]` - non-blocking delete; the number of keys unlinked. Prefix-aware. */
  async unlink(...keys: string[]): Promise<number> {
    return asInteger(await this.command('UNLINK', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `PEXPIRE key milliseconds` - millisecond TTL; `true` when the timeout was set. */
  async pexpire(key: string, milliseconds: number): Promise<boolean> {
    return asInteger(await this.command('PEXPIRE', this.applyPrefix(key), milliseconds)) === 1
  }

  /** `EXPIREAT key timestamp` - expire at an absolute Unix second; `true` when set. */
  async expireat(key: string, timestamp: number): Promise<boolean> {
    return asInteger(await this.command('EXPIREAT', this.applyPrefix(key), timestamp)) === 1
  }

  /** `PEXPIREAT key timestamp` - expire at an absolute Unix millisecond; `true` when set. */
  async pexpireat(key: string, timestampMs: number): Promise<boolean> {
    return asInteger(await this.command('PEXPIREAT', this.applyPrefix(key), timestampMs)) === 1
  }

  /** `PTTL key` - remaining TTL in ms, `-1` when no expiry, `-2` when missing. Prefix-aware. */
  async pttl(key: string): Promise<number> {
    return asInteger(await this.command('PTTL', this.applyPrefix(key)))
  }

  /** `PERSIST key` - strip the TTL; `true` when an expiry was removed. Prefix-aware. */
  async persist(key: string): Promise<boolean> {
    return asInteger(await this.command('PERSIST', this.applyPrefix(key))) === 1
  }

  /** `DBSIZE` - the number of keys in the selected database. */
  async dbsize(): Promise<number> {
    return asInteger(await this.command('DBSIZE'))
  }

  // ── Hashes (extended) ────────────────────────────────────────────────────────────────────────

  /** `HEXISTS key field` - `true` when the hash contains `field`. Prefix-aware. */
  async hexists(key: string, field: string): Promise<boolean> {
    return asInteger(await this.command('HEXISTS', this.applyPrefix(key), field)) === 1
  }

  /** `HINCRBY key field amount` - the field's value after the integer increment. */
  async hincrby(key: string, field: string, amount: number): Promise<number> {
    return asInteger(await this.command('HINCRBY', this.applyPrefix(key), field, amount))
  }

  /** `HINCRBYFLOAT key field amount` - the field's value after the float increment. */
  async hincrbyfloat(key: string, field: string, amount: number): Promise<number> {
    return asFloat(await this.command('HINCRBYFLOAT', this.applyPrefix(key), field, amount))
  }

  /** `HKEYS key` - every field name of the hash (empty when the key is missing). */
  async hkeys(key: string): Promise<string[]> {
    return asStringArray(await this.command('HKEYS', this.applyPrefix(key)))
  }

  /** `HVALS key` - every value of the hash (empty when the key is missing). */
  async hvals(key: string): Promise<string[]> {
    return asStringArray(await this.command('HVALS', this.applyPrefix(key)))
  }

  /** `HLEN key` - the number of fields in the hash (`0` when missing). Prefix-aware. */
  async hlen(key: string): Promise<number> {
    return asInteger(await this.command('HLEN', this.applyPrefix(key)))
  }

  /** `HMGET key field [field …]` - the values in field order, `null` per missing field. */
  async hmget(key: string, ...fields: string[]): Promise<(string | null)[]> {
    return asNullableStrings(await this.command('HMGET', this.applyPrefix(key), ...fields))
  }

  /** `HSETNX key field value` - set the field only when absent; `true` when written. */
  async hsetnx(key: string, field: string, value: string | number): Promise<boolean> {
    return asInteger(await this.command('HSETNX', this.applyPrefix(key), field, value)) === 1
  }

  /**
   * `HRANDFIELD key [count]` - one random field (`null` when the key is missing), or an array of
   * `count` fields when a count is given (negative counts allow repeats). Prefix-aware.
   */
  async hrandfield(key: string, count?: number): Promise<string | string[] | null> {
    if (count === undefined) {
      return asStringOrNull(await this.command('HRANDFIELD', this.applyPrefix(key)))
    }
    return asStringArray(await this.command('HRANDFIELD', this.applyPrefix(key), count))
  }

  /** `HSCAN key cursor [MATCH] [COUNT]` - one page of a hash walk ({@link HscanPage}). */
  async hscan(
    key: string,
    cursor: string | number,
    options: MatchCountOptions = {},
  ): Promise<HscanPage> {
    const args: (string | number)[] = ['HSCAN', this.applyPrefix(key), cursor]
    if (options.match !== undefined) args.push('MATCH', options.match)
    if (options.count !== undefined) args.push('COUNT', options.count)
    const page = scanPair(await this.command(...args))
    return { cursor: page.cursor, entries: asRecord(page.items) }
  }

  /** Lazily iterate every `[field, value]` pair of a full `HSCAN` walk. */
  async *hscanIterator(
    key: string,
    options: MatchCountOptions = {},
  ): AsyncGenerator<[string, string], void, undefined> {
    let cursor = '0'
    do {
      const page = await this.hscan(key, cursor, options)
      cursor = page.cursor
      yield* Object.entries(page.entries)
    } while (cursor !== '0')
  }

  // ── Lists (extended) ─────────────────────────────────────────────────────────────────────────

  /** `LINDEX key index` - the element at `index` (negatives count from the tail), or `null`. */
  async lindex(key: string, index: number): Promise<string | null> {
    return asStringOrNull(await this.command('LINDEX', this.applyPrefix(key), index))
  }

  /** `LSET key index value` - overwrite the element at `index`. Resolves `'OK'`. */
  async lset(key: string, index: number, value: string | number): Promise<string | null> {
    return asStringOrNull(await this.command('LSET', this.applyPrefix(key), index, value))
  }

  /** `LREM key count value` - remove `count` occurrences of `value`; how many were removed. */
  async lrem(key: string, count: number, value: string | number): Promise<number> {
    return asInteger(await this.command('LREM', this.applyPrefix(key), count, value))
  }

  /** `LTRIM key start stop` - trim the list to `[start, stop]`. Resolves `'OK'`. */
  async ltrim(key: string, start: number, stop: number): Promise<string | null> {
    return asStringOrNull(await this.command('LTRIM', this.applyPrefix(key), start, stop))
  }

  /** `LINSERT key BEFORE|AFTER pivot element` - the list length, or `-1` when the pivot is absent. */
  async linsert(
    key: string,
    where: InsertPosition,
    pivot: string | number,
    element: string | number,
  ): Promise<number> {
    return asInteger(await this.command('LINSERT', this.applyPrefix(key), where, pivot, element))
  }

  /**
   * `LPOS key element [RANK] [COUNT]` - the index of `element` (`null` when not found), or an array
   * of indexes when `count` is given. Prefix-aware.
   */
  async lpos(
    key: string,
    element: string | number,
    options: LposOptions = {},
  ): Promise<number | number[] | null> {
    const args: (string | number)[] = ['LPOS', this.applyPrefix(key), element]
    if (options.rank !== undefined) args.push('RANK', options.rank)
    if (options.count !== undefined) args.push('COUNT', options.count)
    const reply = await this.command(...args)
    if (Array.isArray(reply)) return reply.map((item) => asInteger(item))
    return reply === null ? null : asInteger(reply)
  }

  /** `LMOVE source destination LEFT|RIGHT LEFT|RIGHT` - the moved element, or `null` when empty. */
  async lmove(
    source: string,
    destination: string,
    from: ListDirection,
    to: ListDirection,
  ): Promise<string | null> {
    return asStringOrNull(
      await this.command(
        'LMOVE',
        this.applyPrefix(source),
        this.applyPrefix(destination),
        from,
        to,
      ),
    )
  }

  /** `RPOPLPUSH source destination` - rotate the tail of `source` onto `destination`'s head. */
  async rpoplpush(source: string, destination: string): Promise<string | null> {
    return asStringOrNull(
      await this.command('RPOPLPUSH', this.applyPrefix(source), this.applyPrefix(destination)),
    )
  }

  /** `LPUSHX key value [value …]` - push only when the list exists; the resulting length. */
  async lpushx(key: string, ...values: (string | number)[]): Promise<number> {
    return asInteger(await this.command('LPUSHX', this.applyPrefix(key), ...values))
  }

  /** `RPUSHX key value [value …]` - push only when the list exists; the resulting length. */
  async rpushx(key: string, ...values: (string | number)[]): Promise<number> {
    return asInteger(await this.command('RPUSHX', this.applyPrefix(key), ...values))
  }

  // ── Sets (extended) ──────────────────────────────────────────────────────────────────────────

  /** `SCARD key` - the cardinality of the set (`0` when missing). Prefix-aware. */
  async scard(key: string): Promise<number> {
    return asInteger(await this.command('SCARD', this.applyPrefix(key)))
  }

  /** `SISMEMBER key member` - `true` when `member` is in the set. Prefix-aware. */
  async sismember(key: string, member: string | number): Promise<boolean> {
    return asInteger(await this.command('SISMEMBER', this.applyPrefix(key), member)) === 1
  }

  /** `SMISMEMBER key member [member …]` - a boolean per member, in argument order. */
  async smismember(key: string, ...members: (string | number)[]): Promise<boolean[]> {
    return asBooleans(await this.command('SMISMEMBER', this.applyPrefix(key), ...members))
  }

  /**
   * `SPOP key [count]` - one random member removed from the set (`null` when empty), or an array of
   * up to `count` members when a count is given. Prefix-aware.
   */
  async spop(key: string, count?: number): Promise<string | string[] | null> {
    if (count === undefined) {
      return asStringOrNull(await this.command('SPOP', this.applyPrefix(key)))
    }
    return asStringArray(await this.command('SPOP', this.applyPrefix(key), count))
  }

  /**
   * `SRANDMEMBER key [count]` - one random member without removal (`null` when empty), or an array
   * when `count` is given (negative counts allow repeats). Prefix-aware.
   */
  async srandmember(key: string, count?: number): Promise<string | string[] | null> {
    if (count === undefined) {
      return asStringOrNull(await this.command('SRANDMEMBER', this.applyPrefix(key)))
    }
    return asStringArray(await this.command('SRANDMEMBER', this.applyPrefix(key), count))
  }

  /** `SINTER key [key …]` - the intersection of the given sets. Prefix-aware. */
  async sinter(...keys: string[]): Promise<string[]> {
    return asStringArray(await this.command('SINTER', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `SINTERSTORE destination key [key …]` - store the intersection; the result's cardinality. */
  async sinterstore(destination: string, ...keys: string[]): Promise<number> {
    return asInteger(
      await this.command(
        'SINTERSTORE',
        this.applyPrefix(destination),
        ...keys.map((key) => this.applyPrefix(key)),
      ),
    )
  }

  /** `SUNION key [key …]` - the union of the given sets. Prefix-aware. */
  async sunion(...keys: string[]): Promise<string[]> {
    return asStringArray(await this.command('SUNION', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `SUNIONSTORE destination key [key …]` - store the union; the result's cardinality. */
  async sunionstore(destination: string, ...keys: string[]): Promise<number> {
    return asInteger(
      await this.command(
        'SUNIONSTORE',
        this.applyPrefix(destination),
        ...keys.map((key) => this.applyPrefix(key)),
      ),
    )
  }

  /** `SDIFF key [key …]` - the members of the first set absent from the rest. Prefix-aware. */
  async sdiff(...keys: string[]): Promise<string[]> {
    return asStringArray(await this.command('SDIFF', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `SDIFFSTORE destination key [key …]` - store the difference; the result's cardinality. */
  async sdiffstore(destination: string, ...keys: string[]): Promise<number> {
    return asInteger(
      await this.command(
        'SDIFFSTORE',
        this.applyPrefix(destination),
        ...keys.map((key) => this.applyPrefix(key)),
      ),
    )
  }

  /** `SMOVE source destination member` - `true` when the member was moved. Prefix-aware. */
  async smove(source: string, destination: string, member: string | number): Promise<boolean> {
    return (
      asInteger(
        await this.command(
          'SMOVE',
          this.applyPrefix(source),
          this.applyPrefix(destination),
          member,
        ),
      ) === 1
    )
  }

  /** `SSCAN key cursor [MATCH] [COUNT]` - one page of a set walk ({@link SscanPage}). */
  async sscan(
    key: string,
    cursor: string | number,
    options: MatchCountOptions = {},
  ): Promise<SscanPage> {
    const args: (string | number)[] = ['SSCAN', this.applyPrefix(key), cursor]
    if (options.match !== undefined) args.push('MATCH', options.match)
    if (options.count !== undefined) args.push('COUNT', options.count)
    const page = scanPair(await this.command(...args))
    return { cursor: page.cursor, members: page.items.map((item) => toText(item)) }
  }

  /** Lazily iterate every member of a full `SSCAN` walk. */
  async *sscanIterator(
    key: string,
    options: MatchCountOptions = {},
  ): AsyncGenerator<string, void, undefined> {
    let cursor = '0'
    do {
      const page = await this.sscan(key, cursor, options)
      cursor = page.cursor
      yield* page.members
    } while (cursor !== '0')
  }

  // ── Sorted sets ──────────────────────────────────────────────────────────────────────────────

  /**
   * `ZADD key [NX|XX] [GT|LT] [CH] score member [score member …]` - add or update the members. The
   * resolved count is the members added (or added + updated with `ch`). Prefix-aware.
   *
   * @param key The sorted set to write.
   * @param members The score/member pairs to file.
   * @param options The `NX`/`XX`/`GT`/`LT`/`CH` flags ({@link ZAddOptions}).
   */
  async zadd(key: string, members: ZAddEntry[], options: ZAddOptions = {}): Promise<number> {
    const args: (string | number)[] = ['ZADD', this.applyPrefix(key)]
    if (options.nx === true) args.push('NX')
    if (options.xx === true) args.push('XX')
    if (options.gt === true) args.push('GT')
    if (options.lt === true) args.push('LT')
    if (options.ch === true) args.push('CH')
    for (const entry of members) {
      args.push(entry.score, entry.member)
    }
    return asInteger(await this.command(...args))
  }

  /**
   * `ZRANGE key start stop [BYSCORE|BYLEX] [REV] [LIMIT]` - the members in the range. Index bounds
   * by default; pass `byscore`/`bylex` to switch the bound interpretation. Prefix-aware.
   */
  async zrange(
    key: string,
    start: string | number,
    stop: string | number,
    options: ZRangeOptions = {},
  ): Promise<string[]> {
    const args: (string | number)[] = ['ZRANGE', this.applyPrefix(key), start, stop]
    appendZRangeOptions(args, options)
    return asStringArray(await this.command(...args))
  }

  /** {@link RedisConnection.zrange} with `WITHSCORES` - the members paired with their scores. */
  async zrangeWithScores(
    key: string,
    start: string | number,
    stop: string | number,
    options: ZRangeOptions = {},
  ): Promise<ZMember[]> {
    const args: (string | number)[] = ['ZRANGE', this.applyPrefix(key), start, stop]
    appendZRangeOptions(args, options)
    args.push('WITHSCORES')
    return asMemberScores(await this.command(...args))
  }

  /** `ZRANGEBYSCORE key min max [LIMIT]` - the members with scores in `[min, max]`, ascending. */
  async zrangebyscore(
    key: string,
    min: string | number,
    max: string | number,
    options: ZRangeByScoreOptions = {},
  ): Promise<string[]> {
    const args: (string | number)[] = ['ZRANGEBYSCORE', this.applyPrefix(key), min, max]
    appendLimit(args, options.limit)
    return asStringArray(await this.command(...args))
  }

  /** {@link RedisConnection.zrangebyscore} with `WITHSCORES` - member/score pairs, ascending. */
  async zrangebyscoreWithScores(
    key: string,
    min: string | number,
    max: string | number,
    options: ZRangeByScoreOptions = {},
  ): Promise<ZMember[]> {
    const args: (string | number)[] = [
      'ZRANGEBYSCORE',
      this.applyPrefix(key),
      min,
      max,
      'WITHSCORES',
    ]
    appendLimit(args, options.limit)
    return asMemberScores(await this.command(...args))
  }

  /** `ZREVRANGEBYSCORE key max min [LIMIT]` - the members with scores in `[min, max]`, descending. */
  async zrevrangebyscore(
    key: string,
    max: string | number,
    min: string | number,
    options: ZRangeByScoreOptions = {},
  ): Promise<string[]> {
    const args: (string | number)[] = ['ZREVRANGEBYSCORE', this.applyPrefix(key), max, min]
    appendLimit(args, options.limit)
    return asStringArray(await this.command(...args))
  }

  /** {@link RedisConnection.zrevrangebyscore} with `WITHSCORES` - member/score pairs, descending. */
  async zrevrangebyscoreWithScores(
    key: string,
    max: string | number,
    min: string | number,
    options: ZRangeByScoreOptions = {},
  ): Promise<ZMember[]> {
    const args: (string | number)[] = [
      'ZREVRANGEBYSCORE',
      this.applyPrefix(key),
      max,
      min,
      'WITHSCORES',
    ]
    appendLimit(args, options.limit)
    return asMemberScores(await this.command(...args))
  }

  /** `ZREVRANGE key start stop` - the members at index range `[start, stop]`, descending. */
  async zrevrange(key: string, start: number, stop: number): Promise<string[]> {
    return asStringArray(await this.command('ZREVRANGE', this.applyPrefix(key), start, stop))
  }

  /** {@link RedisConnection.zrevrange} with `WITHSCORES` - member/score pairs, descending. */
  async zrevrangeWithScores(key: string, start: number, stop: number): Promise<ZMember[]> {
    return asMemberScores(
      await this.command('ZREVRANGE', this.applyPrefix(key), start, stop, 'WITHSCORES'),
    )
  }

  /** `ZREM key member [member …]` - the number of members actually removed. Prefix-aware. */
  async zrem(key: string, ...members: (string | number)[]): Promise<number> {
    return asInteger(await this.command('ZREM', this.applyPrefix(key), ...members))
  }

  /** `ZCARD key` - the cardinality of the sorted set (`0` when missing). Prefix-aware. */
  async zcard(key: string): Promise<number> {
    return asInteger(await this.command('ZCARD', this.applyPrefix(key)))
  }

  /** `ZCOUNT key min max` - how many members have scores in `[min, max]` (`(` bounds exclude). */
  async zcount(key: string, min: string | number, max: string | number): Promise<number> {
    return asInteger(await this.command('ZCOUNT', this.applyPrefix(key), min, max))
  }

  /** `ZSCORE key member` - the member's score, or `null` when absent. Prefix-aware. */
  async zscore(key: string, member: string | number): Promise<number | null> {
    const reply = await this.command('ZSCORE', this.applyPrefix(key), member)
    return reply === null ? null : asFloat(reply)
  }

  /** `ZMSCORE key member [member …]` - a score per member, `null` for the absent ones. */
  async zmscore(key: string, ...members: (string | number)[]): Promise<(number | null)[]> {
    const reply = await this.command('ZMSCORE', this.applyPrefix(key), ...members)
    if (!Array.isArray(reply)) return []
    return reply.map((item) => (item === null ? null : asFloat(item)))
  }

  /** `ZINCRBY key increment member` - the member's score after the increment. Prefix-aware. */
  async zincrby(key: string, increment: number, member: string | number): Promise<number> {
    return asFloat(await this.command('ZINCRBY', this.applyPrefix(key), increment, member))
  }

  /** `ZRANK key member` - the member's ascending rank (`0`-based), or `null` when absent. */
  async zrank(key: string, member: string | number): Promise<number | null> {
    return asIntegerOrNull(await this.command('ZRANK', this.applyPrefix(key), member))
  }

  /** `ZREVRANK key member` - the member's descending rank (`0`-based), or `null` when absent. */
  async zrevrank(key: string, member: string | number): Promise<number | null> {
    return asIntegerOrNull(await this.command('ZREVRANK', this.applyPrefix(key), member))
  }

  /** `ZPOPMIN key [count]` - pop the lowest-scored member(s) as member/score pairs. */
  async zpopmin(key: string, count?: number): Promise<ZMember[]> {
    return asMemberScores(
      await (count === undefined
        ? this.command('ZPOPMIN', this.applyPrefix(key))
        : this.command('ZPOPMIN', this.applyPrefix(key), count)),
    )
  }

  /** `ZPOPMAX key [count]` - pop the highest-scored member(s) as member/score pairs. */
  async zpopmax(key: string, count?: number): Promise<ZMember[]> {
    return asMemberScores(
      await (count === undefined
        ? this.command('ZPOPMAX', this.applyPrefix(key))
        : this.command('ZPOPMAX', this.applyPrefix(key), count)),
    )
  }

  /**
   * `ZRANGESTORE destination source min max [BYSCORE|BYLEX] [REV] [LIMIT]` - store a range of
   * `source` into `destination`; resolves the stored cardinality. Both keys are prefix-aware.
   */
  async zrangestore(
    destination: string,
    source: string,
    min: string | number,
    max: string | number,
    options: ZRangeOptions = {},
  ): Promise<number> {
    const args: (string | number)[] = [
      'ZRANGESTORE',
      this.applyPrefix(destination),
      this.applyPrefix(source),
      min,
      max,
    ]
    appendZRangeOptions(args, options)
    return asInteger(await this.command(...args))
  }

  /** `ZREMRANGEBYSCORE key min max` - remove members scored in `[min, max]`; how many went. */
  async zremrangebyscore(key: string, min: string | number, max: string | number): Promise<number> {
    return asInteger(await this.command('ZREMRANGEBYSCORE', this.applyPrefix(key), min, max))
  }

  /** `ZREMRANGEBYRANK key start stop` - remove members ranked in `[start, stop]`; how many went. */
  async zremrangebyrank(key: string, start: number, stop: number): Promise<number> {
    return asInteger(await this.command('ZREMRANGEBYRANK', this.applyPrefix(key), start, stop))
  }

  /** `ZINTERSTORE destination numkeys key [key …] [WEIGHTS] [AGGREGATE]` - store the intersection. */
  async zinterstore(
    destination: string,
    keys: string[],
    options: ZStoreOptions = {},
  ): Promise<number> {
    return asInteger(
      await this.command(...this.zstoreArgs('ZINTERSTORE', destination, keys, options)),
    )
  }

  /** `ZUNIONSTORE destination numkeys key [key …] [WEIGHTS] [AGGREGATE]` - store the union. */
  async zunionstore(
    destination: string,
    keys: string[],
    options: ZStoreOptions = {},
  ): Promise<number> {
    return asInteger(
      await this.command(...this.zstoreArgs('ZUNIONSTORE', destination, keys, options)),
    )
  }

  /** Build a `ZINTERSTORE`/`ZUNIONSTORE` argument list - numkeys, prefixed keys, then modifiers. */
  private zstoreArgs(
    command: string,
    destination: string,
    keys: string[],
    options: ZStoreOptions,
  ): (string | number)[] {
    const args: (string | number)[] = [
      command,
      this.applyPrefix(destination),
      keys.length,
      ...keys.map((key) => this.applyPrefix(key)),
    ]
    if (options.weights !== undefined) args.push('WEIGHTS', ...options.weights)
    if (options.aggregate !== undefined) args.push('AGGREGATE', options.aggregate)
    return args
  }

  /** `ZSCAN key cursor [MATCH] [COUNT]` - one page of a sorted-set walk ({@link ZscanPage}). */
  async zscan(
    key: string,
    cursor: string | number,
    options: MatchCountOptions = {},
  ): Promise<ZscanPage> {
    const args: (string | number)[] = ['ZSCAN', this.applyPrefix(key), cursor]
    if (options.match !== undefined) args.push('MATCH', options.match)
    if (options.count !== undefined) args.push('COUNT', options.count)
    const page = scanPair(await this.command(...args))
    return { cursor: page.cursor, members: asMemberScores(page.items) }
  }

  /** Lazily iterate every member/score pair of a full `ZSCAN` walk. */
  async *zscanIterator(
    key: string,
    options: MatchCountOptions = {},
  ): AsyncGenerator<ZMember, void, undefined> {
    let cursor = '0'
    do {
      const page = await this.zscan(key, cursor, options)
      cursor = page.cursor
      yield* page.members
    } while (cursor !== '0')
  }

  // ── Transactions (companions to {@link RedisConnection.multi}) ───────────────────────────────

  /**
   * `WATCH key [key …]` - guard the next `MULTI`/`EXEC` on these keys: if any changes before the
   * `EXEC`, the transaction aborts and `EXEC` resolves `null`. Prefix-aware.
   */
  async watch(...keys: string[]): Promise<string | null> {
    return asStringOrNull(await this.command('WATCH', ...keys.map((key) => this.applyPrefix(key))))
  }

  /** `UNWATCH` - drop every watched key. Resolves `'OK'`. */
  async unwatch(): Promise<string | null> {
    return asStringOrNull(await this.command('UNWATCH'))
  }

  /** `DISCARD` - abort an open `MULTI`, flushing its queued commands. Resolves `'OK'`. */
  async discard(): Promise<string | null> {
    return asStringOrNull(await this.command('DISCARD'))
  }

  // ── Scripting (companions to {@link RedisConnection.eval}) ───────────────────────────────────

  /**
   * `EVALSHA sha1 numkeys key [key …] arg [arg …]` - run a previously-loaded script by digest.
   * Keys are prefix-applied; the raw reply is returned untouched, exactly like `eval`.
   */
  async evalsha(sha1: string, keys?: string[], args?: (string | number)[]): Promise<RedisReply> {
    const keyList = keys ?? []
    return this.command(
      'EVALSHA',
      sha1,
      keyList.length,
      ...keyList.map((key) => this.applyPrefix(key)),
      ...(args ?? []),
    )
  }

  /** `SCRIPT LOAD script` - cache a script server-side; resolves its SHA-1 digest. */
  async scriptLoad(script: string): Promise<string> {
    return toText(await this.command('SCRIPT', 'LOAD', script))
  }

  /** `SCRIPT EXISTS sha1 [sha1 …]` - a boolean per digest, `true` when cached. */
  async scriptExists(...sha1s: string[]): Promise<boolean[]> {
    return asBooleans(await this.command('SCRIPT', 'EXISTS', ...sha1s))
  }

  /** `SCRIPT FLUSH [ASYNC|SYNC]` - clear the script cache. Resolves `'OK'`. */
  async scriptFlush(mode?: 'ASYNC' | 'SYNC'): Promise<string | null> {
    return asStringOrNull(
      await (mode === undefined
        ? this.command('SCRIPT', 'FLUSH')
        : this.command('SCRIPT', 'FLUSH', mode)),
    )
  }

  // ── Server ───────────────────────────────────────────────────────────────────────────────────

  /** `INFO [section]` - the server's stats report as raw `field:value` text. */
  async info(section?: string): Promise<string> {
    const reply = await (section === undefined
      ? this.command('INFO')
      : this.command('INFO', section))
    return asStringOrNull(reply) ?? ''
  }

  /** `FLUSHALL` - clear every database. Resolves `'OK'`. */
  async flushall(): Promise<string | null> {
    return asStringOrNull(await this.command('FLUSHALL'))
  }

  /** `TIME` - the server clock as `{ seconds, microseconds }`. */
  async time(): Promise<ServerTime> {
    const reply = await this.command('TIME')
    const parts = Array.isArray(reply) ? reply : []
    return { seconds: asInteger(parts[0] ?? null), microseconds: asInteger(parts[1] ?? null) }
  }

  // ── Streams (basic) ──────────────────────────────────────────────────────────────────────────

  /**
   * `XADD key id field value [field value …]` - append an entry to the stream; resolves the entry's
   * ID. Pass `'*'` as `id` to let the server assign one. Prefix-aware.
   */
  async xadd(key: string, id: string, fields: Record<string, string | number>): Promise<string> {
    const args: (string | number)[] = ['XADD', this.applyPrefix(key), id]
    for (const [field, value] of Object.entries(fields)) {
      args.push(field, value)
    }
    return toText(await this.command(...args))
  }

  /** `XLEN key` - the number of entries in the stream (`0` when missing). Prefix-aware. */
  async xlen(key: string): Promise<number> {
    return asInteger(await this.command('XLEN', this.applyPrefix(key)))
  }

  /** `XRANGE key start end [COUNT]` - the entries in `[start, end]`, oldest first. */
  async xrange(key: string, start = '-', end = '+', count?: number): Promise<StreamEntry[]> {
    const args: (string | number)[] = ['XRANGE', this.applyPrefix(key), start, end]
    if (count !== undefined) args.push('COUNT', count)
    return asStreamEntries(await this.command(...args))
  }

  /** `XREVRANGE key end start [COUNT]` - the entries in `[start, end]`, newest first. */
  async xrevrange(key: string, end = '+', start = '-', count?: number): Promise<StreamEntry[]> {
    const args: (string | number)[] = ['XREVRANGE', this.applyPrefix(key), end, start]
    if (count !== undefined) args.push('COUNT', count)
    return asStreamEntries(await this.command(...args))
  }

  /** `XDEL key id [id …]` - the number of entries actually deleted. Prefix-aware. */
  async xdel(key: string, ...ids: string[]): Promise<number> {
    return asInteger(await this.command('XDEL', this.applyPrefix(key), ...ids))
  }

  /**
   * `XREAD [COUNT] STREAMS key [key …] id [id …]` - the non-blocking read: entries newer than the
   * given `id` per stream. `streams` maps each key to its last-seen ID. Resolves an empty array
   * when the server has nothing new (the nil reply). Prefix-aware.
   */
  async xread(
    streams: Record<string, string>,
    options: XReadOptions = {},
  ): Promise<StreamMessages[]> {
    const names = Object.keys(streams)
    const args: (string | number)[] = ['XREAD']
    if (options.count !== undefined) args.push('COUNT', options.count)
    args.push(
      'STREAMS',
      ...names.map((name) => this.applyPrefix(name)),
      ...names.map((name) => streams[name] ?? '0'),
    )
    const reply = await this.command(...args)
    if (!Array.isArray(reply)) return []
    const messages: StreamMessages[] = []
    for (const item of reply) {
      if (!Array.isArray(item)) continue
      messages.push({ stream: toText(item[0] ?? null), entries: asStreamEntries(item[1] ?? null) })
    }
    return messages
  }

  /**
   * Gracefully close the connection with a `QUIT` - the `Redis::disconnect` equivalent. Sends `QUIT`,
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

  /** Reject every queued command - used on socket error/close. */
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

/** Fold a flat `[field, value, field, value, ...]` reply into a record - the HGETALL shape. */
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

/** Coerce a reply expected to be a float-bearing bulk string (INCRBYFLOAT, ZSCORE, …). */
function asFloat(reply: RedisReply): number {
  return typeof reply === 'number' ? reply : Number(toText(reply))
}

/** Coerce a reply to an integer, or `null` for the nil reply (ZRANK and friends). */
function asIntegerOrNull(reply: RedisReply): number | null {
  return reply === null ? null : asInteger(reply)
}

/** Coerce an array reply whose elements may be nil (MGET/HMGET), preserving the `null`s. */
function asNullableStrings(reply: RedisReply): (string | null)[] {
  return Array.isArray(reply) ? reply.map((item) => (item === null ? null : toText(item))) : []
}

/** Map an integer-array reply onto booleans (SMISMEMBER / SCRIPT EXISTS). */
function asBooleans(reply: RedisReply): boolean[] {
  return Array.isArray(reply) ? reply.map((item) => asInteger(item) === 1) : []
}

/** Fold a flat `[member, score, member, score, …]` reply into pairs - the WITHSCORES shape. */
function asMemberScores(reply: RedisReply): ZMember[] {
  const members: ZMember[] = []
  if (!Array.isArray(reply)) return members
  for (let index = 0; index + 1 < reply.length; index += 2) {
    members.push({ member: toText(reply[index] ?? null), score: asFloat(reply[index + 1] ?? null) })
  }
  return members
}

/** Split a `[cursor, payload]` SCAN-family reply into the cursor text and its payload items. */
function scanPair(reply: RedisReply): { cursor: string; items: RedisReply[] } {
  if (!Array.isArray(reply)) return { cursor: '0', items: [] }
  const items = reply[1]
  return { cursor: toText(reply[0] ?? null), items: Array.isArray(items) ? items : [] }
}

/** Decode an XRANGE/XREAD entry list - `[[id, [field, value, …]], …]` - into {@link StreamEntry}s. */
function asStreamEntries(reply: RedisReply): StreamEntry[] {
  const entries: StreamEntry[] = []
  if (!Array.isArray(reply)) return entries
  for (const item of reply) {
    if (!Array.isArray(item)) continue
    entries.push({ id: toText(item[0] ?? null), fields: asRecord(item[1] ?? null) })
  }
  return entries
}

/** Append the shared `BYSCORE`/`BYLEX`/`REV`/`LIMIT` modifiers of the ZRANGE family to `args`. */
function appendZRangeOptions(args: (string | number)[], options: ZRangeOptions): void {
  if (options.byscore === true) args.push('BYSCORE')
  if (options.bylex === true) args.push('BYLEX')
  if (options.rev === true) args.push('REV')
  appendLimit(args, options.limit)
}

/** Append a `LIMIT offset count` clause to `args` when a window was given. */
function appendLimit(args: (string | number)[], limit: ZRangeLimit | undefined): void {
  if (limit !== undefined) args.push('LIMIT', limit.offset, limit.count)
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
