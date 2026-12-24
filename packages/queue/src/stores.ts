/**
 * Where a {@link DurableQueue} keeps its jobs: a SQL table or Redis. Both hand a job to exactly one
 * worker at a time by reserving it for a limited period. A worker that dies simply never confirms,
 * and the job becomes available again once the reservation runs out.
 */

/** A job handed to a worker, which must delete or release it before the reservation runs out. */
export interface ReservedJob {
  id: string
  payload: string
  /** Attempts including the one about to run. */
  attempts: number
  /** When the reservation ends (epoch milliseconds). Also proves the worker still holds the job. */
  reservedUntil: number
}

/** A stored job, as {@link QueueStore.list} reports it. */
export interface StoredJob {
  payload: string
  /** Attempts started so far. */
  attempts: number
  /** When a waiting job may run, or when a running job's reservation ends (epoch milliseconds). */
  until: number
}

/** Storage for a {@link DurableQueue}. */
export interface QueueStore {
  /** Store a job that becomes available at `availableAt` (epoch milliseconds). */
  push(queue: string, payload: string, availableAt: number): Promise<void>
  /** Reserve the next available job until `reservedUntil`, counting an attempt. */
  reserve(queue: string, now: number, reservedUntil: number): Promise<ReservedJob | undefined>
  /** Remove a finished job. Does nothing when the reservation has passed to another worker. */
  delete(queue: string, job: ReservedJob): Promise<void>
  /** Make a reserved job available again at `availableAt`, with its attempt count set. */
  release(queue: string, job: ReservedJob, availableAt: number, attempts: number): Promise<void>
  /** How many jobs are stored: waiting, delayed and reserved. */
  size(queue: string): Promise<number>
  /** The jobs a worker holds, and the next `limit` waiting ones. */
  list(
    queue: string,
    now: number,
    limit: number,
  ): Promise<{ running: StoredJob[]; waiting: StoredJob[] }>
  /** Remove every job. */
  clear(queue: string): Promise<void>
}

/** A value bound to a `?` placeholder. */
export type QueueDatabaseBinding = string | number | null

/** The slice of a database connection the queue needs; `@plinthjs/database`'s `Connection` has it. */
export interface QueueDatabase {
  select(
    sql: string,
    bindings?: readonly QueueDatabaseBinding[],
  ): Promise<Record<string, unknown>[]>
  statement(sql: string, bindings?: readonly QueueDatabaseBinding[]): Promise<{ changes?: number }>
}

/** Options for a {@link DatabaseQueueStore}. */
export interface DatabaseQueueStoreOptions {
  /** The table. Defaults to `jobs`. Letters, digits and underscores only. */
  table?: string
}

const MAX_RESERVE_ATTEMPTS = 50

/** Check a table name before it is written into SQL. */
export function tableName(table: string): string {
  if (!/^[A-Za-z_]\w*$/.test(table)) throw new Error(`Invalid queue table name [${table}].`)
  return table
}

/**
 * Jobs in a SQL table with the columns `id`, `queue`, `payload`, `attempts`, `reserved_at`,
 * `available_at` and `created_at` (times in epoch seconds). While a job is reserved, `reserved_at`
 * holds the moment the reservation ends. A worker claims a job with a compare-and-set update, so it
 * needs no vendor-specific locking and behaves the same on SQLite, MySQL and PostgreSQL.
 */
export class DatabaseQueueStore implements QueueStore {
  private readonly table: string

  constructor(
    private readonly database: QueueDatabase,
    options: DatabaseQueueStoreOptions = {},
  ) {
    this.table = tableName(options.table ?? 'jobs')
  }

  /** {@inheritDoc QueueStore.push} */
  async push(queue: string, payload: string, availableAt: number): Promise<void> {
    await this.database.statement(
      `insert into ${this.table} (queue, payload, attempts, reserved_at, available_at, created_at) values (?, ?, 0, null, ?, ?)`,
      [queue, payload, Math.floor(availableAt / 1000), Math.floor(Date.now() / 1000)],
    )
  }

