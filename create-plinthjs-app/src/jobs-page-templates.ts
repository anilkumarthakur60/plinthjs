/** Generated files for the /jobs page of the HTML starter, and the job history every starter keeps. */

export const migrationCreateJobRuns: string = String.raw`/**
 * Create the job_runs table: every attempt a worker finished, for the /jobs page. "plinth app clean"
 * deletes old rows (config/queue.ts says how old).
 */
import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('job_runs', (table) => {
      table.id()
      table.string('job')
      table.string('queue')
      table.string('status')
      table.integer('attempt').unsigned()
      table.integer('duration').unsigned()
      table.text('error').nullable()
      table.integer('finished_at').unsigned().index()
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('job_runs')
  }
}
`

export const jobsAdminMiddleware: string = String.raw`/**
 * Who may open /jobs: the people whose email address is in JOBS_ADMINS (.env). Nobody, while that is
 * empty. The address must be confirmed, or anyone could sign up with an admin's address.
 */
import { abortUnless } from '@plinthjs/http'

import { currentUser } from '../support/auth.js'
import { app } from '../support/container.js'
import { redirect } from '../support/http.js'

import type { Middleware, Request } from '@plinthjs/http'

export function isJobsAdmin(request: Request): boolean {
  const user = currentUser(request)
  if (!user?.email_verified_at) return false
  return String(app().config.get('queue.admins', ''))
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .includes(user.email.toLowerCase())
}

export function jobsAdmin(): Middleware {
  return async (request, next) => {
    if (currentUser(request) === null) return redirect('/login')
    abortUnless(isJobsAdmin(request), 403)
    return next(request)
  }
}
`

export const jobsController: string = String.raw`/**
 * The /jobs page: what is running, waiting, finished and failed. The data a job carries is never
 * shown, as it may be private.
 */
import { DurableQueue } from '@plinthjs/queue'

import { Controller } from './controller.js'
import { FAILED_JOBS, JOB_HISTORY } from '../providers/queue-service-provider.js'
import { app } from '../support/container.js'
import { redirect } from '../support/http.js'
import { queue } from '../support/queue.js'
import { view } from '../support/view.js'

import type { Request, Response } from '@plinthjs/http'
import type { DatabaseFailedJobs, DatabaseJobHistory } from '@plinthjs/queue'

const LIMIT = 25
const RESULTS = { processed: 'Done', released: 'Will retry', failed: 'Failed' }

const failedJobs = (): DatabaseFailedJobs => app().make<DatabaseFailedJobs>(FAILED_JOBS)

export class JobsController extends Controller {
  /** GET /jobs */
  async index(request: Request): Promise<Response> {
    const [stored, runs, failed, failedCount] = await Promise.all([
      this.stored(),
      app().make<DatabaseJobHistory>(JOB_HISTORY).recent(LIMIT),
      failedJobs().recent(LIMIT),
      failedJobs().count(),
    ])
    return view(request, 'jobs', {
      ...stored,
      failedCount,
      runs: runs.map((run) => ({
        ...run,
        result: RESULTS[run.status],
        took: duration(run.duration),
        when: ago(run.finishedAt),
      })),
      failed: failed.map((row) => ({
        id: row.uuid,
        queue: row.queue,
        job: jobName(row.payload),
        error: row.exception.split('\n')[0]?.replace(/^Error: /, ''),
        when: ago(new Date(row.failedAt)),
      })),
    }).header('Cache-Control', 'no-store')
  }

  /** POST /jobs/retry - one failed job, or all of them. */
  async retry(request: Request): Promise<Response> {
    const jobs = queue()
    if (!(jobs instanceof DurableQueue)) return done('Failed jobs need a queue to go back on.')
    const id = request.string('id')
    const ids = id === 'all' ? (await failedJobs().all()).map((row) => row.uuid) : [id]
    let count = 0
    for (const each of ids) if (await failedJobs().retry(each, jobs)) count += 1
    return done(count === 0 ? 'That job is no longer there.' : plural(count) + ' put back on the queue.')
  }

  /** POST /jobs/discard - delete a failed job. */
  async discard(request: Request): Promise<Response> {
    const found = await failedJobs().forget(request.string('id'))
    return done(found ? 'Failed job deleted.' : 'That job is no longer there.')
  }

  /** POST /jobs/clear - delete every waiting job of one queue. */
  async clear(request: Request): Promise<Response> {
    const jobs = queue()
    const name = request.string('queue')
    if (jobs instanceof DurableQueue && queueNames().includes(name)) await jobs.clear(name)
    return done('The ' + name + ' queue is empty.')
  }

  /** The jobs on each queue in config/queue.ts, or why they cannot be shown. */
  private async stored(): Promise<Record<string, unknown>> {
    const jobs = queue()
    if (!(jobs instanceof DurableQueue)) {
      return {
        notice: 'Jobs run at once, without a queue. Set QUEUE_CONNECTION to database or redis in .env to see them here.',
        queues: [],
        running: [],
      }
    }
    try {
      const queues = await Promise.all(
        queueNames().map(async (name) => {
          const { running, waiting } = await jobs.list(name, LIMIT)
          return { name, running, waiting, total: (await jobs.size(name)) - running.length }
        }),
      )
      const running = queues.flatMap(({ name, running }) =>
        running.map((job) => ({ ...job, queue: name, since: duration(Date.now() - job.at.getTime()) })),
      )
      const overdue = queues.some(({ waiting }) =>
        waiting.some((job) => Date.now() - job.at.getTime() > 10_000),
      )
      return {
        notice:
          overdue && running.length === 0
            ? 'Jobs are waiting, but no worker is running them. Start one with: npx plinth jobs run'
            : null,
        running,
        queues: queues.map(({ name, waiting, total }) => ({
          name,
          total,
          more: Math.max(total - waiting.length, 0),
          waiting: waiting.map((job) => ({ ...job, due: due(job.at) })),
        })),
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { notice: 'The queue cannot be reached: ' + reason, queues: [], running: [] }
    }
  }
}

function queueNames(): string[] {
  return app().config.get<string[]>('queue.names', ['default'])
}

function done(message: string): Response {
  return redirect('/jobs').with('status', message)
}

function plural(count: number): string {
  return count === 1 ? '1 job' : String(count) + ' jobs'
}

function jobName(payload: string): string {
  try {
    return (JSON.parse(payload) as { job?: string }).job ?? 'Unknown'
  } catch {
    return 'Unknown'
  }
}

/** As in 350ms, 4.2s, 3m or 2h. */
function duration(ms: number): string {
  if (ms < 1000) return String(Math.max(Math.round(ms), 0)) + 'ms'
  if (ms < 60_000) return (ms / 1000).toFixed(1) + 's'
  if (ms < 3_600_000) return String(Math.floor(ms / 60_000)) + 'm'
  if (ms < 86_400_000) return String(Math.floor(ms / 3_600_000)) + 'h'
  return String(Math.floor(ms / 86_400_000)) + 'd'
}

function ago(date: Date): string {
  const passed = Date.now() - date.getTime()
  return passed < 5000 ? 'just now' : duration(passed).replace(/\.\d/, '') + ' ago'
}

function due(date: Date): string {
  const left = date.getTime() - Date.now()
  return left <= 0 ? 'now' : 'in ' + duration(Math.max(left, 1000)).replace(/\.\d/, '')
}
`

