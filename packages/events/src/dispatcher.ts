/**
 * `Dispatcher` - the Plinth event dispatcher. Supports: register listeners (`listen`), fire events to every matching listener
 * (`dispatch`), short-circuit on the first non-null result (`until`), one-shot listeners
 * (`once`), wildcard event names (`user.*`), and self-registering subscribers (`subscribe`).
 *
 * Listeners may be synchronous or asynchronous; `dispatch`/`until` always return a Promise so
 * callers never have to care which. The dispatcher is deterministic - it holds no clock, no
 * randomness, and no I/O - so its behaviour is fully reproducible in tests.
 */

import { FakeDispatcher } from './fake'

/**
 * A concrete (non-wildcard) event listener. Receives the dispatched `payload` and the resolved
 * `eventName`, mirroring the conventional `function ($payload) { ... }` listener signature (with the
 * event name passed as a convenience second argument).
 */
export type Listener<TPayload = unknown> = (payload: TPayload, eventName: string) => unknown

/**
 * A wildcard listener registered against a pattern such as `user.*`. To match the reference framework's
 * `Dispatcher::dispatch` behaviour, wildcard listeners receive the matched `eventName` first and
 * the `payload` second - the inverse of a concrete {@link Listener}.
 */
export type WildcardListener = (eventName: string, payload: unknown) => unknown

/**
 * The common shape accepted by {@link Dispatcher.listen}/{@link Dispatcher.once}. Both
 * {@link Listener} and {@link WildcardListener} are assignable to it, and because both arguments
 * are `unknown` an inline callback's parameters infer cleanly without an explicit `any`. The two
 * positional arguments are `(payload, eventName)` for concrete events and `(eventName, payload)`
 * for wildcard patterns - see {@link Dispatcher.listen} for which applies.
 */
export type EventListener = (arg1: unknown, arg2: unknown) => unknown

/**
 * A subscriber groups related listener registrations behind a single object. Its `subscribe`
 * method is handed the dispatcher so it can wire up its own listeners.
 */
export interface Subscriber {
  /** Register this subscriber's listeners on the given dispatcher. */
  subscribe(dispatcher: Dispatcher): void
}

/**
 * A queued unit of work as seen by a {@link QueueSeam} - the `CallQueuedListener` envelope
 * equivalent. The dispatcher wraps a {@link ShouldQueue} listener in one of these and pushes it onto
 * the configured seam; calling {@link QueuedListenerJob.handle} runs the deferred listener.
 */
export interface QueuedListenerJob {
  /** The event name the listener was deferred for. */
  readonly event: string
  /** The payload captured at push time. */
  readonly payload: unknown
  /** Run the deferred listener with its captured `(payload, eventName)`. */
  handle(): unknown
}

/**
 * The seam a dispatcher hands {@link ShouldQueue} listeners to instead of running them inline - the
 * the connection the framework dispatches queued listeners
 * onto. Intentionally a single method so an in-memory array, the real queue, or a test spy all
 * satisfy it. The default ({@link runInlineQueue}) runs each job immediately.
 */
export interface QueueSeam {
  /** Accept a job for later (or immediate) execution. */
  push(job: QueuedListenerJob): void
}

/**
 * A listener that opts in to being queued. When such a
 * listener is registered, the dispatcher hands it to its {@link QueueSeam} at dispatch time rather
 * than invoking it inline. Produce one with {@link queued}, or set {@link SHOULD_QUEUE} on a function.
 */
export type QueuedEventListener = EventListener & { readonly [SHOULD_QUEUE]: true }

/**
 * Property key marking a listener as queueable,
 * expressed as a branded flag because Plinth listeners are plain functions rather than classes. Set
 * it to `true` (most simply via {@link queued}) to defer a listener onto the {@link QueueSeam}.
 */
export const SHOULD_QUEUE: unique symbol = Symbol('plinth.events.shouldQueue')

/**
 * Mark `listener` as queued so the dispatcher defers it onto its {@link QueueSeam} instead of running
 * it inline. The returned
 * function behaves identically when invoked; only its {@link SHOULD_QUEUE} flag differs.
 */
export function queued(listener: EventListener): QueuedEventListener {
  const wrapper: EventListener = (arg1, arg2) => listener(arg1, arg2)
  return Object.assign(wrapper, { [SHOULD_QUEUE]: true as const })
}

