/**
 * @plinthjs/logging.
 *
 * A PSR-3 {@link LogLevel} ladder with a numeric severity map, a {@link Handler} contract with the
 * in-memory {@link ArrayHandler} (the test double), {@link ConsoleHandler} (writes formatted lines
 * through an injected sink), {@link SingleFileHandler} / {@link DailyFileHandler} (append to a file or
 * a date-rotated file), and {@link StackHandler} (fans a record out to several handlers), the
 * {@link LineFormatter} / {@link JsonFormatter} renderers, the per-channel {@link Logger} with all
 * eight level methods plus `withContext` / `shareContext`, and the {@link LogManager} that resolves
 * named channels, `stack`s them, and shares context across them. The {@link Context} repository
 * carries visible + hidden data - attach it to a logger/manager and
 * the visible compartment rides on every record, with `dehydrate`/`hydrate` for queue propagation -
 * and an optional dispatcher seam fires a {@link MessageLogged} event per record.
 *
 * Everything that observes time takes an injected `now` clock, so record timestamps are
 * deterministic in tests - nothing here reads the wall clock or `console` by surprise.
 */

import { ArrayHandler, ConsoleHandler } from './handler'
import { Logger } from './logger'

import type { ConsoleHandlerOptions } from './handler'
import type { LoggerOptions } from './logger'

/** The Plinth version this build of `logging` ships with. */
export const VERSION = '0.1.0'

/**
 * Convenience: a {@link Logger} on `channel` whose sole handler is an {@link ArrayHandler}, returned
 * alongside that handler so tests can assert on its `records`. The quick-start for in-memory logging.
 */
export function arrayLogger(
  channel = 'array',
  options: LoggerOptions = {},
): { logger: Logger; handler: ArrayHandler } {
  const handler = new ArrayHandler()
  const logger = new Logger(channel, [handler], options)
  return { logger, handler }
}

/**
 * Convenience: a {@link Logger} on `channel` that writes formatted lines through the given sink (or
 * `console.log`). The `Log::channel('single')`-to-stdout quick-start.
 */
export function consoleLogger(
  channel = 'console',
  options: LoggerOptions & ConsoleHandlerOptions = {},
): Logger {
  const handlerOptions: ConsoleHandlerOptions = {
    ...(options.sink === undefined ? {} : { sink: options.sink }),
    ...(options.formatter === undefined ? {} : { formatter: options.formatter }),
  }
  const loggerOptions: LoggerOptions = {
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.context === undefined ? {} : { context: options.context }),
    ...(options.contextRepository === undefined
      ? {}
      : { contextRepository: options.contextRepository }),
    ...(options.dispatcher === undefined ? {} : { dispatcher: options.dispatcher }),
  }
  return new Logger(channel, [new ConsoleHandler('debug', handlerOptions)], loggerOptions)
}

export {
  type FromConfigOptions,
  handlersFromConfig,
  loggerFromConfig,
  type LoggingConfig,
} from './config'
export { Context, type DehydratedContext } from './context'
export { MessageLogged, type MessageLoggedDispatcher } from './events'
export {
  AbstractHandler,
  ArrayHandler,
  ConsoleHandler,
  type ConsoleHandlerOptions,
  DailyFileHandler,
  type DailyFileHandlerOptions,
  type Formatter,
  type Handler,
  JsonFormatter,
  LineFormatter,
  type LogContext,
  type LogRecord,
  type Sink,
  SingleFileHandler,
  type SingleFileHandlerOptions,
  StackHandler,
} from './handler'
export {
  isLogLevel,
  LEVEL_SEVERITY,
  LOG_LEVELS,
  type LogLevel,
  meetsThreshold,
  severityOf,
} from './level'
export { type Clock, Logger, type LoggerOptions } from './logger'
export { type ChannelFactory, LogManager, type LogManagerOptions } from './manager'
