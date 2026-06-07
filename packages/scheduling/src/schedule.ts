/**
 * The schedule registry — the Mason equivalent of `Illuminate\Console\Scheduling\Schedule`. A
 * {@link Schedule} collects {@link Event}s registered via {@link Schedule.call} / {@link
 * Schedule.command}, reports which are due at a given moment, and runs them. Application code wires
 * its cadence here, exactly as a Laravel app does inside `App\Console\Kernel::schedule()`.
 */

import { Collection } from '@mason/support'

import { Event } from './event'

import type { EventCallback } from './event'

/**
 * `Schedule` — the container every scheduled {@link Event} registers against. Register tasks with
 * {@link Schedule.call} or {@link Schedule.command}, then drive them with {@link Schedule.dueEvents}
 * / {@link Schedule.run}, passing the reference time explicitly so behaviour stays deterministic.
 */
export class Schedule {
  /** Every registered event, in registration order. */
  private readonly registered: Event[] = []

  /**
   * Register a callback as a scheduled {@link Event} (defaulting to every minute) and return it for
   * fluent cadence chaining. The `Schedule::call` equivalent.
   *
   * @param callback The work to run when the event fires.
   * @param name     An optional human-readable description for the event.
   */
  call(callback: EventCallback, name?: string): Event {
    const event = new Event(callback)
    if (name !== undefined) {
      event.named(name)
    }
    this.registered.push(event)
    return event
  }

  /**
   * Register a named command-style {@link Event} and return it for fluent cadence chaining. The
   * `Schedule::command` equivalent; the name is stored as the event's description.
   *
   * @param name     The command name/label.
   * @param callback The work to run when the command fires.
   */
  command(name: string, callback: EventCallback): Event {
    const event = new Event(callback).named(name)
    this.registered.push(event)
    return event
  }

  /** Every registered event, in registration order. The `Schedule::events` equivalent. */
  events(): Event[] {
    return [...this.registered]
  }

  /** The subset of events due to run at `date`. The `Schedule::dueEvents` equivalent. */
  dueEvents(date: Date): Event[] {
    return this.registered.filter((event) => event.isDue(date))
  }

  /**
   * Wrap the registered events in a {@link Collection} for fluent inspection. A convenience the
   * Laravel API doesn't expose but that fits Mason's `@mason/support`-first ergonomics.
   */
  collect(): Collection<Event> {
    return new Collection(this.registered)
  }

  /**
   * Run every event due at `date`, awaiting each callback in registration order. The
   * `Schedule::run` equivalent (sans the queueing/overlap machinery of the full framework).
   */
  async run(date: Date): Promise<void> {
    for (const event of this.dueEvents(date)) {
      await event.run()
    }
  }
}
