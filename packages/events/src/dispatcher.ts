/**
 * `Dispatcher` — the Mason event dispatcher. The Laravel `Illuminate\Events\Dispatcher`
 * equivalent: register listeners (`listen`), fire events to every matching listener
 * (`dispatch`), short-circuit on the first non-null result (`until`), one-shot listeners
 * (`once`), wildcard event names (`user.*`), and self-registering subscribers (`subscribe`).
 *
 * Listeners may be synchronous or asynchronous; `dispatch`/`until` always return a Promise so
 * callers never have to care which. The dispatcher is deterministic — it holds no clock, no
 * randomness, and no I/O — so its behaviour is fully reproducible in tests.
 */

/**
 * A concrete (non-wildcard) event listener. Receives the dispatched `payload` and the resolved
 * `eventName`, mirroring Laravel's `function ($payload) { ... }` listener signature (with the
 * event name passed as a convenience second argument).
 */
export type Listener<TPayload = unknown> = (
  payload: TPayload,
  eventName: string,
) => unknown | Promise<unknown>

/**
 * A wildcard listener registered against a pattern such as `user.*`. To match Laravel's
 * `Dispatcher::dispatch` behaviour, wildcard listeners receive the matched `eventName` first and
 * the `payload` second — the inverse of a concrete {@link Listener}.
 */
export type WildcardListener = (eventName: string, payload: unknown) => unknown | Promise<unknown>

/**
 * The common shape accepted by {@link Dispatcher.listen}/{@link Dispatcher.once}. Both
 * {@link Listener} and {@link WildcardListener} are assignable to it, and because both arguments
 * are `unknown` an inline callback's parameters infer cleanly without an explicit `any`. The two
 * positional arguments are `(payload, eventName)` for concrete events and `(eventName, payload)`
 * for wildcard patterns — see {@link Dispatcher.listen} for which applies.
 */
export type EventListener = (arg1: unknown, arg2: unknown) => unknown | Promise<unknown>

/**
 * A subscriber groups related listener registrations behind a single object. Its `subscribe`
 * method is handed the dispatcher so it can wire up its own listeners. The Laravel
 * `Illuminate\Events\Dispatcher::subscribe` / event-subscriber-class equivalent.
 */
export interface Subscriber {
  /** Register this subscriber's listeners on the given dispatcher. */
  subscribe(dispatcher: Dispatcher): void
}

/** Internal record pairing a concrete listener with its one-shot flag. */
interface ListenerEntry {
  readonly listener: Listener
  readonly once: boolean
}

/** Internal record pairing a wildcard pattern with its compiled matcher and listener. */
interface WildcardEntry {
  readonly pattern: string
  readonly matches: (eventName: string) => boolean
  readonly listener: WildcardListener
  readonly once: boolean
}

/** Returns `true` when an event name contains a `*` segment and must be treated as a pattern. */
function isWildcard(event: string): boolean {
  return event.includes('*')
}

/**
 * Compile a wildcard pattern (e.g. `user.*`, `*.created`, `*`) into a predicate. `*` matches any
 * run of characters including dots, mirroring Laravel's `Str::is` semantics for event patterns.
 */
function compileWildcard(pattern: string): (eventName: string) => boolean {
  if (pattern === '*') return () => true
  // Escape regex metacharacters, then turn the literal `*` placeholders back into `.*`.
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  const regex = new RegExp(`^${escaped}$`)
  return (eventName: string) => regex.test(eventName)
}

/**
 * Dispatches events to registered listeners. The Laravel `Illuminate\Events\Dispatcher`
 * equivalent. Resolve one per application (or per scope) and share it via the container.
 */
export class Dispatcher {
  /** Concrete listeners keyed by exact event name, in registration order. */
  private readonly listeners = new Map<string, ListenerEntry[]>()

  /** Wildcard listeners, in registration order, evaluated after concrete listeners. */
  private readonly wildcards: WildcardEntry[] = []