/** Whether `listener` is marked {@link SHOULD_QUEUE} and should be deferred onto the queue seam. */
function shouldQueue(listener: EventListener): boolean {
  return (listener as Partial<QueuedEventListener>)[SHOULD_QUEUE] === true
}

/**
 * The default {@link QueueSeam}: runs every job inline the moment it is pushed, so a dispatcher with
 * no configured queue behaves exactly as if its queued listeners were ordinary listeners. Mirrors
 * the conventional `sync` queue connection.
 */
export const runInlineQueue: QueueSeam = {
  push(job: QueuedListenerJob): void {
    job.handle()
  },
}

/**
 * An event class (constructor). Passing one to `listen`/`once`/`forget`/`hasListeners` addresses
 * the event by its class name, the same name `dispatch(instance)` uses.
 */
export type EventClass = abstract new (...args: never[]) => object

/** An event addressed either by its string name or by its class. */
export type EventName = string | EventClass

/** Resolve an event name or class to the string key listeners are stored under. */
function eventKey(event: EventName): string {
  return typeof event === 'string' ? event : event.name
}

/** Internal record pairing a concrete listener with its one-shot and queued flags. */
interface ListenerEntry {
  readonly listener: Listener
  readonly once: boolean
  readonly queued: boolean
}

/** Internal record pairing a wildcard pattern with its compiled matcher and listener. */
interface WildcardEntry {
  readonly pattern: string
  readonly matches: (eventName: string) => boolean
  readonly listener: WildcardListener
  readonly once: boolean
  readonly queued: boolean
}

/** Split a `dispatch`/`until` argument into `[name, payload]`: an object event is its own payload. */
function resolveEvent(event: string | object, payload: unknown): [string, unknown] {
  if (typeof event === 'string') return [event, payload]
  return [event.constructor.name, event]
}

/** Returns `true` when an event name contains a `*` segment and must be treated as a pattern. */
function isWildcard(event: string): boolean {
  return event.includes('*')
}

/**
 * Compile a wildcard pattern (e.g. `user.*`, `*.created`, `*`) into a predicate. `*` matches any
 * run of characters including dots, mirroring the conventional `Str::is` semantics for event patterns.
 */
