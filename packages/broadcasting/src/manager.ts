/**
 * The channel-authorization registry, the driver-resolving manager, and the `broadcast()`
 * orchestration - plus its channel routes.
 *
 * {@link ChannelRegistry} holds the `Broadcast::channel($pattern, $callback)` routes: a pattern with
 * `{param}` placeholders and an authorization callback. {@link ChannelRegistry.authorize} matches a
 * concrete channel name against those patterns, extracts the params, and runs the callback - a truthy
 * result authorizes (an object becomes presence-member data). {@link BroadcastManager} resolves named
 * broadcaster drivers (`log` / `null` / `array`, plus {@link BroadcastManager.extend}) with a
 * default, and {@link broadcast} drives an event end to end: resolve channels, name, payload, publish.
 */

import {
  BroadcastFake,
  eventChannels,
  eventName,
  eventPayload,
  isShouldBroadcastNow,
  LogBroadcaster,
  NullBroadcaster,
} from './broadcaster'

import type { Broadcaster, BroadcastSink, ShouldBroadcast } from './broadcaster'

/** The user a channel-authorization callback authorizes - opaque to the registry, supplied by callers. */
export type Authenticatable = unknown

/** The params extracted from a channel pattern's `{placeholder}` segments, keyed by placeholder name. */
export type ChannelParameters = Record<string, string>

/**
 * A channel-authorization callback - the closure passed to `Broadcast::channel`. Receives the `user`
 * and the params extracted from the matched pattern. Return a falsy value (`false`/`null`/`undefined`)
 * to deny, a truthy non-object (`true`) to authorize a private channel, or an object to authorize a
 * presence channel and use that object as the member's presence data.
 */
export type ChannelAuthCallback = (
  user: Authenticatable,
  parameters: ChannelParameters,
) => boolean | Record<string, unknown> | null | undefined

/** The result of {@link ChannelRegistry.authorize}: presence data, `true`, or `null` when denied. */
export type AuthorizationResult = boolean | Record<string, unknown> | null

/** A compiled channel route - the pattern, its placeholder names, a matcher, and the callback. */
interface ChannelRoute {
  readonly pattern: string
  readonly parameterNames: string[]
  readonly regex: RegExp
  readonly callback: ChannelAuthCallback
}

/** Whether `value` is a plain record (used to detect presence-member data from an auth callback). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Compile a channel pattern with `{param}` placeholders into a matcher plus the ordered placeholder
 * names - e.g. `orders.{orderId}` matches `orders.42`, capturing `{ orderId: '42' }`. Each `{param}`
 * captures one segment (no dots); other characters match literally. Mirrors the usual channel-route
 * placeholder matching.
 */
