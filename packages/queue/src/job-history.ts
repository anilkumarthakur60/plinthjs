/** The `job_runs` table: what workers have done lately, since a finished job leaves the queue. */

import { inspect } from 'node:util'

import { tableName } from './stores'

import type { JobOutcome, JobProgress } from './durable-queue'
import type { QueueDatabase } from './stores'

/** Where a {@link DurableQueue} records every attempt at a job once it ends. */
export interface JobHistoryRecorder {
  record(attempt: JobProgress): Promise<void>
}

/** One attempt at a job. */
export interface JobRun {
  job: string
  queue: string
  /** `released` means the job went back on the queue to run again. */
  status: JobOutcome
  /** Which attempt it was, from 1. */
  attempt: number
  /** How long it took, in milliseconds. */
  duration: number
  /** The error message, when it failed. */
  error: string | null
  finishedAt: Date
}

const MAX_ERROR_LENGTH = 1000

/**
 * Keeps attempts in a table with `job`, `queue`, `status`, `attempt`, `duration` (milliseconds),
 * `error` and `finished_at` (epoch seconds). The data a job carries is not stored. Call
 * {@link DatabaseJobHistory.prune} now and then, as the table grows with every job.
 */
export class DatabaseJobHistory implements JobHistoryRecorder {
  private readonly table: string

  constructor(
    private readonly database: QueueDatabase,
    options: { table?: string } = {},
  ) {
    this.table = tableName(options.table ?? 'job_runs')
  }

  /** {@inheritDoc JobHistoryRecorder.record} */
  async record({ job, queue, status, attempt, duration, error }: JobProgress): Promise<void> {
    const message =
      error === undefined
        ? null
        : (error instanceof Error ? error.message : inspect(error)).slice(0, MAX_ERROR_LENGTH)
    await this.database.statement(
      `insert into ${this.table} (job, queue, status, attempt, duration, error, finished_at) values (?, ?, ?, ?, ?, ?, ?)`,
      [
        job.slice(0, 255),
        queue,
        status,
        attempt,
        Math.round(duration),
        message,
        Math.floor(Date.now() / 1000),
      ],
    )
  }

  /** The latest attempts, newest first. */
  async recent(limit = 50): Promise<JobRun[]> {
    const rows = await this.database.select(
      `select * from ${this.table} order by id desc limit ${String(Math.trunc(limit))}`,
    )
    return rows.map((row) => ({
      job: String(row['job']),
      queue: String(row['queue']),
      status: String(row['status']) as JobOutcome,
      attempt: Number(row['attempt']),
      duration: Number(row['duration']),
      error: typeof row['error'] === 'string' ? row['error'] : null,
      finishedAt: new Date(Number(row['finished_at']) * 1000),
    }))
  }

  /** Delete the attempts that ended more than `seconds` ago. */
  async prune(seconds: number): Promise<void> {
    await this.database.statement(`delete from ${this.table} where finished_at < ?`, [
      Math.floor(Date.now() / 1000) - seconds,
    ])
  }
}
