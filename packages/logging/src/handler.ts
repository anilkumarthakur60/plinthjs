/**
 * Handlers and the {@link LogRecord} they consume — the `Monolog\Handler` layer Laravel's logging
 * sits on. A {@link Logger} builds a record per call and fans it out to its handlers; each handler
 * has a `level` threshold and only acts on records at/above it (the Monolog `bubble`/level model).
 *
 * Two handlers ship here: {@link ArrayHandler} captures records in memory for assertions (the test
 * double), and {@link ConsoleHandler} writes a formatted line through an injected `sink` so output
 * is deterministic and the wall clock / `console` are never touched by surprise.
 */

import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import nodePath from 'node:path'

import { meetsThreshold } from './level'

import type { LogLevel } from './level'

/**
 * Free-form structured context attached to a log line — the array passed as Monolog's second
 * argument (`Log::info('msg', ['user' => 1])`). Keys are arbitrary; values are anything serialisable.
 */
export type LogContext = Record<string, unknown>

/**
 * One emitted log entry — the `Monolog\LogRecord` equivalent. Immutable from a handler's view: the
 * {@link Logger} stamps `time` from its injected clock and merges any shared context into `context`
 * before handing the record over.
 */
export interface LogRecord {
  /** Severity of the entry. */
  level: LogLevel
  /** The human-readable message. */
  message: string
  /** Structured context merged from shared + per-call context. */
  context: LogContext
  /** The channel name that produced the record (the {@link Logger}'s channel). */
  channel: string
  /** Epoch-millisecond instant the record was created, from the logger's injected clock. */
  time: number
}

/**
 * The handler contract — the `Monolog\Handler\HandlerInterface` equivalent. A handler advertises a
 * minimum {@link Handler.level} and {@link Handler.handle}s records that meet it. {@link Handler.isHandling}
 * is the threshold check; the default implementations call it before doing any work.
 */
export interface Handler {
  /** The minimum severity this handler acts on; records below it are ignored. */
  readonly level: LogLevel
  /** Whether this handler would act on a record of `level` — the `isHandling` equivalent. */
  isHandling(level: LogLevel): boolean
  /** Consume a record (write/store/forward it). Called only for records at/above {@link Handler.level}. */
  handle(record: LogRecord): void
}

/**
 * Shared base that implements the {@link Handler.level} threshold once. Subclasses implement
 * {@link AbstractHandler.write}; {@link AbstractHandler.handle} short-circuits below-threshold
 * records — the `Monolog\Handler\AbstractHandler` equivalent.
 */
export abstract class AbstractHandler implements Handler {
  /**
   * @param level The minimum severity to handle. Defaults to `debug` (handle everything).
   */
  constructor(public readonly level: LogLevel = 'debug') {}

  /** {@inheritDoc Handler.isHandling} */
  isHandling(level: LogLevel): boolean {
    return meetsThreshold(level, this.level)
  }

  /** {@inheritDoc Handler.handle} */
  handle(record: LogRecord): void {
    if (!this.isHandling(record.level)) return
    this.write(record)
  }

  /** Do the actual work for an in-threshold record. Implemented by subclasses. */
  protected abstract write(record: LogRecord): void
}

/**
 * `ArrayHandler` — captures every handled record into a public {@link ArrayHandler.records} array.
 * The in-memory test double (akin to Monolog's `TestHandler`): assert on what was logged without
 * any I/O. Call {@link ArrayHandler.clear} to reset between assertions.
 */
export class ArrayHandler extends AbstractHandler {
  /** Records handled so far, in emission order — assert against this in tests. */
  public readonly records: LogRecord[] = []

  /** {@inheritDoc AbstractHandler.write} */
  protected override write(record: LogRecord): void {
    this.records.push(record)
  }

  /** Drop every captured record — reset between assertions. */
  clear(): void {
    this.records.length = 0
  }
}

/**
 * Turns a {@link LogRecord} into a single text line — the `Monolog\Formatter\LineFormatter`
 * equivalent. Implementations must be pure (no clock/IO) so output is deterministic.
 */
export interface Formatter {
  /** Render a record to a one-line string. */
  format(record: LogRecord): string
}

/**
 * `LineFormatter` — a simple, deterministic one-line renderer modelled on Monolog's
 * `LineFormatter`. Produces `[<iso-time>] <channel>.<LEVEL>: <message> <context-json>`, omitting
 * the trailing context when it is empty.
 */
export class LineFormatter implements Formatter {
  /** {@inheritDoc Formatter.format} */
  format(record: LogRecord): string {
    const time = new Date(record.time).toISOString()
    const level = record.level.toUpperCase()
    const head = `[${time}] ${record.channel}.${level}: ${record.message}`
    const keys = Object.keys(record.context)
    if (keys.length === 0) return head
    return `${head} ${JSON.stringify(record.context)}`
  }
}

