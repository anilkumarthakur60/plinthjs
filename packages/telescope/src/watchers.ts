/**
 * Watchers and entry builders — the Laravel Telescope `Watchers\*Watcher` equivalents, headless.
 *
 * In Laravel, a watcher subscribes to a framework event (a request handled, a query run, an
 * exception reported) and translates it into a Telescope entry. Plinth is a library, so wiring a
 * watcher to a live framework signal is the **application's** job — here we provide the two halves a
 * watcher is built from:
 *
 * 1. **Entry builders** — pure functions ({@link requestEntry}, {@link queryEntry}, …) that turn a
 *    domain input into an {@link EntryDraft}: the `type`, `content`, and `tags` of the entry to
 *    record. They hold no state, perform no I/O, and never touch the clock — given the same input
 *    they produce the same draft, so they are trivially testable.
 * 2. **A {@link Watcher} contract + {@link registerWatcher} hook** — a tiny seam an application uses
 *    to register its own watchers (each of which observes some signal and calls the recorder).
 *
 * To record, hand a draft to {@link Telescope.record} (or use the recorder's typed `record*`
 * helpers, which call the matching builder for you).
 */

import type { EntryType } from './entry'

/**
 * The `content` + `tags` half of an {@link Entry} — everything an entry builder can determine from
 * its domain input, before the recorder stamps the `id`, `batchId`, and `createdAt`. The Laravel
 * Telescope `IncomingEntry` payload (sans batch/timestamp) equivalent.
 */
export interface EntryDraft {
  /** The kind of observation this draft describes. */
  readonly type: EntryType
  /** Free-form details of the observation. */
  readonly content: Record<string, unknown>
  /** Searchable tags to attach to the entry. */
  readonly tags: string[]
}

/**
 * An application-supplied watcher — the Laravel Telescope `Watchers\Watcher` equivalent. A watcher
 * observes some framework signal and records entries in response; {@link register} is its one-time
 * wiring hook, handed whatever the application uses to subscribe (an event dispatcher, the recorder,
 * a router, …). Plinth ships no concrete watchers because the signals to subscribe to live in the
 * host application, not this package.
 *
 * @typeParam TContext The wiring context passed to {@link register} — for example an event
 * dispatcher the watcher subscribes to. Defaults to `unknown` so any context type satisfies it.
 */
export interface Watcher<TContext = unknown> {
  /** A stable, human-readable name for the watcher (used in diagnostics). */
  readonly name: string
  /** Wire the watcher up to its signal source. Called once by {@link registerWatcher}. */
  register(context: TContext): void
}

/**
 * Register a `watcher` against a wiring `context`, invoking its {@link Watcher.register} hook and
 * returning the watcher for chaining. The Laravel Telescope `Telescope::$watchers` registration
 * equivalent — a thin, explicit seam so applications opt watchers in one by one.
 */
export function registerWatcher<TContext>(
  watcher: Watcher<TContext>,
  context: TContext,
): Watcher<TContext> {
  watcher.register(context)
  return watcher
}

// --- entry builders -------------------------------------------------------------------------------

/** A minimal view of an incoming HTTP request — the input to {@link requestEntry}. */
export interface RequestInput {
  /** The HTTP method (`GET`, `POST`, …). */
  readonly method: string
  /** The request path or URI. */
  readonly uri: string
  /** The HTTP status code of the response, when known. */
  readonly status?: number
  /** How long handling the request took, in milliseconds, when measured. */
  readonly durationMs?: number
  /** Selected request/response headers, when captured. */
  readonly headers?: Record<string, string>
  /** The (sanitised) request payload, when captured. */
  readonly payload?: Record<string, unknown>
}

/**
 * Build a `request` entry draft from a handled HTTP request — the Laravel Telescope
 * `RequestWatcher` equivalent. Tags the entry with its method and status (when known) so requests
 * can be filtered by either.
 */
export function requestEntry(request: RequestInput): EntryDraft {
  const tags = [`method:${request.method}`]
  if (request.status !== undefined) tags.push(`status:${request.status}`)
  return {
    type: 'request',
    content: {
      method: request.method,
      uri: request.uri,
      status: request.status ?? null,
      durationMs: request.durationMs ?? null,
      headers: request.headers ?? {},
      payload: request.payload ?? {},
    },
    tags,
  }
}

