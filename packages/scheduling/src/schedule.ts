/**
 * The schedule registry - the Plinth equivalent of a conventional task scheduler. A
 * {@link Schedule} collects {@link Event}s registered via {@link Schedule.call} / {@link
 * Schedule.command}, reports which are due at a given moment, and runs them. Application code wires
 * its cadence here, exactly as a conventional app does inside `App\Console\Kernel::schedule()`.
 */

import { spawn } from 'node:child_process'

import { Collection } from '@plinthjs/support'

import { Event } from './event'
import { DefaultLockStore } from './lock'

import type { EventCallback } from './event'
import type { LockStore } from './lock'

/**
 * `Schedule` - the container every scheduled {@link Event} registers against. Register tasks with
 * {@link Schedule.call} or {@link Schedule.command}, then drive them with {@link Schedule.dueEvents}
 * / {@link Schedule.run}, passing the reference time explicitly so behaviour stays deterministic.
 */
export class Schedule {
  /** Every registered event, in registration order. */
  private readonly registered: Event[] = []

  /** The IANA zone applied to every event, or `undefined` for UTC. */
  private zone: string | undefined

  /** The current environment name applied to every event, or `null` when unset. */
  private environment: string | null = null

  /**
   * @param lockStore The mutex shared by every {@link Event} this schedule registers, backing
   *                  {@link Event.withoutOverlapping}. Defaults to a single-process
   *                  {@link InMemoryLockStore}; inject a cross-process store to coordinate overlap
   *                  across machines. The Plinth analogue of the scheduler's `EventMutex`.
   */
  constructor(private readonly lockStore: LockStore = new DefaultLockStore()) {}

  /**
   * Evaluate every event (already registered and added later) in the IANA zone `timeZone`, unless
   * the event sets its own with {@link Event.timezone}. Default: UTC.
   */
  useTimezone(timeZone: string): this {
    this.zone = timeZone
    for (const event of this.registered) {
      event.timezone(timeZone)
    }
    return this
  }

  /**
   * Set the current environment name for the schedule, propagated to every already-registered event
   * and to every event registered afterwards. This is the value each {@link Event.environments} gate
   * checks against, so `schedule.useEnvironment('production')` makes `->environments('production')`
   * events run while filtering out events scoped to other environments. Returns `this`.
   */
  useEnvironment(environment: string): this {
    this.environment = environment
    for (const event of this.registered) {
      event.useEnvironment(environment)
    }
    return this
  }

  /**
   * Register a callback as a scheduled {@link Event} (defaulting to every minute) and return it for
   * fluent cadence chaining. The `Schedule::call` equivalent.
   *
   * @param callback The work to run when the event fires.
   * @param name     An optional human-readable description for the event.
   */
  call(callback: EventCallback, name?: string): Event {
    const event = new Event(callback, '* * * * *', this.lockStore)
    if (name !== undefined) {
      event.named(name)
    }
    return this.add(event)
  }

  /**
   * Register a named command-style {@link Event} and return it for fluent cadence chaining. The
   * `Schedule::command` equivalent; the name is stored as the event's description.
   *
   * @param name     The command name/label.
   * @param callback The work to run when the command fires.
   */
  command(name: string, callback: EventCallback): Event {
    return this.add(new Event(callback, '* * * * *', this.lockStore).named(name))
  }

  /**
   * Register a shell command as a scheduled {@link Event} and return it for fluent cadence chaining.
   * The `Schedule::exec` equivalent. The command line (with `args` appended, space-separated) is
   * spawned through a shell via `node:child_process` *at run time* - registration spawns nothing.
   * The captured stdout is the callback's string result, so it flows to any
   * {@link Event.sendOutputTo} / {@link Event.appendOutputTo} sinks; a non-zero exit (or spawn
   * failure) rejects with a descriptive error, firing the event's {@link Event.onFailure} hooks.
   *
   * @param commandLine The shell command to run.
   * @param args        Extra arguments appended to the command line, already shell-quoted by the
   *                    caller where needed.
   */
  exec(commandLine: string, args: string[] = []): Event {
    const full = args.length > 0 ? `${commandLine} ${args.join(' ')}` : commandLine
    return this.add(new Event(() => execShell(full), '* * * * *', this.lockStore).named(full))
  }

  /**
   * Record an event in registration order, seeding it with the schedule's current environment (so
   * its {@link Event.environments} gate sees the same value), and return it. The shared tail of
   * {@link Schedule.call} and {@link Schedule.command}.
   */
  private add(event: Event): Event {
    if (this.environment !== null) {
      event.useEnvironment(this.environment)
    }
    if (this.zone !== undefined) {
      event.timezone(this.zone)
    }
    this.registered.push(event)
    return event
  }

  /** Every registered event, in registration order. The `Schedule::events` equivalent. */
  events(): Event[] {
    return [...this.registered]
  }

  /** The subset of events due to run at `now`. The `Schedule::dueEvents` equivalent. */
  dueEvents(now: Date): Event[] {
    return this.registered.filter((event) => event.isDue(now))
  }

  /**
   * Wrap the registered events in a {@link Collection} for fluent inspection. A convenience the
   * the usual API doesn't expose but that fits Plinth's `@plinthjs/support`-first ergonomics.
   */
  collect(): Collection<Event> {
    return new Collection(this.registered)
  }

  /**
   * Run every event due at `now`, awaiting each callback in registration order, propagating the
   * first error. **Unconditional** for due events: it ignores run-time gates (`when`, `skip`,
   * `between`, `environments`); use {@link Schedule.runIfDue} for the full kernel tick.
   */
  async run(now: Date): Promise<void> {
    for (const event of this.dueEvents(now)) {
      await event.run(now)
    }
  }

  /**
   * The kernel tick: run every event due at `now`, in registration order, honouring each event's
   * run-time gates ({@link Event.when} / {@link Event.skip}) and locks. A failing event goes to its
   * {@link Event.onFailure} hooks and does not stop the remaining events; once all have run, the
   * failures are rethrown together as an `AggregateError` (one entry per failed event, in order) so
   * a caller or the process exit code sees them instead of the tick looking successful.
   */
  async runIfDue(now: Date): Promise<void> {
    const failures: unknown[] = []
    for (const event of this.dueEvents(now)) {
      try {
        await event.runIfDue(now)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, `${String(failures.length)} scheduled event(s) failed.`)
    }
  }

  /** Alias of {@link Schedule.runIfDue}, kept for existing callers. */
  runDueEvents(now: Date): Promise<void> {
    return this.runIfDue(now)
  }
}

function execShell(commandLine: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(commandLine, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer | string) => {
      out += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      err += chunk.toString()
    })
    child.on('error', (error: Error) => {
      reject(error)
    })
    child.on('close', (code: number | null) => {
      if (code === 0) {
        resolve(out)
        return
      }
      const exit = code === null ? 'null' : String(code)
      const detail = err === '' ? '' : `\n${err}`
      reject(
        new Error(`The scheduled command "${commandLine}" failed with exit code ${exit}.${detail}`),
      )
    })
  })
}
