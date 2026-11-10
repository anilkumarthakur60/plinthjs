/**
 * The `QueueManager` — the `Illuminate\Queue\QueueManager` equivalent. It resolves named queue
 * connections to {@link Queue} instances (building each on first use and caching it) and tracks a
 * default connection, mirroring Laravel's `Queue::connection('redis')` surface. Modelled on Plinth's
 * other managers (the cache `CacheManager` / core `LogManager`): a registry of factories
 * (`name -> () => Queue`), with the built-in `sync` and `array` drivers registered up front and the
 * injected clock + failed-jobs store forwarded to every connection it builds.
 *
 * Convenience dispatch helpers — {@link QueueManager.push} and {@link QueueManager.later} — forward to
 * the resolved connection, so application code can enqueue without first resolving it by hand.
 */

import { ArrayQueue, SyncQueue } from './queue'

import type { EventsDispatcher } from './events'
import type { FailedJobStore, Job } from './job'
import type { Clock, Queue } from './queue'

/** Builds a {@link Queue} for a named connection on demand — the `config/queue.php` driver closure. */
export type QueueFactory = () => Queue

/**
 * Options for a {@link QueueManager}. Injects the shared clock and failed-jobs store (forwarded to the
 * built-in connections so delays stay deterministic and failures land in one place), the default
 * connection name, and any extra connection factories registered up front.
 */
export interface QueueManagerOptions {
  /** Returns the current time in epoch milliseconds. Defaults to `Date.now`. Forwarded everywhere. */
  now?: Clock
  /** Shared failed-jobs store forwarded to the built-in `sync`/`array` connections when set. */
  failer?: FailedJobStore
  /** Lifecycle events seam forwarded to the built-in `sync`/`array` connections when set. */
  events?: EventsDispatcher
  /** The connection name {@link QueueManager.connection} resolves when called with no argument. */
  default?: string
  /** Named connection factories registered up front, alongside the built-in `sync`/`array` drivers. */
  connections?: Record<string, QueueFactory>
}

/**
 * `QueueManager` — resolves and caches named queue connections, the `Illuminate\Queue\QueueManager`
 * equivalent. Application code asks for `connection(name)`; the manager builds the backing {@link Queue}
 * from the registered factory once and reuses it thereafter.
 */
export class QueueManager {
  private readonly defaultConnection: string
  private readonly factories = new Map<string, QueueFactory>()
  private readonly resolved = new Map<string, Queue>()

  /**
   * @param options Injects the shared clock + failed-jobs store, the default connection name (`'sync'`
   *                when omitted), and any extra connection factories.
   */
  constructor(options: QueueManagerOptions = {}) {
    this.defaultConnection = options.default ?? 'sync'
    const shared = {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.failer === undefined ? {} : { failer: options.failer }),
      ...(options.events === undefined ? {} : { events: options.events }),
    }
    this.factories.set('sync', () => new SyncQueue(shared))
    this.factories.set('array', () => new ArrayQueue(shared))
    for (const [name, factory] of Object.entries(options.connections ?? {})) {
      this.factories.set(name, factory)
    }
  }

  /** The name of the connection {@link QueueManager.connection} returns when called with no argument. */
  getDefaultConnection(): string {
    return this.defaultConnection
  }

  /**
   * Register (or replace) a connection factory under `name` — the `Queue::extend` equivalent. Drops
   * any previously resolved connection for that name so the next resolution rebuilds it. Returns `this`.
   */
  extend(name: string, factory: QueueFactory): this {
    this.factories.set(name, factory)
    this.resolved.delete(name)
    return this
  }

  /**
   * Resolve the connection `name` (or the default connection) to a {@link Queue}, building it from the
   * registered factory on first use and caching it — the `Queue::connection` equivalent. Throws when no
   * factory is registered for the name.
   */
  connection(name?: string): Queue {
    const resolvedName = name ?? this.defaultConnection
    const cached = this.resolved.get(resolvedName)
    if (cached !== undefined) return cached

    const factory = this.factories.get(resolvedName)
    if (factory === undefined) {
      throw new Error(`Queue connection [${resolvedName}] is not defined.`)
    }
    const queue = factory()
    this.resolved.set(resolvedName, queue)
    return queue
  }

  /** Push a job onto a connection (the default when omitted) — the `Queue::push` facade equivalent. */
  async push(job: Job, connection?: string): Promise<void> {
    await this.connection(connection).push(job)
  }

  /**
   * Push a job onto a connection to become available after `delaySeconds` — the `Queue::later`
   * facade equivalent. Resolves the default connection unless one is named.
   */
  async later(delaySeconds: number, job: Job, connection?: string): Promise<void> {
    await this.connection(connection).later(delaySeconds, job)
  }
}