/**
 * `JsonFormatter` — serialises a {@link LogRecord} to a single-line JSON string, the
 * `Monolog\Formatter\JsonFormatter` equivalent. The object carries every record field
 * (`level`, `message`, `context`, `channel`) plus an ISO-8601 `datetime` derived from `time`, so a
 * line is self-describing and machine-parseable. Pure (no clock/IO) for deterministic output.
 */
export class JsonFormatter implements Formatter {
  /** {@inheritDoc Formatter.format} */
  format(record: LogRecord): string {
    return JSON.stringify({
      level: record.level,
      message: record.message,
      context: record.context,
      channel: record.channel,
      datetime: new Date(record.time).toISOString(),
    })
  }
}

/** Where a {@link ConsoleHandler} writes its formatted lines. Injected so tests capture output. */
export type Sink = (line: string) => void

/** Options for a {@link ConsoleHandler} — injects the {@link Sink} and {@link Formatter}. */
export interface ConsoleHandlerOptions {
  /** Where to write each formatted line. Defaults to `(line) => console.log(line)`. */
  sink?: Sink
  /** How to render records. Defaults to a {@link LineFormatter}. */
  formatter?: Formatter
}

/**
 * `ConsoleHandler` — formats records with a {@link Formatter} and writes each line to an injected
 * {@link Sink} (default `console.log`). The `Monolog\Handler\StreamHandler` to stdout equivalent;
 * injecting the sink keeps output deterministic and test-capturable.
 */
export class ConsoleHandler extends AbstractHandler {
  private readonly sink: Sink
  private readonly formatter: Formatter

  /**
   * @param level   The minimum severity to write. Defaults to `debug`.
   * @param options Injects the sink (default `console.log`) and formatter (default {@link LineFormatter}).
   */
  constructor(level: LogLevel = 'debug', options: ConsoleHandlerOptions = {}) {
    super(level)
    this.sink =
      options.sink ??
      ((line: string) => {
        console.log(line)
      })
    this.formatter = options.formatter ?? new LineFormatter()
  }

  /** {@inheritDoc AbstractHandler.write} */
  protected override write(record: LogRecord): void {
    this.sink(this.formatter.format(record))
  }
}

/**
 * `StackHandler` — fans every record out to a list of underlying {@link Handler}s, the Laravel
 * `stack` log driver (and Monolog's "group handler") equivalent. Each child applies its own
 * threshold, so a stack of a debug {@link ConsoleHandler} and an error-only one writes everything to
 * the console but only errors to the second sink. The stack itself handles at `debug` (it never
 * filters) and simply forwards in registration order.
 */
export class StackHandler extends AbstractHandler {
  private readonly handlers: Handler[]

  /**
   * @param handlers The underlying handlers each record is forwarded to, in order. The array is
   *                 copied, so later {@link StackHandler.pushHandler} calls don't leak back to it.
   */
  constructor(handlers: Handler[] = []) {
    super('debug')
    this.handlers = [...handlers]
  }

  /** Append a handler to the fan-out list — the `pushHandler` equivalent. Returns `this`. */
  pushHandler(handler: Handler): this {
    this.handlers.push(handler)
    return this
  }

  /** A snapshot copy of the underlying handlers — the `getHandlers` equivalent. */
  getHandlers(): Handler[] {
    return [...this.handlers]
  }

  /** {@inheritDoc AbstractHandler.write} */
  protected override write(record: LogRecord): void {
    for (const handler of this.handlers) {
      handler.handle(record)
    }
  }
}

/** Render a record's {@link LogRecord.time} as a `YYYY-MM-DD` UTC date stamp for daily file names. */
function dateStamp(time: number): string {
  return new Date(time).toISOString().slice(0, 10)
}

/** Sort a fresh array of strings ascending in place — wraps the one ES2022 `.sort()` exception. */
function sortedAscending(names: string[]): string[] {
  // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; `names` is a fresh array from filter()
  return names.sort()
}

/** Options for a {@link SingleFileHandler} — picks the {@link Formatter} that renders each line. */
export interface SingleFileHandlerOptions {
  /** How to render records. Defaults to a {@link LineFormatter}. */
  formatter?: Formatter
}

/**
 * `SingleFileHandler` — appends each formatted record (plus a newline) to one file, the Laravel
 * `single` log driver / `Monolog\Handler\StreamHandler`-to-a-path equivalent. The parent directory
 * is created lazily on first write (`mkdir -p`). Writes are synchronous (`appendFileSync`) so lines
 * land in emission order without await sequencing, matching the synchronous {@link Handler.handle}
 * contract. Records below {@link SingleFileHandler.level} are skipped like any handler.
 */
export class SingleFileHandler extends AbstractHandler {
  private readonly formatter: Formatter
  private dirReady = false

  /**
   * @param path    The file every formatted line is appended to (e.g. `storage/logs/app.log`).
   * @param level   The minimum severity to write. Defaults to `debug`.
   * @param options Injects the formatter (default {@link LineFormatter}).
   */
  constructor(
    public readonly path: string,
    level: LogLevel = 'debug',
    options: SingleFileHandlerOptions = {},
  ) {
    super(level)
    this.formatter = options.formatter ?? new LineFormatter()
  }

