/**
 * The `Logger` — the `Illuminate\Log\Logger` / PSR-3 `LoggerInterface` equivalent. A logger owns a
 * channel name, a list of {@link Handler}s, and an injected clock; each level method builds a
 * {@link LogRecord} and fans it out to every handler (which then applies its own threshold).
 *
 * {@link Logger.withContext} mirrors Laravel's `Log::withContext`: it returns a new logger that
 * shares the same handler list but merges a base context into every record. Per-call context wins
 * over shared context on key collisions, matching Monolog's processor semantics.
 */

import { MessageLogged } from './events'

import type { Context } from './context'
import type { MessageLoggedDispatcher } from './events'
import type { Handler, LogContext, LogRecord } from './handler'
import type { LogLevel } from './level'

/** Epoch-millisecond clock — the seam Plinth injects everywhere time is observed. */
export type Clock = () => number

/** Options for a {@link Logger}. Injects the clock so record timestamps are deterministic. */
export interface LoggerOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. */
  now?: Clock
  /** Base context merged into every record (the `withContext` accumulator). Defaults to empty. */
  context?: LogContext
  /**
   * A {@link Context} repository whose **visible** data is merged into every record's context
   * (lowest precedence: shared and per-call context win on collision) — the Laravel
   * `ContextLogProcessor` equivalent. Hidden values never reach a record.
   */
  contextRepository?: Context
  /**
   * Receives a {@link MessageLogged} per emitted record, fired after the handlers ran — the
   * `MessageLogged` event seam. When unset, nothing is constructed or dispatched.
   */
  dispatcher?: MessageLoggedDispatcher
}

/**
 * `Logger` — a single logging channel, the `Illuminate\Log\Logger` equivalent. Wraps a list of
 * {@link Handler}s and exposes the eight PSR-3 level methods plus the generic {@link Logger.log}.
 * Every record is stamped with the injected clock and the channel name, then offered to each
 * handler in registration order.
 */
export class Logger {
  private readonly handlers: Handler[]
  private readonly now: Clock
  private sharedContext: LogContext
  private contextRepository: Context | undefined
  private readonly dispatcher: MessageLoggedDispatcher | undefined

  /**
   * @param channel  The channel name stamped onto every record (e.g. `'single'`, `'stack'`).
   * @param handlers The handlers records are fanned out to. The array is shared, not copied, so a
   *                 {@link Logger.withContext} clone observes later {@link Logger.pushHandler} calls.
   * @param options  Injects the clock (default `Date.now`), the shared base context, an optional
   *                 {@link Context} repository, and an optional {@link MessageLogged} dispatcher.
   */
  constructor(
    public readonly channel: string,
    handlers: Handler[] = [],
    options: LoggerOptions = {},
  ) {
    this.handlers = handlers
    this.now = options.now ?? Date.now
    this.sharedContext = options.context ?? {}
    this.contextRepository = options.contextRepository
    this.dispatcher = options.dispatcher
  }

  /** Append a handler to this logger's fan-out list — the `pushHandler` equivalent. Returns `this`. */
  pushHandler(handler: Handler): this {
    this.handlers.push(handler)
    return this
  }

  /**
   * A snapshot copy of this logger's handlers — the `getHandlers` equivalent. Returned as a fresh
   * array so callers (e.g. {@link LogManager.stack}) can combine handlers without mutating ours.
   */
  getHandlers(): Handler[] {
    return [...this.handlers]
  }

  /**
   * Attach a {@link Context} repository whose visible data rides on every later record — the
   * "push the `ContextLogProcessor` onto the handler" moment in Laravel. Replaces any previously
   * attached repository; the repository itself stays live (later `add`s are observed). Returns `this`.
   */
  attachContext(context: Context): this {
    this.contextRepository = context
    return this
  }

  /**
   * Return a new {@link Logger} that shares this logger's handlers, clock, context repository, and
   * dispatcher but merges `context` into the shared base context — the `Log::withContext`
   * equivalent. The original is untouched; the clone's shared context layers on top of this one
   * (clone keys win on collision).
   */
  withContext(context: LogContext): Logger {
    return new Logger(this.channel, this.handlers, {
      now: this.now,
      context: { ...this.sharedContext, ...context },
      ...(this.contextRepository === undefined
        ? {}
        : { contextRepository: this.contextRepository }),
      ...(this.dispatcher === undefined ? {} : { dispatcher: this.dispatcher }),
    })
  }

  /**
   * Merge `context` into this logger's shared context **in place** and return `this` — the mutating
   * `Illuminate\Log\Logger::withContext` equivalent. Unlike {@link Logger.withContext} (which clones),
   * this affects the logger every later record is emitted from. New keys win on collision.
   */
  shareContext(context: LogContext): this {
    this.sharedContext = { ...this.sharedContext, ...context }
    return this
  }

  /** Drop this logger's shared context, returning `this` — the `Logger::withoutContext` equivalent. */
  flushSharedContext(): this {
    this.sharedContext = {}
    return this
  }

  /**
   * Build a {@link LogRecord} for `level`/`message`/`context` and offer it to every handler — the
   * PSR-3 `log()` equivalent. The attached {@link Context} repository's visible data sits lowest,
   * the shared context layers over it, and per-call `context` wins on any collision; `time` is
   * taken from the injected clock. When a dispatcher is configured, a {@link MessageLogged} event
   * carrying the merged context is fired after the handlers ran (Laravel's `writeLog` ordering).
   */
  log(level: LogLevel, message: string, context: LogContext = {}): void {
    const record: LogRecord = {
      level,
      message,
      context: { ...this.contextRepository?.all(), ...this.sharedContext, ...context },
      channel: this.channel,
      time: this.now(),
    }
    for (const handler of this.handlers) {
      handler.handle(record)
    }
    this.dispatcher?.dispatch(new MessageLogged(level, message, record.context))
  }

  /** Log at `debug` — the chattiest level. The `Log::debug` equivalent. */
  debug(message: string, context?: LogContext): void {
    this.log('debug', message, context)
  }

  /** Log at `info`. The `Log::info` equivalent. */
  info(message: string, context?: LogContext): void {
    this.log('info', message, context)
  }

  /** Log at `notice`. The `Log::notice` equivalent. */
  notice(message: string, context?: LogContext): void {
    this.log('notice', message, context)
  }

  /** Log at `warning`. The `Log::warning` equivalent. */
  warning(message: string, context?: LogContext): void {
    this.log('warning', message, context)
  }

  /** Log at `error`. The `Log::error` equivalent. */
  error(message: string, context?: LogContext): void {
    this.log('error', message, context)
  }

  /** Log at `critical`. The `Log::critical` equivalent. */
  critical(message: string, context?: LogContext): void {
    this.log('critical', message, context)
  }

  /** Log at `alert`. The `Log::alert` equivalent. */
  alert(message: string, context?: LogContext): void {
    this.log('alert', message, context)
  }

  /** Log at `emergency` — the most urgent level. The `Log::emergency` equivalent. */
  emergency(message: string, context?: LogContext): void {
    this.log('emergency', message, context)
  }
}
