/**
 * The `LogManager` — the `Illuminate\Log\LogManager` equivalent. It resolves named channels to
 * {@link Logger}s (creating each on first use and caching it), tracks a default channel, can
 * {@link LogManager.stack} several channels' handlers into one combined logger, and can
 * {@link LogManager.shareContext} a context across every channel.
 *
 * Channels are defined by a registry of factories (`name -> () => Handler[]`), mirroring Laravel's
 * `config/logging.php` `channels` array. The injected clock is forwarded to every logger so all
 * timestamps stay deterministic.
 */

import { Logger } from './logger'

import type { Context } from './context'
import type { MessageLoggedDispatcher } from './events'
import type { Handler, LogContext } from './handler'
import type { Clock, LoggerOptions } from './logger'

/** Builds the handler list for a channel on demand — the `config/logging.php` driver closure. */
export type ChannelFactory = () => Handler[]

/** Options for a {@link LogManager}. Injects the clock and the channel/default configuration. */
export interface LogManagerOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. Forwarded to loggers. */
  now?: Clock
  /** The channel name {@link LogManager.channel} resolves when called with no argument. */
  default?: string
  /** Named channel factories — the `channels` registry. Each builds that channel's handlers. */
  channels?: Record<string, ChannelFactory>
  /**
   * A {@link Context} repository forwarded to every resolved/built/stacked logger, so its visible
   * data rides on every record from every channel — the Laravel `ContextServiceProvider` wiring.
   */
  contextRepository?: Context
  /** A {@link MessageLoggedDispatcher} forwarded to every logger this manager creates. */
  dispatcher?: MessageLoggedDispatcher
}

/**
 * `LogManager` — resolves and caches named logging channels, the `Illuminate\Log\LogManager`
 * equivalent. Application code asks for `channel(name)`; the manager builds it from the registered
 * factory once and reuses the {@link Logger} thereafter.
 */
export class LogManager {
  private readonly now: Clock
  private readonly defaultChannel: string
  private readonly factories = new Map<string, ChannelFactory>()
  private readonly resolved = new Map<string, Logger>()
  private readonly contextRepository: Context | undefined
  private readonly dispatcher: MessageLoggedDispatcher | undefined
  private sharedContext: LogContext = {}

  /**
   * @param options Injects the clock, the default channel name (`'stack'` when omitted), the
   *                channel factory registry, and the optional context repository / dispatcher
   *                forwarded to every logger.
   */
  constructor(options: LogManagerOptions = {}) {
    this.now = options.now ?? Date.now
    this.defaultChannel = options.default ?? 'stack'
    this.contextRepository = options.contextRepository
    this.dispatcher = options.dispatcher
    for (const [name, factory] of Object.entries(options.channels ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the channel {@link LogManager.channel} returns when called with no argument. */
  getDefaultChannel(): string {
    return this.defaultChannel
  }

  /** Register (or replace) a channel factory under `name` — the `Log::extend` equivalent. Returns `this`. */
  extend(name: string, factory: ChannelFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the channel `name` (or the default channel) to a {@link Logger}, building it from its
   * registered factory on first use and caching it — the `Log::channel` equivalent. Throws when no
   * factory is registered for the name.
   */
  channel(name?: string): Logger {
    const resolvedName = name ?? this.defaultChannel
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Log channel [${resolvedName}] is not defined.`)
    }
    const logger = this.tap(new Logger(resolvedName, factory(), this.loggerOptions()))
    this.resolved.set(resolvedName, logger)
    return logger
  }

  /**
   * Build an on-the-fly {@link Logger} named `name` from the given `handlers`, caching it like a
   * configured channel — the `Log::build` equivalent. A later {@link LogManager.channel} for the
   * same name returns this logger.
   */
  build(name: string, handlers: Handler[]): Logger {
    const logger = this.tap(new Logger(name, handlers, this.loggerOptions()))
    this.resolved.set(name, logger)
    return logger
  }

  /**
   * Combine several channels into one {@link Logger} whose handler list is the concatenation of
   * each channel's handlers — the `Log::stack` equivalent. The result is not cached; writing to it
   * fans out to every underlying handler. The combined logger's channel name is `stackName`.
   */
  stack(channels: string[], stackName = 'stack'): Logger {
    const handlers: Handler[] = []
    for (const name of channels) {
      handlers.push(...this.handlersFor(name))
    }
    return this.tap(new Logger(stackName, handlers, this.loggerOptions()))
  }

  /**
   * Merge `context` into the context shared across **every** channel — the
   * `Illuminate\Log\LogManager::shareContext` equivalent. Applies to already-resolved loggers and to
   * any channel resolved later, so a request id set once rides on every line. Returns `this`.
   */
  shareContext(context: LogContext): this {
    this.sharedContext = { ...this.sharedContext, ...context }
    for (const logger of this.resolved.values()) {
      logger.shareContext(context)
    }
    return this
  }

  /** The context shared across all channels — a snapshot copy. The `sharedContext()` equivalent. */
  sharedChannelContext(): LogContext {
    return { ...this.sharedContext }
  }

  /**
   * Drop the context shared across all channels, flushing it from every resolved logger too — the
   * `LogManager::flushSharedContext` equivalent. Returns `this`.
   */
  flushSharedContext(): this {
    this.sharedContext = {}
    for (const logger of this.resolved.values()) {
      logger.flushSharedContext()
    }
    return this
  }

  /** The {@link LoggerOptions} every logger this manager creates is constructed with. */
  private loggerOptions(): LoggerOptions {
    return {
      now: this.now,
      ...(this.contextRepository === undefined
        ? {}
        : { contextRepository: this.contextRepository }),
      ...(this.dispatcher === undefined ? {} : { dispatcher: this.dispatcher }),
    }
  }

  /** Stamp a freshly built logger with the manager's shared context, if any. */
  private tap(logger: Logger): Logger {
    if (Object.keys(this.sharedContext).length > 0) {
      logger.shareContext(this.sharedContext)
    }
    return logger
  }

  /** Resolve a channel's handler list, reusing the cached {@link Logger}'s handlers when present. */
  private handlersFor(name: string): Handler[] {
    return this.channel(name).getHandlers()
  }
}
