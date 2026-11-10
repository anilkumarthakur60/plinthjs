/**
 * Log events — the `Illuminate\Log\Events\MessageLogged` equivalent and the dispatcher seam a
 * {@link import('./logger').Logger} fires it through. The seam is a single-method interface so any
 * event bus (Plinth's `@plinthjs/events` dispatcher, a test spy, …) can subscribe without this
 * package depending on one; when no dispatcher is configured nothing is constructed or called.
 */

import type { LogContext } from './handler'
import type { LogLevel } from './level'

/**
 * `MessageLogged` — fired once per emitted record after the handlers have run, the
 * `Illuminate\Log\Events\MessageLogged` equivalent. Carries the record's level, message, and the
 * fully merged context (shared + repository + per-call) the handlers saw.
 */
export class MessageLogged {
  /**
   * @param level   The record's severity.
   * @param message The record's message.
   * @param context The record's merged context.
   */
  constructor(
    public readonly level: LogLevel,
    public readonly message: string,
    public readonly context: LogContext = {},
  ) {}
}

/**
 * Receives every {@link MessageLogged} a logger fires — the `Dispatcher::dispatch` seam.
 * Implement with an event bus, or a plain `{ dispatch: (e) => ... }` spy in tests.
 */
export interface MessageLoggedDispatcher {
  /** Handle one fired event. */
  dispatch(event: MessageLogged): void
}