  /** {@inheritDoc AbstractHandler.write} */
  protected override write(record: LogRecord): void {
    if (!this.dirReady) {
      mkdirSync(nodePath.dirname(this.path), { recursive: true })
      this.dirReady = true
    }
    appendFileSync(this.path, `${this.formatter.format(record)}\n`)
  }
}

/** Options for a {@link DailyFileHandler} — formatter, file extension, and retention windows. */
export interface DailyFileHandlerOptions {
  /** How to render records. Defaults to a {@link LineFormatter}. */
  formatter?: Formatter
  /** Extension appended after the date stamp (leading dot included). Defaults to `.log`. */
  extension?: string
  /** Keep only this many most-recent dated files; older ones are pruned. `0`/omitted disables it. */
  maxFiles?: number
  /**
   * Prune dated files older than this many days (relative to the record being written, so the
   * cutoff follows an injected clock) — the Laravel `daily` driver's `days` option. A file is
   * removed when its date stamp is strictly before `record date - days`. `0`/omitted disables it.
   */
  days?: number
}

/** The `YYYY-MM-DD` stamp a dated file name must carry between the basename and the extension. */
const DATE_STAMP_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** Milliseconds in one UTC day, for converting a `days` retention window into a cutoff stamp. */
const DAY_MS = 86_400_000

/**
 * `DailyFileHandler` — appends each formatted record to a date-suffixed file derived from the
 * record's own timestamp (`<basename>-YYYY-MM-DD<ext>`, e.g. `app-2026-06-08.log`), the Laravel
 * `daily` log driver / `Monolog\Handler\RotatingFileHandler` equivalent. The date comes from the
 * record so rotation is deterministic under an injected clock. Two optional retention windows
 * prune after each write: {@link DailyFileHandlerOptions.maxFiles} keeps only the newest N dated
 * files, and {@link DailyFileHandlerOptions.days} removes files older than N days relative to the
 * record's date (Laravel's `daily.days`). Pruning is best-effort: filesystem errors are swallowed.
 * Writes are synchronous, matching the {@link Handler.handle} contract.
 */
export class DailyFileHandler extends AbstractHandler {
  private readonly formatter: Formatter
  private readonly extension: string
  private readonly maxFiles: number
  private readonly days: number
  private dirReady = false

  /**
   * @param directory The directory dated files are written into (e.g. `storage/logs`).
   * @param basename  The file-name prefix before the date stamp (e.g. `app` → `app-2026-06-08.log`).
   * @param level     The minimum severity to write. Defaults to `debug`.
   * @param options   Injects the formatter, the extension (default `.log`), and the retention windows.
   */
  constructor(
    public readonly directory: string,
    public readonly basename: string,
    level: LogLevel = 'debug',
    options: DailyFileHandlerOptions = {},
  ) {
    super(level)
    this.formatter = options.formatter ?? new LineFormatter()
    this.extension = options.extension ?? '.log'
    this.maxFiles = options.maxFiles ?? 0
    this.days = options.days ?? 0
  }

  /** The dated file a record of `time` is written to — the `<basename>-YYYY-MM-DD<ext>` path. */
  fileFor(time: number): string {
    return nodePath.join(this.directory, `${this.basename}-${dateStamp(time)}${this.extension}`)
  }

  /** {@inheritDoc AbstractHandler.write} */
  protected override write(record: LogRecord): void {
    if (!this.dirReady) {
      mkdirSync(this.directory, { recursive: true })
      this.dirReady = true
    }
    appendFileSync(this.fileFor(record.time), `${this.formatter.format(record)}\n`)
    if (this.maxFiles > 0 || this.days > 0) this.prune(record.time)
  }

  /**
   * Apply both retention windows (best-effort): drop all but the newest
   * {@link DailyFileHandler.maxFiles} dated files, and drop files dated more than
   * {@link DailyFileHandlerOptions.days} days before `time` (the record just written).
   */
  private prune(time: number): void {
    const prefix = `${this.basename}-`
    let dated: string[]
    try {
      dated = sortedAscending(
        readdirSync(this.directory).filter(
          (name) => name.startsWith(prefix) && name.endsWith(this.extension),
        ),
      )
    } catch {
      return
    }

    const doomed = new Set<string>()
    if (this.maxFiles > 0) {
      for (const name of dated.slice(0, Math.max(0, dated.length - this.maxFiles))) {
        doomed.add(name)
      }
    }
    if (this.days > 0) {
      // Lexicographic comparison of YYYY-MM-DD stamps is chronological comparison.
      const cutoff = dateStamp(time - this.days * DAY_MS)
      for (const name of dated) {
        const stamp = name.slice(prefix.length, name.length - this.extension.length)
        if (DATE_STAMP_PATTERN.test(stamp) && stamp < cutoff) doomed.add(name)
      }
    }

    for (const name of doomed) {
      try {
        unlinkSync(nodePath.join(this.directory, name))
      } catch {
        // Best-effort retention: ignore a file that vanished or can't be removed.
      }
    }
  }
}