  /** {@inheritDoc QueueStore.reserve} */
  async reserve(
    queue: string,
    now: number,
    reservedUntil: number,
  ): Promise<ReservedJob | undefined> {
    const at = Math.floor(now / 1000)
    const until = Math.max(Math.ceil(reservedUntil / 1000), at + 1)
    for (let tries = 0; tries < MAX_RESERVE_ATTEMPTS; tries += 1) {
      const rows = await this.database.select(
        `select id, payload, attempts from ${this.table} where queue = ? and ((reserved_at is null and available_at <= ?) or reserved_at <= ?) order by id limit 1`,
        [queue, at, at],
      )
      const row = rows[0]
      if (row === undefined) return undefined
      const id = Number(row['id'])
      const attempts = Number(row['attempts'])
      const claimed = await this.database.statement(
        `update ${this.table} set reserved_at = ?, attempts = ? where id = ? and attempts = ? and (reserved_at is null or reserved_at <= ?)`,
        [until, attempts + 1, id, attempts, at],
      )
      if ((claimed.changes ?? 0) > 0) {
        return {
          id: String(id),
          payload: String(row['payload']),
          attempts: attempts + 1,
          reservedUntil: until * 1000,
        }
      }
      // Another worker claimed it first: look for the next one.
    }
    return undefined
  }

  /** {@inheritDoc QueueStore.delete} */
  async delete(_queue: string, job: ReservedJob): Promise<void> {
    await this.database.statement(
      `delete from ${this.table} where id = ? and attempts = ? and reserved_at = ?`,
      [Number(job.id), job.attempts, job.reservedUntil / 1000],
    )
  }

  /** {@inheritDoc QueueStore.release} */
  async release(
    _queue: string,
    job: ReservedJob,
    availableAt: number,
    attempts: number,
  ): Promise<void> {
    await this.database.statement(
      `update ${this.table} set reserved_at = null, available_at = ?, attempts = ? where id = ? and attempts = ? and reserved_at = ?`,
      [
        Math.ceil(availableAt / 1000),
        attempts,
        Number(job.id),
        job.attempts,
        job.reservedUntil / 1000,
      ],
    )
  }

  /** {@inheritDoc QueueStore.size} */
  async size(queue: string): Promise<number> {
    const rows = await this.database.select(
      `select count(*) as total from ${this.table} where queue = ?`,
      [queue],
    )
    return Number(rows[0]?.['total'] ?? 0)
  }

  /** {@inheritDoc QueueStore.list} */
  async list(
    queue: string,
    now: number,
    limit: number,
  ): Promise<{ running: StoredJob[]; waiting: StoredJob[] }> {
    const at = Math.floor(now / 1000)
    const read = async (where: string, until: string): Promise<StoredJob[]> => {
      const rows = await this.database.select(
        `select payload, attempts, ${until} as until_at from ${this.table} where queue = ? and ${where} order by ${until}, id limit ${String(Math.trunc(limit))}`,
        [queue, at],
      )
      return rows.map((row) => ({
        payload: String(row['payload']),
        attempts: Number(row['attempts']),
        until: Number(row['until_at']) * 1000,
      }))
    }
    return {
      running: await read('reserved_at > ?', 'reserved_at'),
      waiting: await read('(reserved_at is null or reserved_at <= ?)', 'available_at'),
    }
  }

  /** {@inheritDoc QueueStore.clear} */
  async clear(queue: string): Promise<void> {
    await this.database.statement(`delete from ${this.table} where queue = ?`, [queue])
  }
}

/** The one Redis command the queue needs; `@plinthjs/redis`'s `RedisConnection` has it. */
export interface QueueRedisClient {
  eval(script: string, keys?: string[], args?: (string | number)[]): Promise<unknown>
}

/** Options for a {@link RedisQueueStore}. */
export interface RedisQueueStoreOptions {
  /** Prepended to every key. Defaults to `queues:`. */
  prefix?: string
}

// Each queue is three keys that share a hash tag, so they live on one cluster node:
//   KEYS[1] sorted set: job id, scored by when it is next available (a reservation just moves that)
//   KEYS[2] hash: job id to payload      KEYS[3] hash: job id to attempts      KEYS[4] id counter
//   KEYS[5] hash: job id to when its reservation ends, which tells a running job from a delayed one
const PUSH = `
local id = string.format('%016d', redis.call('INCR', KEYS[4]))
redis.call('HSET', KEYS[2], id, ARGV[1])
redis.call('ZADD', KEYS[1], ARGV[2], id)
return id`

const RESERVE = `
local id = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 1)[1]
if not id then return nil end
redis.call('ZADD', KEYS[1], ARGV[2], id)
redis.call('HSET', KEYS[5], id, ARGV[2])
local attempts = redis.call('HINCRBY', KEYS[3], id, 1)
return { id, redis.call('HGET', KEYS[2], id), tostring(attempts) }`

const HELD = `
local score = redis.call('ZSCORE', KEYS[1], ARGV[1])
if not score or tonumber(score) ~= tonumber(ARGV[2]) then return 0 end
if redis.call('HGET', KEYS[3], ARGV[1]) ~= ARGV[3] then return 0 end`

