/**
 * Testing helpers — a {@link FakeDispatcher} that records dispatched events instead of invoking
 * listeners, plus assertion helpers. The Laravel `Event::fake()` / `Illuminate\Support\Testing\Fakes\
 * EventFake` equivalent. Swap it in wherever a {@link Dispatcher} is used so a test can assert which
 * events fired without any listener actually running.
 */

import type { EventListener, QueueSeam, Subscriber } from './dispatcher'

/** A predicate refining an {@link FakeDispatcher} assertion by inspecting the recorded payload. */
export type DispatchedPredicate = (payload: unknown, eventName: string) => boolean

/** One recorded dispatch — the event name and the payload it was fired with. */
export interface RecordedEvent {
  /** The dispatched event name. */
  readonly event: string
  /** The payload the event was dispatched with (`undefined` when none was supplied). */
  readonly payload: unknown
}

/**
 * A drop-in {@link Dispatcher} replacement that records events rather than dispatching them — the
 * Laravel `EventFake` equivalent. Registration methods (`listen`/`once`/`subscribe`) are accepted but
 * inert, and `dispatch`/`until`/`flush` capture the event for later assertions instead of running any
 * listener. Use the `assert*` helpers (or {@link dispatched}) to verify what a unit of code fired.
 */
export class FakeDispatcher {
  /** Every event captured by {@link dispatch}/{@link until}/{@link flush}, in order. */
  private readonly events: RecordedEvent[] = []

  /** Events queued by {@link push}, keyed by name, awaiting {@link flush}. */
  private readonly pushed = new Map<string, RecordedEvent[]>()

  /** Accepted for drop-in compatibility but inert — a fake never invokes listeners. No-op. */
  listen(_event: string | string[], _listener: EventListener): this {
    return this
  }

  /** Accepted for drop-in compatibility but inert. The Laravel `EventFake::listen` no-op equivalent. */
  once(_event: string | string[], _listener: EventListener): this {
    return this
  }

  /** Accepted for drop-in compatibility but inert. The Laravel `EventFake::subscribe` no-op. */
  subscribe(_subscriber: Subscriber): this {
    return this
  }

  /** Accepted for drop-in compatibility but inert — the fake has no queue seam. Returns `this`. */
  setQueue(_queue: QueueSeam): this {
    return this
  }

  /**
   * Record `event` instead of dispatching it — the Laravel `EventFake::dispatch` equivalent. No
   * listener runs. Always resolves to `[]` since a fake collects no listener return values.
   */
  async dispatch(event: string, payload?: unknown): Promise<unknown[]> {
    this.events.push({ event, payload })
    return []
  }

  /**
   * Record `event` instead of dispatching it, mirroring {@link dispatch} for the `until` call site —
   * the Laravel `EventFake::until` equivalent. No listener runs; always resolves to `undefined`.
   */
  async until(event: string, payload?: unknown): Promise<unknown> {
    this.events.push({ event, payload })
    return undefined
  }

  /** Queue `event` to be recorded on {@link flush} — the Laravel `EventFake::push` equivalent. */
  push(event: string, payload?: unknown): this {
    const queued = this.pushed.get(event)
    const record: RecordedEvent = { event, payload }
    if (queued) {
      queued.push(record)
    } else {
      this.pushed.set(event, [record])
    }
    return this
  }

  /** Record every event {@link push}ed under `event`, in push order — the `EventFake::flush` path. */
  async flush(event: string): Promise<unknown[]> {
    const queued = this.pushed.get(event)
    if (queued === undefined) {
      return []
    }
    this.pushed.delete(event)
    for (const record of queued) {
      this.events.push(record)
    }
    return []
  }

  /** Forget pushed events (all, or only those under `event`) — the `EventFake::forgetPushed`. */
  forgetPushed(event?: string): this {
    if (event === undefined) {
      this.pushed.clear()
    } else {
      this.pushed.delete(event)
    }
    return this
  }

  /**
   * The payloads recorded for `event`, optionally narrowed by `predicate` — the Laravel
   * `EventFake::dispatched($event, $callback)` equivalent. Returns an empty array when `event` never
   * fired. Use it to make custom assertions beyond the `assert*` helpers.
   */
  dispatched(event: string, predicate?: DispatchedPredicate): unknown[] {
    return this.events
      .filter(
        (recorded) =>
          recorded.event === event &&
          (predicate === undefined || predicate(recorded.payload, recorded.event)),
      )
      .map((recorded) => recorded.payload)
  }

  /** Whether `event` was recorded at least once (optionally matching `predicate`). */
  hasDispatched(event: string, predicate?: DispatchedPredicate): boolean {
    return this.dispatched(event, predicate).length > 0
  }

  /**
   * Assert `event` was dispatched at least once — optionally matching `predicate` — the Laravel
   * `Event::assertDispatched($event, $callback)` equivalent. Throws when it never fired.
   */
  assertDispatched(event: string, predicate?: DispatchedPredicate): this {
    const count = this.dispatched(event, predicate).length
    if (count === 0) {
      throw new Error(
        `The expected [${event}] event was not dispatched${
          predicate === undefined ? '' : ' matching the given predicate'
        }.`,
      )
    }
    return this
  }

  /**
   * Assert `event` was never dispatched — optionally only those matching `predicate` — the Laravel
   * `Event::assertNotDispatched($event, $callback)` equivalent. Throws when it was.
   */
  assertNotDispatched(event: string, predicate?: DispatchedPredicate): this {
    const count = this.dispatched(event, predicate).length
    if (count > 0) {
      throw new Error(
        `The unexpected [${event}] event was dispatched ${count} time(s)${
          predicate === undefined ? '' : ' matching the given predicate'
        }.`,
      )
    }
    return this
  }

  /**
   * Assert `event` was dispatched exactly `times` times — the Laravel
   * `Event::assertDispatchedTimes($event, $times)` equivalent. Throws on any other count.
   */
  assertDispatchedTimes(event: string, times: number): this {
    const count = this.dispatched(event).length
    if (count !== times) {
      throw new Error(
        `The expected [${event}] event was dispatched ${count} time(s) instead of ${times} time(s).`,
      )
    }
    return this
  }

  /** Assert no events at all were dispatched — the Laravel `Event::assertNothingDispatched`. */
  assertNothingDispatched(): this {
    if (this.events.length > 0) {
      const names = [...new Set(this.events.map((recorded) => recorded.event))].join(', ')
      throw new Error(`${this.events.length} unexpected event(s) were dispatched: ${names}.`)
    }
    return this
  }
}