function compilePattern(pattern: string): { parameterNames: string[]; regex: RegExp } {
  const parameterNames: string[] = []
  // Escape regex metacharacters, then turn each `\{param\}` back into a named-segment capture.
  const escaped = pattern.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`)
  const source = escaped.replaceAll(/\\\{(\w+)\\\}/g, (_match, name: string) => {
    parameterNames.push(name)
    return '([^.]+)'
  })
  return { parameterNames, regex: new RegExp(`^${source}$`) }
}

/** Strip the `private-` / `presence-` visibility prefix from a wire channel name for matching. */
function stripPrefix(channelName: string): string {
  if (channelName.startsWith('private-')) return channelName.slice('private-'.length)
  if (channelName.startsWith('presence-')) return channelName.slice('presence-'.length)
  return channelName
}

/**
 * `ChannelRegistry` - the channel-authorization routing table, the `Broadcast::channel` routes
 * equivalent. Register a pattern + callback with {@link ChannelRegistry.channel}, then resolve a
 * subscription request with {@link ChannelRegistry.authorize}.
 */
export class ChannelRegistry {
  private readonly routes: ChannelRoute[] = []

  /**
   * Register an authorization `callback` for the channel `pattern` - the `Broadcast::channel`
   * equivalent. `{param}` placeholders in the pattern are captured and passed to the callback.
   * Patterns match against the visibility-prefix-free channel name. Returns `this` for chaining.
   */
  channel(pattern: string, callback: ChannelAuthCallback): this {
    const { parameterNames, regex } = compilePattern(pattern)
    this.routes.push({ pattern, parameterNames, regex, callback })
    return this
  }

  /**
   * Authorize `user` for the channel named `channelName` - the `Broadcast::auth` resolution
   * equivalent. Finds the first registered pattern that matches (ignoring the `private-`/`presence-`
   * prefix), extracts its params, and runs the callback: returns the callback's object as presence
   * data, `true` for a plain authorization, or `null` when no pattern matched or the callback denied.
   */
  authorize(channelName: string, user: Authenticatable): AuthorizationResult {
    const name = stripPrefix(channelName)
    for (const route of this.routes) {
      const match = route.regex.exec(name)
      if (match === null) continue
      const parameters: ChannelParameters = {}
      for (const [index, parameterName] of route.parameterNames.entries()) {
        parameters[parameterName] = match[index + 1]!
      }
      const result = route.callback(user, parameters)
      if (result === false || result === null || result === undefined) return null
      if (isRecord(result)) return result
      return true
    }
    return null
  }

  /** Whether a registered pattern matches `channelName` (prefix-insensitive). The route-exists check. */
  has(channelName: string): boolean {
    const name = stripPrefix(channelName)
    return this.routes.some((route) => route.regex.test(name))
  }
}

/** Builds a {@link Broadcaster} for a named driver on demand - the `config/broadcasting.php` closure. */
export type BroadcasterFactory = () => Broadcaster

/**
 * Options for a {@link BroadcastManager}. Injects the default driver, the `log` driver's sink, and
 * any extra driver factories registered alongside the built-in `log` / `null` / `array` drivers.
 */
export interface BroadcastManagerOptions {
  /** The driver name {@link BroadcastManager.driver} resolves when called with no argument. */
  default?: string
  /** Sink the built-in `log` driver writes through; required only if that driver is resolved. */
  logSink?: BroadcastSink
  /** Named driver factories registered up front, alongside the built-in `log`/`null`/`array`. */
  drivers?: Record<string, BroadcasterFactory>
  /**
   * Where {@link BroadcastManager.broadcast} hands events that are not marked with `broadcastNow`.
   * Omit it to broadcast everything inline.
   */
  queue?: BroadcastQueue
}

/**
 * A unit of deferred broadcasting handed to a {@link BroadcastQueue}. Calling `handle()` performs the
 * broadcast.
 */
export interface BroadcastJob {
  /** The wire event name, for inspection by the queue. */
  readonly event: string
  /** Publish the event through the broadcaster it was queued for. */
  handle(): Promise<void>
}

/**
 * The queue seam events are pushed onto instead of being broadcast inline - one method, so a real
 * queue driver (wrap `handle()` in a job), an in-memory array or a test spy all satisfy it.
 */
export interface BroadcastQueue {
  /** Accept a job for later execution. */
  push(job: BroadcastJob): void | Promise<void>
}

/**
 * `BroadcastManager` - resolves and caches named broadcaster drivers.
 * Application code asks for `driver(name)`;
 * the manager builds the {@link Broadcaster} from the registered factory once and reuses it. The
 * built-in `null` and `array` drivers are registered up front; `log` is available when a `logSink`
 * was supplied; add more with {@link BroadcastManager.extend}.
 */
export class BroadcastManager {
  private readonly defaultDriver: string
  private readonly factories = new Map<string, BroadcasterFactory>()
  private readonly resolved = new Map<string, Broadcaster>()
  private readonly queue: BroadcastQueue | undefined

  /**
   * @param options Injects the default driver name (`'null'` when omitted), the `log` driver's sink,
   *                and any extra driver factories.
   */
  constructor(options: BroadcastManagerOptions = {}) {
    this.defaultDriver = options.default ?? 'null'
    this.queue = options.queue
    this.factories.set('null', () => new NullBroadcaster())
    this.factories.set('array', () => new BroadcastFake())
    this.factories.set('log', () => new LogBroadcaster(logSink(options)))
    for (const [name, factory] of Object.entries(options.drivers ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the driver {@link BroadcastManager.driver} returns when called with no argument. */
  getDefaultDriver(): string {
    return this.defaultDriver
  }

  /**
   * Register (or replace) a driver factory under `name` - the `Broadcast::extend` equivalent. Drops
   * any previously resolved broadcaster for that name so the next resolution rebuilds it. Returns
   * `this`.
   */
  extend(name: string, factory: BroadcasterFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the driver `name` (or the default driver) to a {@link Broadcaster}, building it from its
   * registered factory on first use and caching it - the `Broadcast::driver` / `connection`
   * equivalent. Throws when no factory is registered for the name.
   */
  driver(name?: string): Broadcaster {
    const resolvedName = name ?? this.defaultDriver
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Broadcast driver [${resolvedName}] is not defined.`)
    }
    const broadcaster = factory()
    this.resolved.set(resolvedName, broadcaster)
    return broadcaster
  }

  /**
   * Broadcast `event` through a driver (default driver when omitted). With a configured
   * {@link BroadcastManagerOptions.queue} an event is pushed onto it unless it was marked with
   * `broadcastNow`, which always publishes inline. Without a queue everything is inline.
   */
  broadcast(event: ShouldBroadcast, driverName?: string): Promise<void> {
    return broadcast(event, this.driver(driverName), this.queue)
  }

  /** Alias of {@link BroadcastManager.driver} - the `Broadcast::connection` equivalent. */
  connection(name?: string): Broadcaster {
    return this.driver(name)
  }
}

/** The sink the built-in `log` driver uses, erroring only when that driver is actually resolved. */
function logSink(options: BroadcastManagerOptions): BroadcastSink {
  if (options.logSink === undefined) {
    throw new Error('Broadcast driver [log] requires a `logSink` option.')
  }
  return options.logSink
}

/**
 * Broadcast `event` through `broadcaster` - the orchestration mirroring how the usual `BroadcastEvent`
 * job publishes a `ShouldBroadcast`. Resolves the event's channels ({@link ShouldBroadcast.broadcastOn}),
 * wire name ({@link eventName}), and payload ({@link eventPayload}), then hands them to the
 * broadcaster's `broadcast`. The `broadcaster` defaults to a discarding {@link NullBroadcaster}.
 *
 * When a `queue` is given, a plain event is pushed onto it as a {@link BroadcastJob} (the broadcast
 * happens when the job runs) while an event marked with `broadcastNow` bypasses the queue and is
 * published before this resolves. Without a queue everything is published inline.
 */
export async function broadcast(
  event: ShouldBroadcast,
  broadcaster?: Broadcaster,
  queue?: BroadcastQueue,
): Promise<void> {
  const driver = broadcaster ?? new NullBroadcaster()
  const publish = async (): Promise<void> => {
    await driver.broadcast(eventChannels(event), eventName(event), eventPayload(event))
  }
  if (queue !== undefined && !isShouldBroadcastNow(event)) {
    await queue.push({ event: eventName(event), handle: publish })
    return
  }
  await publish()
}