const DELETE = `${HELD}
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('HDEL', KEYS[2], ARGV[1])
redis.call('HDEL', KEYS[3], ARGV[1])
redis.call('HDEL', KEYS[5], ARGV[1])
return 1`

const RELEASE = `${HELD}
redis.call('ZADD', KEYS[1], ARGV[4], ARGV[1])
redis.call('HSET', KEYS[3], ARGV[1], ARGV[5])
redis.call('HDEL', KEYS[5], ARGV[1])
return 1`

const LIST = `
local running, waiting, held = {}, {}, {}
local function describe(id, score)
  return { redis.call('HGET', KEYS[2], id) or '', redis.call('HGET', KEYS[3], id) or '0', score }
end
local reserved = redis.call('HGETALL', KEYS[5])
for i = 1, #reserved, 2 do
  local score = redis.call('ZSCORE', KEYS[1], reserved[i])
  if score and tonumber(score) == tonumber(reserved[i + 1]) and tonumber(score) > tonumber(ARGV[1]) then
    held[reserved[i]] = true
    running[#running + 1] = describe(reserved[i], score)
  end
end
local limit = tonumber(ARGV[2])
local next = redis.call('ZRANGE', KEYS[1], 0, limit + #running - 1, 'WITHSCORES')
for i = 1, #next, 2 do
  if not held[next[i]] and #waiting < limit then
    waiting[#waiting + 1] = describe(next[i], next[i + 1])
  end
end
return { running, waiting }`

/** Jobs in Redis. Every operation is one Lua script, so it is atomic. */
export class RedisQueueStore implements QueueStore {
  private readonly prefix: string

  constructor(
    private readonly redis: QueueRedisClient,
    options: RedisQueueStoreOptions = {},
  ) {
    this.prefix = options.prefix ?? 'queues:'
  }

  private keys(queue: string): string[] {
    const base = `${this.prefix}{${queue}}`
    return ['pending', 'payloads', 'attempts', 'sequence', 'reserved'].map(
      (part) => `${base}:${part}`,
    )
  }

  /** {@inheritDoc QueueStore.push} */
  async push(queue: string, payload: string, availableAt: number): Promise<void> {
    await this.redis.eval(PUSH, this.keys(queue), [payload, Math.floor(availableAt)])
  }

  /** {@inheritDoc QueueStore.reserve} */
  async reserve(
    queue: string,
    now: number,
    reservedUntil: number,
  ): Promise<ReservedJob | undefined> {
    const until = Math.ceil(reservedUntil)
    const reply = await this.redis.eval(RESERVE, this.keys(queue), [Math.floor(now), until])
    if (!Array.isArray(reply)) return undefined
    const [id, payload, attempts] = reply as unknown[]
    return {
      id: String(id),
      payload: String(payload),
      attempts: Number(attempts),
      reservedUntil: until,
    }
  }

  /** {@inheritDoc QueueStore.delete} */
  async delete(queue: string, job: ReservedJob): Promise<void> {
    await this.redis.eval(DELETE, this.keys(queue), [job.id, job.reservedUntil, job.attempts])
  }

  /** {@inheritDoc QueueStore.release} */
  async release(
    queue: string,
    job: ReservedJob,
    availableAt: number,
    attempts: number,
  ): Promise<void> {
    await this.redis.eval(RELEASE, this.keys(queue), [
      job.id,
      job.reservedUntil,
      job.attempts,
      Math.ceil(availableAt),
      attempts,
    ])
  }

  /** {@inheritDoc QueueStore.size} */
  async size(queue: string): Promise<number> {
    return Number(await this.redis.eval(`return redis.call('ZCARD', KEYS[1])`, this.keys(queue)))
  }

  /** {@inheritDoc QueueStore.list} */
  async list(
    queue: string,
    now: number,
    limit: number,
  ): Promise<{ running: StoredJob[]; waiting: StoredJob[] }> {
    const reply = await this.redis.eval(LIST, this.keys(queue), [
      Math.floor(now),
      Math.trunc(limit),
    ])
    const [running = [], waiting = []] = reply as [unknown, unknown, unknown][][]
    const toJob = ([payload, attempts, until]: [unknown, unknown, unknown]): StoredJob => ({
      payload: String(payload),
      attempts: Number(attempts),
      until: Number(until),
    })
    return { running: running.map((job) => toJob(job)), waiting: waiting.map((job) => toJob(job)) }
  }

  /** {@inheritDoc QueueStore.clear} */
  async clear(queue: string): Promise<void> {
    await this.redis.eval(
      `return redis.call('DEL', KEYS[1], KEYS[2], KEYS[3], KEYS[5])`,
      this.keys(queue),
    )
  }
}
