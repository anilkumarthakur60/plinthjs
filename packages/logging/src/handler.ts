/**
 * Handlers and the {@link LogRecord} they consume — the `Monolog\Handler` layer Laravel's logging
 * sits on. A {@link Logger} builds a record per call and fans it out to its handlers; each handler
 * has a `level` threshold and only acts on records at/above it (the Monolog `bubble`/level model).
 *
 * Two handlers ship here: {@link ArrayHandler} captures records in memory for assertions (the test
 * double), and {@link ConsoleHandler} writes a formatted line through an injected `sink` so output
 * is deterministic and the wall clock / `console` are never touched by surprise.
 */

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
