/* eslint-disable @typescript-eslint/no-unnecessary-type-parameters -- T types the value at the call site, as in the Store contract */
/**
 * `MemcachedStore` - a cache store on Memcached, speaking its text protocol over `node:net` (no
 * client library). Each server gets one persistent connection, requests on it are serialised, and a
 * dropped connection is re-opened on the next call. With several servers a key is routed by hash,
 * weighted by each server's `weight`.
 *
 * Memcached specifics: counters are plain decimal values (so `increment` is atomic) and `decrement`
 * never goes below zero; `flush` clears the whole server, not just this prefix; a lock is released
 * atomically with a CAS write.
 */

import { createHash } from 'node:crypto'
import net from 'node:net'

import type { Store } from './store'

/** One Memcached server. */
export interface MemcachedServer {
  /** Host name, or a UNIX socket path (with `port: 0`). */
  host: string
  /** TCP port. Defaults to `11211`. */
  port?: number
  /** Share of the keys this server gets, relative to the others. Defaults to `100`. */
  weight?: number
}

/** Options for a {@link MemcachedStore}. */
export interface MemcachedStoreOptions {
  /** The servers. Defaults to `127.0.0.1:11211`. */
  servers?: MemcachedServer[]
  /** Prepended to every key. Defaults to `plinth_cache_`. */
  prefix?: string
  /** Milliseconds to connect, and to wait for each reply. Defaults to `5000`. */
  timeout?: number
}

const CRLF = '\r\n'
const noop = (): void => undefined
/** Relative expiry times above 30 days are read by Memcached as absolute Unix timestamps. */
const THIRTY_DAYS = 60 * 60 * 24 * 30

/** What a parser returns once it has seen a whole reply, or `null` if more bytes are needed. */
type Parsed<T> = { value: T; rest: Buffer } | null

/** A serialised, reconnecting connection to one server. */
class MemcachedConnection {
  private socket: net.Socket | null = null
  private buffer: Buffer = Buffer.alloc(0)
  private chain: Promise<unknown> = Promise.resolve()
  private waiter: {
    parse: (buffer: Buffer) => Parsed<unknown>
    resolve: (value: unknown) => void
    reject: (error: Error) => void
    timer: NodeJS.Timeout
  } | null = null

  constructor(
    private readonly server: Required<MemcachedServer>,
    private readonly timeout: number,
  ) {}

  /** Send `payload` and resolve with what `parse` extracts from the reply. */
  request<T>(payload: Buffer, parse: (buffer: Buffer) => Parsed<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const socket = await this.ensure()
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.drop(new Error(`Memcached did not answer within ${String(this.timeout)}ms.`))
        }, this.timeout)
        this.waiter = {
          parse: parse,
          resolve: resolve as (v: unknown) => void,
          reject,
          timer,
        }
        socket.write(payload)
      })
    }
    const result = this.chain.then(run, run)
    this.chain = result.catch(noop)
    return result
  }

  private ensure(): Promise<net.Socket> {
    if (this.socket !== null && !this.socket.destroyed) return Promise.resolve(this.socket)
    return new Promise((resolve, reject) => {
      const socket =
        this.server.port === 0
          ? net.connect({ path: this.server.host })
          : net.connect({ host: this.server.host, port: this.server.port })
      const timer = setTimeout(() => {
        socket.destroy()
        reject(
          new Error(
            `Could not connect to Memcached at ${this.server.host}:${String(this.server.port)}.`,
          ),
        )
      }, this.timeout)
      socket.once('connect', () => {
        clearTimeout(timer)
        this.socket = socket
        this.buffer = Buffer.alloc(0)
        socket.setNoDelay(true)
        socket.on('data', (chunk: Buffer) => {
          this.buffer = Buffer.concat([this.buffer, chunk])
          this.settle()
        })
        socket.on('error', (error: Error) => {
          this.drop(error)
        })
        socket.on('close', () => {
          this.drop(new Error('Memcached connection closed.'))
        })
        resolve(socket)
      })
      socket.once('error', (error: Error) => {
        clearTimeout(timer)
        reject(new Error(`Could not connect to Memcached: ${error.message}`))
      })
    })
  }

  private settle(): void {
    if (this.waiter === null) return
    const parsed = this.waiter.parse(this.buffer)
    if (parsed === null) return
    this.buffer = parsed.rest
    const { resolve, timer } = this.waiter
    clearTimeout(timer)
    this.waiter = null
    resolve(parsed.value)
  }

  private drop(error: Error): void {
    this.socket?.destroy()
    this.socket = null
    if (this.waiter !== null) {
      const { reject, timer } = this.waiter
      clearTimeout(timer)
      this.waiter = null
      reject(error)
    }
  }

  close(): void {
    this.socket?.destroy()
    this.socket = null
  }
}