function compileWildcard(pattern: string): (eventName: string) => boolean {
  if (pattern === '*') return () => true
  // Escape regex metacharacters, then turn the literal `*` placeholders back into `.*`.
  const escaped = pattern.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`).replaceAll('*', '.*')
  const regex = new RegExp(`^${escaped}$`)
  return (eventName: string) => regex.test(eventName)
}

/**
 * Dispatches events to registered listeners. Resolve one per application (or per scope) and share it via the container.
 */
export class Dispatcher {
  /** Concrete listeners keyed by exact event name, in registration order. */
  private readonly listeners = new Map<string, ListenerEntry[]>()

  /** Wildcard listeners, in registration order, evaluated after concrete listeners. */
  private readonly wildcards: WildcardEntry[] = []

  /** Deferred events queued by {@link push}, keyed by event name, awaiting {@link flush}. */
  private readonly pushed = new Map<string, { event: string; payload: unknown }[]>()

  /** The seam {@link ShouldQueue} listeners are handed to; defaults to running them inline. */
  private queue: QueueSeam

  /**
   * @param queue The {@link QueueSeam} that queued listeners are dispatched onto. Defaults to
   * {@link runInlineQueue}, which runs them immediately - so an unconfigured dispatcher treats
   * queued listeners as ordinary inline listeners.
   */
  constructor(queue: QueueSeam = runInlineQueue) {
    this.queue = queue
  }

  /**
   * Swap the {@link QueueSeam} queued listeners are dispatched onto. Returns `this` for chaining.
   */
  setQueue(queue: QueueSeam): this {
    this.queue = queue
    return this
  }

  /**
   * Register a `listener` for one or more events. A `*` anywhere in the event name registers a
   * wildcard listener (which receives `(eventName, payload)`); otherwise the listener is concrete
   * (receiving `(payload, eventName)`). When `event` is an event class, the listener receives the
   * event instance typed as that class.
   */
  listen<TEvent extends object>(
    event: abstract new (...args: never[]) => TEvent,
    listener: (event: TEvent, eventName: string) => unknown,
  ): this
  listen(event: EventName | EventName[], listener: EventListener): this
  listen(event: EventName | EventName[], listener: (...args: never[]) => unknown): this {
    const events = Array.isArray(event) ? event : [event]
    for (const name of events) {
      this.addListener(eventKey(name), listener as EventListener, false)
    }
    return this
  }

  /**
   * Register a `listener` that is removed immediately after its first invocation. Wildcard
   * patterns are supported. Like {@link listen}, an event class types the listener's event.
   */
  once<TEvent extends object>(
    event: abstract new (...args: never[]) => TEvent,
    listener: (event: TEvent, eventName: string) => unknown,
  ): this
  once(event: EventName | EventName[], listener: EventListener): this
  once(event: EventName | EventName[], listener: (...args: never[]) => unknown): this {
    const events = Array.isArray(event) ? event : [event]
    for (const name of events) {
      this.addListener(eventKey(name), listener as EventListener, true)
    }
    return this
  }

  /**
   * Fire `event`, invoking every matching listener - concrete listeners first (in registration
   * order), then wildcard listeners - awaiting async ones and collecting their return values.
   *
   * If any listener returns `false`, propagation stops and the results collected so far are
   * returned.
   *
   * An event object (a class instance) may be passed as the only argument: its class name is the
   * event name and the instance is the payload. That is the `dispatch(event: object)` shape the
   * cache, auth, logging, mail, queue and notifications seams expect, so a `Dispatcher` can be
   * handed to them directly.
   */
  dispatch(event: string, payload?: unknown): Promise<unknown[]>
  dispatch(event: object): Promise<unknown[]>
  async dispatch(event: string | object, payload?: unknown): Promise<unknown[]> {
    const [name, data] = resolveEvent(event, payload)
    const results: unknown[] = []
    for (const invoke of this.matchingListeners(name)) {
      const result = await invoke(name, data)
      if (result === false) {
        return results
      }
      results.push(result)
    }
    return results
  }

  /**
   * Fire `event` until a listener returns a non-`null`/non-`undefined` value, then return that
   * value (later listeners are not invoked). Returns `undefined` when no listener yields a value.
   *
   */
  until(event: string, payload?: unknown): Promise<unknown>
  until(event: object): Promise<unknown>
  async until(event: string | object, payload?: unknown): Promise<unknown> {
    const [name, data] = resolveEvent(event, payload)
    for (const invoke of this.matchingListeners(name)) {
      const result = await invoke(name, data)
      if (result !== null && result !== undefined) {
        return result
      }
    }
    return undefined
  }

  /**
   * Remove every listener - concrete and wildcard - registered for the exact event name (or
   * wildcard pattern) `event`.
   */
  forget(event: EventName): this {
    const key = eventKey(event)
    this.listeners.delete(key)
    for (let i = this.wildcards.length - 1; i >= 0; i--) {
      if (this.wildcards[i]!.pattern === key) {
        this.wildcards.splice(i, 1)
      }
    }
    return this
  }

  /**
   * Whether any listener would fire for `event` - including wildcard listeners whose pattern
   * matches.
   */
  hasListeners(event: EventName): boolean {
    return this.listenerCount(event) > 0
  }

  /**
   * Count the listeners that would fire for `event`, including matching wildcard listeners. When
   * `event` is itself a wildcard pattern, the concrete listeners registered under that exact
   * pattern string are counted (mirroring how {@link forget} addresses them).
   */
  listenerCount(event: EventName): number {
    const key = eventKey(event)
    const direct = this.listeners.get(key)?.length ?? 0
    let wildcard = 0
    for (const entry of this.wildcards) {
      if (entry.matches(key)) wildcard++
    }
    return direct + wildcard
  }

  /**
   * Hand this dispatcher to a `subscriber` so it can register its own listeners.
   */
  subscribe(subscriber: Subscriber): this {
    subscriber.subscribe(this)
    return this
  }

  /**
   * Queue an `event` to be fired later, when {@link flush} is called for it. Multiple pushes of the same event name accumulate and
   * are dispatched in push order. Pushing does not invoke any listener until {@link flush}.
   */
  push(event: string, payload?: unknown): this {
    const queued = this.pushed.get(event)
    const record = { event, payload }
    if (queued) {
      queued.push(record)
    } else {
      this.pushed.set(event, [record])
    }
    return this
  }

  /**
   * Dispatch every event previously {@link push}ed under `event`, in push order, then discard them -
   * the `Event::flush($event)` equivalent. Returns the concatenated listener results from all
   * flushed dispatches. Flushing an event with nothing pushed is a no-op returning `[]`.
   */
  async flush(event: string): Promise<unknown[]> {
    const queued = this.pushed.get(event)
    if (queued === undefined) {
      return []
    }
    this.pushed.delete(event)
    const results: unknown[] = []
    for (const record of queued) {
      results.push(...(await this.dispatch(record.event, record.payload)))
    }
    return results
  }

  /**
   * Forget all events queued via {@link push} (optionally only those under `event`) without
   * dispatching them.
   */
  forgetPushed(event?: string): this {
    if (event === undefined) {
      this.pushed.clear()
    } else {
      this.pushed.delete(event)
    }
    return this
  }

  /**
   * Replace dispatching with a recording {@link FakeDispatcher} for tests. The returned fake captures dispatched/pushed events instead of
   * invoking listeners and exposes assertion helpers; swap it in wherever this dispatcher is used.
   */
  fake(): FakeDispatcher {
    return new FakeDispatcher()
  }

  /** Register a single listener, routing to the concrete or wildcard store by name shape. */
  private addListener(event: string, listener: EventListener, once: boolean): void {
    const queued = shouldQueue(listener)
    if (isWildcard(event)) {
      this.wildcards.push({
        pattern: event,
        matches: compileWildcard(event),
        listener: listener,
        once,
        queued,
      })
      return
    }
    const entries = this.listeners.get(event)
    const entry: ListenerEntry = { listener: listener, once, queued }
    if (entries) {
      entries.push(entry)
    } else {
      this.listeners.set(event, [entry])
    }
  }

  /**
   * Build the ordered list of invokers for `event`: concrete listeners first (in registration
   * order), then matching wildcard listeners. Each invoker normalises the argument order so the
   * caller (`dispatch`/`until`) treats every listener uniformly, and one-shot listeners are
   * removed as the list is materialised so they fire at most once.
   */
  private matchingListeners(event: string): ((name: string, payload: unknown) => unknown)[] {
    const invokers: ((name: string, payload: unknown) => unknown)[] = []

    const concrete = this.listeners.get(event)
    if (concrete) {
      // Snapshot before iterating so a `once` removal (below) does not disturb this dispatch.
      const snapshot = [...concrete]
      const survivors = snapshot.filter((entry) => !entry.once)
      if (survivors.length === 0) {
        this.listeners.delete(event)
      } else if (survivors.length !== snapshot.length) {
        this.listeners.set(event, survivors)
      }
      for (const entry of snapshot) {
        invokers.push((name, payload) => {
          if (entry.queued) {
            this.dispatchToQueue(name, payload, () => entry.listener(payload, name))
            return
          }
          return entry.listener(payload, name)
        })
      }
    }

    if (this.wildcards.length > 0) {
      const matched = this.wildcards.filter((entry) => entry.matches(event))
      for (const entry of matched) {
        if (entry.once) {
          const index = this.wildcards.indexOf(entry)
          if (index !== -1) this.wildcards.splice(index, 1)
        }
        invokers.push((name, payload) => {
          if (entry.queued) {
            this.dispatchToQueue(name, payload, () => entry.listener(name, payload))
            return
          }
          return entry.listener(name, payload)
        })
      }
    }

    return invokers
  }

  /**
   * Hand a {@link ShouldQueue} listener to the configured {@link QueueSeam} instead of running it
   * inline - the usual "queue the listener" path. A queued listener is fire-and-forget: the
   * invoker discards whatever the seam does and yields `undefined` to the dispatch loop, so a queued
   * listener contributes only a `null`/`undefined` placeholder to {@link dispatch}'s results and can never return `false` to halt propagation. The default seam runs `run` at once.
   */
  private dispatchToQueue(event: string, payload: unknown, run: () => unknown): void {
    this.queue.push({ event, payload, handle: run })
  }
}