  /**
   * Register a `listener` for one or more events. A `*` anywhere in the event name registers a
   * wildcard listener (which receives `(eventName, payload)`); otherwise the listener is concrete
   * (receiving `(payload, eventName)`). The Laravel `Event::listen($events, $listener)` equivalent.
   */
  listen(event: string | string[], listener: EventListener): this {
    const events = Array.isArray(event) ? event : [event]
    for (const name of events) {
      this.addListener(name, listener, false)
    }
    return this
  }

  /**
   * Register a `listener` that is removed immediately after its first invocation. Wildcard
   * patterns are supported. The Laravel `Dispatcher` one-time-listener (`->once`) equivalent.
   */
  once(event: string | string[], listener: EventListener): this {
    const events = Array.isArray(event) ? event : [event]
    for (const name of events) {
      this.addListener(name, listener, true)
    }
    return this
  }

  /**
   * Fire `event`, invoking every matching listener — concrete listeners first (in registration
   * order), then wildcard listeners — awaiting async ones and collecting their return values.
   *
   * If any listener returns `false`, propagation stops and the results collected so far are
   * returned (Laravel's "return false to halt" convention). The Laravel `Event::dispatch` /
   * `fire` equivalent.
   */
  async dispatch(event: string, payload?: unknown): Promise<unknown[]> {
    const results: unknown[] = []
    for (const invoke of this.matchingListeners(event)) {
      const result = await invoke(event, payload)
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
   * The Laravel `Event::until` equivalent.
   */
  async until(event: string, payload?: unknown): Promise<unknown> {
    for (const invoke of this.matchingListeners(event)) {
      const result = await invoke(event, payload)
      if (result !== null && result !== undefined) {
        return result
      }
    }
    return undefined
  }

  /**
   * Remove every listener — concrete and wildcard — registered for the exact event name (or
   * wildcard pattern) `event`. The Laravel `Event::forget($event)` equivalent.
   */
  forget(event: string): this {
    this.listeners.delete(event)
    for (let i = this.wildcards.length - 1; i >= 0; i--) {
      if (this.wildcards[i]!.pattern === event) {
        this.wildcards.splice(i, 1)
      }
    }
    return this
  }

  /**
   * Whether any listener would fire for `event` — including wildcard listeners whose pattern
   * matches. The Laravel `Event::hasListeners($event)` equivalent.
   */
  hasListeners(event: string): boolean {
    return this.listenerCount(event) > 0
  }

  /**
   * Count the listeners that would fire for `event`, including matching wildcard listeners. When
   * `event` is itself a wildcard pattern, the concrete listeners registered under that exact
   * pattern string are counted (mirroring how {@link forget} addresses them).
   */
  listenerCount(event: string): number {
    const direct = this.listeners.get(event)?.length ?? 0
    let wildcard = 0
    for (const entry of this.wildcards) {
      if (entry.matches(event)) wildcard++
    }
    return direct + wildcard
  }

  /**
   * Hand this dispatcher to a `subscriber` so it can register its own listeners. The Laravel
   * `Event::subscribe($subscriber)` equivalent.
   */
  subscribe(subscriber: Subscriber): this {
    subscriber.subscribe(this)
    return this
  }

  /** Register a single listener, routing to the concrete or wildcard store by name shape. */
  private addListener(event: string, listener: EventListener, once: boolean): void {
    if (isWildcard(event)) {
      this.wildcards.push({
        pattern: event,
        matches: compileWildcard(event),
        listener: listener as WildcardListener,
        once,
      })
      return
    }
    const entries = this.listeners.get(event)
    const entry: ListenerEntry = { listener: listener as Listener, once }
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
  private matchingListeners(
    event: string,
  ): Array<(name: string, payload: unknown) => unknown | Promise<unknown>> {
    const invokers: Array<(name: string, payload: unknown) => unknown | Promise<unknown>> = []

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
        invokers.push((name, payload) => entry.listener(payload, name))
      }
    }

    if (this.wildcards.length > 0) {
      const matched = this.wildcards.filter((entry) => entry.matches(event))
      for (const entry of matched) {
        if (entry.once) {
          const index = this.wildcards.indexOf(entry)
          if (index !== -1) this.wildcards.splice(index, 1)
        }
        invokers.push((name, payload) => entry.listener(name, payload))
      }
    }

    return invokers
  }
}