/**
 * Build a `query` entry draft from an executed database query — the Laravel Telescope `QueryWatcher`
 * equivalent. The elapsed `timeMs` is recorded for slow-query analysis; when it exceeds `slowMs`
 * (default 100ms) the entry is tagged `slow` so slow queries can be filtered out.
 *
 * @param slowMs Threshold, in milliseconds, at or above which the query is tagged `slow`. Defaults
 *              to `100` (Laravel Telescope's default slow-query threshold).
 */
export function queryEntry(
  sql: string,
  bindings: unknown[],
  timeMs: number,
  slowMs = 100,
): EntryDraft {
  const slow = timeMs >= slowMs
  return {
    type: 'query',
    content: { sql, bindings, timeMs, slow },
    tags: slow ? ['slow'] : [],
  }
}

/**
 * Build an `exception` entry draft from a thrown error — the Laravel Telescope `ExceptionWatcher`
 * equivalent. Captures the error class, message, and stack, and tags the entry with the class name
 * so failures of one kind can be grouped.
 */
export function exceptionEntry(error: Error): EntryDraft {
  const name = error.name
  return {
    type: 'exception',
    content: {
      class: name,
      message: error.message,
      stack: error.stack ?? null,
    },
    tags: [name],
  }
}

/**
 * Build an `event` entry draft from a dispatched event — the Laravel Telescope `EventWatcher`
 * equivalent. Records the event name and its payload, tagging the entry with the name so all
 * dispatches of one event can be filtered.
 */
export function eventEntry(name: string, payload?: unknown): EntryDraft {
  return {
    type: 'event',
    content: { name, payload: payload ?? null },
    tags: [name],
  }
}

/**
 * Build a `cache` entry draft from a cache operation — the Laravel Telescope `CacheWatcher`
 * equivalent. `action` is the operation (`hit`, `miss`, `set`, `forget`, …); the entry is tagged
 * with both the action and the affected key.
 */
export function cacheEntry(action: string, key: string, value?: unknown): EntryDraft {
  return {
    type: 'cache',
    content: { action, key, value: value ?? null },
    tags: [`action:${action}`, `key:${key}`],
  }
}

/** A minimal view of a queued/processed job — the input to {@link jobEntry}. */
export interface JobInput {
  /** The job class/name. */
  readonly name: string
  /** The queue connection the job ran on, when known. */
  readonly connection?: string
  /** The queue the job ran on, when known. */
  readonly queue?: string
  /** The job's status (`processed`, `failed`, `released`, …), when known. */
  readonly status?: string
}

/**
 * Build a `job` entry draft from a queued job — the Laravel Telescope `JobWatcher` equivalent. Tags
 * the entry with the job name, and with its status and queue when those are known.
 */
export function jobEntry(job: JobInput): EntryDraft {
  const tags = [job.name]
  if (job.status !== undefined) tags.push(`status:${job.status}`)
  if (job.queue !== undefined) tags.push(`queue:${job.queue}`)
  return {
    type: 'job',
    content: {
      name: job.name,
      connection: job.connection ?? null,
      queue: job.queue ?? null,
      status: job.status ?? null,
    },
    tags,
  }
}

/** A minimal view of a sent mail message — the input to {@link mailEntry}. */
export interface MailInput {
  /** The recipient address(es). */
  readonly to: string | string[]
  /** The message subject, when set. */
  readonly subject?: string
  /** The mailable class/name, when known. */
  readonly mailable?: string
}

/**
 * Build a `mail` entry draft from a sent message — the Laravel Telescope `MailWatcher` equivalent.
 * Tags the entry with each recipient address so mail to a given address can be filtered.
 */
export function mailEntry(mail: MailInput): EntryDraft {
  const recipients = Array.isArray(mail.to) ? mail.to : [mail.to]
  return {
    type: 'mail',
    content: {
      to: recipients,
      subject: mail.subject ?? null,
      mailable: mail.mailable ?? null,
    },
    tags: recipients.map((address) => `to:${address}`),
  }
}

/**
 * Build a `log` entry draft from a written log record — the Laravel Telescope `LogWatcher`
 * equivalent. `level` is the PSR-3 severity (`debug`…`emergency`); the entry is tagged with the
 * level so records of one severity can be filtered.
 */
export function logEntry(
  level: string,
  message: string,
  context?: Record<string, unknown>,
): EntryDraft {
  return {
    type: 'log',
    content: { level, message, context: context ?? {} },
    tags: [`level:${level}`],
  }
}