/** Parse a one-line reply. */
const line = (buffer: Buffer): Parsed<string> => {
  const end = buffer.indexOf(CRLF)
  return end === -1
    ? null
    : { value: buffer.toString('utf8', 0, end), rest: buffer.subarray(end + CRLF.length) }
}

/** Parse the reply to `get`/`gets`: `VALUE <key> <flags> <bytes> [cas]\r\n<data>\r\nEND\r\n`, or just `END`. */
const found = (buffer: Buffer): Parsed<{ data: string; cas: string } | null> => {
  const head = line(buffer)
  if (head === null) return null
  if (head.value === 'END') return { value: null, rest: head.rest }
  const match = /^VALUE \S+ \d+ (\d+)(?: (\d+))?$/.exec(head.value)
  if (match === null) throw new Error(`Unexpected Memcached reply: ${head.value.slice(0, 80)}`)
  const bytes = Number(match[1])
  if (head.rest.length < bytes + CRLF.length + 'END\r\n'.length) return null
  const data = head.rest.toString('utf8', 0, bytes)
  const rest = head.rest.subarray(bytes + CRLF.length)
  const end = line(rest)
  if (end === null) return null
  return { value: { data, cas: match[2] ?? '' }, rest: end.rest }
}

export class MemcachedStore implements Store {
  private readonly prefix: string
  private readonly connections: { connection: MemcachedConnection; weight: number }[]
  private readonly totalWeight: number

  constructor(options: MemcachedStoreOptions = {}) {
    this.prefix = options.prefix ?? 'plinth_cache_'
    const timeout = options.timeout ?? 5000
    const servers = options.servers ?? [{ host: '127.0.0.1', port: 11_211 }]
    if (servers.length === 0) throw new Error('MemcachedStore needs at least one server.')
    this.connections = servers.map((server) => {
      const resolved = {
        host: server.host,
        port: server.port ?? 11_211,
        weight: server.weight ?? 100,
      }
      return { connection: new MemcachedConnection(resolved, timeout), weight: resolved.weight }
    })
    this.totalWeight = this.connections.reduce((sum, c) => sum + c.weight, 0)
  }

  /** The wire key: prefixed, and hashed when it would be too long or hold characters the protocol forbids. */
  private key(key: string): string {
    const full = `${this.prefix}${key}`
    return full.length <= 200 && /^[\u0021-\u007E]+$/.test(full)
      ? full
      : `h:${createHash('sha256').update(full).digest('hex')}`
  }

  private server(wireKey: string): MemcachedConnection {
    if (this.connections.length === 1) return this.connections[0]!.connection
    const slot = createHash('md5').update(wireKey).digest().readUInt32BE(0) % this.totalWeight
    let upTo = 0
    for (const { connection, weight } of this.connections) {
      upTo += weight
      if (slot < upTo) return connection
    }
    return this.connections[0]!.connection
  }

  /** A TTL in seconds as a Memcached expiry: `0` = never, else relative seconds or an absolute timestamp. */
  private static expiry(ttlSeconds?: number): number {
    if (ttlSeconds === undefined) return 0
    const seconds = Math.ceil(ttlSeconds)
    return seconds > THIRTY_DAYS ? Math.floor(Date.now() / 1000) + seconds : seconds
  }

  /** Run a storage command (`set`/`add`/`cas`) and report whether the server stored it. */
  private async store(
    command: 'set' | 'add' | 'cas',
    key: string,
    json: string,
    exptime: number,
    cas?: string,
  ): Promise<boolean> {
    const bytes = Buffer.byteLength(json, 'utf8')
    const casPart = cas === undefined ? '' : ` ${cas}`
    const reply = await this.server(key).request(
      Buffer.from(
        `${command} ${key} 0 ${String(exptime)} ${String(bytes)}${casPart}${CRLF}${json}${CRLF}`,
        'utf8',
      ),
      line,
    )
    if (reply === 'STORED') return true
    if (reply === 'NOT_STORED' || reply === 'EXISTS' || reply === 'NOT_FOUND') return false
    throw new Error(`Memcached ${command} failed: ${reply}`)
  }