export const jobsView: string = String.raw`@extends('layouts.app')

@section('title', 'Jobs')

@section('content')
  <div class="page-title">
    <h1>Jobs</h1>
    <p>What the workers are doing. This page updates by itself.</p>
  </div>
  <div id="jobs" class="stack">
    @if (notice)
      <p class="notice">{{ notice }}</p>
    @endif

    <section class="panel" aria-labelledby="running">
      <h2 id="running">Running <span class="count">{{ running.length }}</span></h2>
      @if (running.length > 0)
        <div class="table-scroll">
          <table class="table">
            <thead><tr><th scope="col">Job</th><th scope="col">Queue</th><th scope="col">Attempt</th><th scope="col">Running for</th></tr></thead>
            <tbody>
              @foreach (running as job)
                <tr><td>{{ job.job }}</td><td>{{ job.queue }}</td><td>{{ job.attempts }}</td><td>{{ job.since }}</td></tr>
              @endforeach
            </tbody>
          </table>
        </div>
      @else
        <p>Nothing is running.</p>
      @endif
    </section>

    @foreach (queues as queue)
      <section class="panel" aria-labelledby="waiting-{{ queue.name }}">
        <div class="panel-head">
          <h2 id="waiting-{{ queue.name }}">Waiting on {{ queue.name }} <span class="count">{{ queue.total }}</span></h2>
          @if (queue.total > 0)
            <form method="POST" action="/jobs/clear" data-confirm="Delete every waiting job on this queue? They cannot be brought back.">
              @csrf
              <input type="hidden" name="queue" value="{{ queue.name }}" />
              <button type="submit" class="link">Delete all</button>
            </form>
          @endif
        </div>
        @if (queue.waiting.length > 0)
          <div class="table-scroll">
            <table class="table">
              <thead><tr><th scope="col">Job</th><th scope="col">Attempts so far</th><th scope="col">Runs</th></tr></thead>
              <tbody>
                @foreach (queue.waiting as job)
                  <tr><td>{{ job.job }}</td><td>{{ job.attempts }}</td><td>{{ job.due }}</td></tr>
                @endforeach
              </tbody>
            </table>
          </div>
          @if (queue.more > 0)
            <p>And {{ queue.more }} more.</p>
          @endif
        @else
          <p>Nothing is waiting.</p>
        @endif
      </section>
    @endforeach

    <section class="panel" aria-labelledby="failed">
      <div class="panel-head">
        <h2 id="failed">Failed <span class="count">{{ failedCount }}</span></h2>
        @if (failedCount > 1)
          <form method="POST" action="/jobs/retry">
            @csrf
            <input type="hidden" name="id" value="all" />
            <button type="submit" class="link">Retry all</button>
          </form>
        @endif
      </div>
      @if (failed.length > 0)
        <div class="table-scroll">
          <table class="table">
            <thead><tr><th scope="col">Job</th><th scope="col">Queue</th><th scope="col">Error</th><th scope="col">Failed</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              @foreach (failed as job)
                <tr>
                  <td>{{ job.job }}</td>
                  <td>{{ job.queue }}</td>
                  <td class="table-error">{{ job.error }}</td>
                  <td>{{ job.when }}</td>
                  <td>
                    <div class="table-actions">
                      <form method="POST" action="/jobs/retry">
                        @csrf
                        <input type="hidden" name="id" value="{{ job.id }}" />
                        <button type="submit" class="link">Retry</button>
                      </form>
                      <form method="POST" action="/jobs/discard" data-confirm="Delete this failed job? It cannot be brought back.">
                        @csrf
                        <input type="hidden" name="id" value="{{ job.id }}" />
                        <button type="submit" class="link">Delete</button>
                      </form>
                    </div>
                  </td>
                </tr>
              @endforeach
            </tbody>
          </table>
        </div>
      @else
        <p>No failed jobs.</p>
      @endif
    </section>

    <section class="panel" aria-labelledby="finished">
      <h2 id="finished">Latest attempts</h2>
      @if (runs.length > 0)
        <div class="table-scroll">
          <table class="table">
            <thead><tr><th scope="col">Job</th><th scope="col">Queue</th><th scope="col">Result</th><th scope="col">Attempt</th><th scope="col">Took</th><th scope="col">Finished</th></tr></thead>
            <tbody>
              @foreach (runs as run)
                <tr>
                  <td>{{ run.job }}</td>
                  <td>{{ run.queue }}</td>
                  <td><span class="result result-{{ run.status }}">{{ run.result }}</span> @if (run.error)<small>{{ run.error }}</small>@endif</td>
                  <td>{{ run.attempt }}</td>
                  <td>{{ run.took }}</td>
                  <td>{{ run.when }}</td>
                </tr>
              @endforeach
            </tbody>
          </table>
        </div>
      @else
        <p>No job has run yet.</p>
      @endif
    </section>
  </div>
  <script>
    const jobs = document.getElementById('jobs')
    let leaving = false
    document.addEventListener('submit', (event) => {
      const question = event.target.dataset.confirm
      if (question && !confirm(question)) event.preventDefault()
      else leaving = true
    })
    // Waits while the page is hidden, a button in it has the focus, or text is selected.
    const busy = () =>
      leaving || document.hidden || jobs.contains(document.activeElement) || !getSelection().isCollapsed
    const heading = (table) => table.closest('section').getAttribute('aria-labelledby')
    const refresh = async () => {
      if (!busy()) {
        try {
          const response = await fetch('/jobs')
          if (response.redirected || response.status === 403) return location.reload()
          const page = new DOMParser().parseFromString(await response.text(), 'text/html')
          const latest = page.getElementById('jobs')
          if (latest && !busy()) {
            const scrolled = new Map(
              [...jobs.querySelectorAll('.table-scroll')].map((table) => [heading(table), table.scrollLeft]),
            )
            jobs.innerHTML = latest.innerHTML
            for (const table of jobs.querySelectorAll('.table-scroll')) {
              table.scrollLeft = scrolled.get(heading(table)) ?? 0
            }
          }
        } catch {
          // The server cannot be reached: try again next time.
        }
      }
      setTimeout(refresh, 3000)
    }
    setTimeout(refresh, 3000)
  </script>
@endsection
`

export const jobsStyles = `
/* Tables and the jobs page */
.stack {
  display: grid;
  gap: 1.25rem;
  margin-top: 2rem;
}

.stack > .notice {
  margin: 0;
}

.panel-head {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  align-items: baseline;
  justify-content: space-between;
}

.count {
  margin-left: 0.25rem;
  color: var(--muted);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.table-scroll {
  margin-top: 0.75rem;
  overflow-x: auto;
}

.table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9375rem;
  font-variant-numeric: tabular-nums;
}

.table th,
.table td {
  padding: 0.625rem 1rem 0.625rem 0;
  border-bottom: 1px solid var(--line);
  text-align: left;
  vertical-align: top;
  white-space: nowrap;
}

.table th {
  color: var(--muted);
  font-weight: 400;
}

.table tr:last-child td {
  border-bottom: 0;
}

.table .table-error,
.table small {
  min-width: 14rem;
  white-space: normal;
  overflow-wrap: anywhere;
}

.table small {
  display: block;
  color: var(--muted);
}

.table-actions {
  display: flex;
  gap: 1rem;
}

.result {
  font-weight: 600;
}

.result-processed {
  color: var(--accent);
}

.result-failed {
  color: var(--danger);
}
`
