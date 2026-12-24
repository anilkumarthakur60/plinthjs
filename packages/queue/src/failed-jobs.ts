/**
 * The `failed_jobs` table: jobs that ran out of attempts, kept so they can be inspected and retried.
 */

import { randomUUID } from 'node:crypto'

import { tableName } from './stores'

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
    const { error } = failure
    await this.database.statement(
      `insert into ${this.table} (uuid, connection, queue, payload, exception, failed_at) values (?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        failure.connection,
        failure.queue,
        failure.payload,
        error instanceof Error ? (error.stack ?? error.message) : String(error),
        new Date().toISOString().slice(0, 19).replace('T', ' '),
      ],
    )
  }

  /** Every failed job, oldest first. */
  async all(): Promise<FailedJobRow[]> {
    const rows = await this.database.select(`select * from ${this.table} order by id`)
    return rows.map((row) => toRow(row))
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
    failedAt: failedAt instanceof Date ? failedAt.toISOString() : (failedAt ?? ''),
  }
}
