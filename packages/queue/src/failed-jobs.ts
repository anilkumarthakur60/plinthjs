/**
 * The `failed_jobs` table: jobs that ran out of attempts, kept so they can be inspected and retried.
 */

import { randomUUID } from 'node:crypto'

import { tableName } from './stores'

import type { DurableQueue } from './durable-queue'
import type { QueueDatabase } from './stores'

/** A failure as a {@link DurableQueue} reports it. */
export interface FailedJobRecord {
  /** The connection the job ran on. */
  connection: string
  queue: string
  /** The stored job, ready to be pushed again. */
  payload: string
  error: unknown
}

/** Where a {@link DurableQueue} records jobs that ran out of attempts. */
export interface FailedJobRecorder {
  record(failure: FailedJobRecord): Promise<void>
}

/** One row of the `failed_jobs` table. */
export interface FailedJobRow {
  uuid: string
  connection: string
  queue: string
  payload: string
  exception: string
  /** In UTC, as `2026-01-31T09:30:00Z`. */
  failedAt: string
}

/** Records failures in a table with `uuid`, `connection`, `queue`, `payload`, `exception` and `failed_at`. */
export class DatabaseFailedJobs implements FailedJobRecorder {
  private readonly table: string

  constructor(
    private readonly database: QueueDatabase,
    options: { table?: string } = {},
  ) {
    this.table = tableName(options.table ?? 'failed_jobs')
  }

  /** {@inheritDoc FailedJobRecorder.record} */
  async record(failure: FailedJobRecord): Promise<void> {
    const { error, connection, queue, payload } = failure
    await this.insert({
      uuid: randomUUID(),
      connection,
      queue,
      payload,
      exception: error instanceof Error ? (error.stack ?? error.message) : String(error),
      failedAt: new Date().toISOString(),
    })
  }

  private async insert(row: FailedJobRow): Promise<void> {
    await this.database.statement(
      `insert into ${this.table} (uuid, connection, queue, payload, exception, failed_at) values (?, ?, ?, ?, ?, ?)`,
      [
        row.uuid,
        row.connection,
        row.queue,
        row.payload,
        row.exception,
        row.failedAt.slice(0, 19).replace('T', ' '),
      ],
    )
  }

  /** Every failed job, oldest first. */
  async all(): Promise<FailedJobRow[]> {
    const rows = await this.database.select(`select * from ${this.table} order by id`)
    return rows.map((row) => toRow(row))
  }

  /** The latest failed jobs, newest first. */
  async recent(limit = 50): Promise<FailedJobRow[]> {
    const rows = await this.database.select(
      `select * from ${this.table} order by id desc limit ${String(Math.trunc(limit))}`,
    )
    return rows.map((row) => toRow(row))
  }

  /** How many failed jobs there are. */
  async count(): Promise<number> {
    const rows = await this.database.select(`select count(*) as total from ${this.table}`)
    return Number(rows[0]?.['total'] ?? 0)
  }

  /**
   * Put a failed job back on its queue, returning whether it existed. It is taken out of the table
   * first, so asking twice at once does not run it twice.
   */
  async retry(uuid: string, queue: Pick<DurableQueue, 'pushRaw'>): Promise<boolean> {
    const row = await this.get(uuid)
    if (row === undefined || !(await this.forget(uuid))) return false
    try {
      await queue.pushRaw(row.payload, row.queue)
    } catch (error) {
      await this.insert(row)
      throw error
    }
    return true
  }

  /** The failed job with this uuid. */
  async get(uuid: string): Promise<FailedJobRow | undefined> {
    const rows = await this.database.select(`select * from ${this.table} where uuid = ?`, [uuid])
    return rows[0] === undefined ? undefined : toRow(rows[0])
  }

  /** Delete one failed job, returning whether it existed. */
  async forget(uuid: string): Promise<boolean> {
    const result = await this.database.statement(`delete from ${this.table} where uuid = ?`, [uuid])
    return (result.changes ?? 0) > 0
  }

  /** Delete every failed job. */
  async flush(): Promise<void> {
    await this.database.statement(`delete from ${this.table}`)
  }
}

function toRow(row: Record<string, unknown>): FailedJobRow {
  const failedAt = row['failed_at'] as Date | string | null | undefined
  return {
    uuid: String(row['uuid']),
    connection: String(row['connection']),
    queue: String(row['queue']),
    payload: String(row['payload']),
    exception: String(row['exception']),
    failedAt:
      failedAt instanceof Date
        ? failedAt.toISOString()
        : (failedAt ?? '').replace(/^(\S+) ([\d:]+)(\.\d+)?$/, '$1T$2Z'),
  }
}