  private async read(key: string): Promise<string | null> {
    const reply = await this.server(key).request(Buffer.from(`get ${key}${CRLF}`), found)
    return reply === null ? null : reply.data
  }

  /** {@inheritDoc Store.get} */
  async get<T = unknown>(key: string): Promise<T | null> {
    const raw = await this.read(this.key(key))
    if (raw === null) return null
    try {
      return JSON.parse(raw) as T
    } catch {
      return null
    }
  }

  /** {@inheritDoc Store.put} - a zero or negative TTL removes the key. */
  async put<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    const k = this.key(key)
    if (ttlSeconds !== undefined && ttlSeconds <= 0) {
      await this.forget(key)
      return true
    }
    return this.store('set', k, JSON.stringify(value ?? null), MemcachedStore.expiry(ttlSeconds))
  }

  /** {@inheritDoc Store.add} - Memcached's own atomic `add`. */
  async add<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return !(await this.has(key))
    return this.store(
      'add',
      this.key(key),
      JSON.stringify(value ?? null),
      MemcachedStore.expiry(ttlSeconds),
    )
  }

  /** {@inheritDoc Store.forever} */
  async forever<T>(key: string, value: T): Promise<boolean> {
    return this.put(key, value)
  }

  /** {@inheritDoc Store.forget} */
  async forget(key: string): Promise<boolean> {
    const k = this.key(key)
    const reply = await this.server(k).request(Buffer.from(`delete ${k}${CRLF}`), line)
    return reply === 'DELETED'
  }

  /** {@inheritDoc Store.has} */
  async has(key: string): Promise<boolean> {
    return (await this.read(this.key(key))) !== null
  }

  /**
   * {@inheritDoc Store.increment} - Memcached's atomic `incr`/`decr`. A missing key is created with
   * `add`; a non-numeric value starts again from `0`. `decrement` stops at zero (a Memcached rule).
   */
  async increment(key: string, by = 1): Promise<number> {
    if (!Number.isSafeInteger(by))
      throw new RangeError('The Memcached cache store can only increment by a whole number.')
    const k = this.key(key)
    const command = by >= 0 ? 'incr' : 'decr'
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reply = await this.server(k).request(
        Buffer.from(`${command} ${k} ${String(Math.abs(by))}${CRLF}`),
        line,
      )
      if (/^\d+$/.test(reply)) return Number(reply)
      if (reply === 'NOT_FOUND') {
        const start = Math.max(by, 0)
        if (await this.store('add', k, JSON.stringify(start), 0)) return start
        continue // created by someone else meanwhile
      }
      if (reply.startsWith('CLIENT_ERROR')) {
        await this.store('set', k, JSON.stringify(Math.max(by, 0)), 0)
        return Math.max(by, 0)
      }
      throw new Error(`Memcached ${command} failed: ${reply}`)
    }
    throw new Error(`Could not increment cache key [${key}].`)
  }

  /** {@inheritDoc Store.decrement} */
  async decrement(key: string, by = 1): Promise<number> {
    return this.increment(key, -by)
  }

  /** {@inheritDoc Store.touch} */
  async touch(key: string, ttlSeconds?: number): Promise<boolean> {
    const k = this.key(key)
    if (ttlSeconds !== undefined && ttlSeconds <= 0) return this.forget(key)
    const reply = await this.server(k).request(
      Buffer.from(`touch ${k} ${String(MemcachedStore.expiry(ttlSeconds))}${CRLF}`),
      line,
    )
    return reply === 'TOUCHED'
  }

  /**
   * {@inheritDoc Store.releaseLock} - reads the lock with its CAS token, then overwrites it as an
   * already-expired item with that token, which only succeeds if nobody changed it in between.
   */
  async releaseLock(key: string, owner: string): Promise<boolean> {
    const k = this.key(key)
    const current = await this.server(k).request(Buffer.from(`gets ${k}${CRLF}`), found)
    if (current?.data !== JSON.stringify(owner)) return false
    return this.store('cas', k, current.data, -1, current.cas)
  }

  /** {@inheritDoc Store.flush} - clears the whole server (Memcached cannot clear by prefix). */
  async flush(): Promise<boolean> {
    await Promise.all(
      this.connections.map(({ connection }) =>
        connection.request(Buffer.from(`flush_all${CRLF}`), line),
      ),
    )
    return true
  }

  /** Close every connection (the process may then exit). */
  close(): void {
    for (const { connection } of this.connections) connection.close()
  }
}
