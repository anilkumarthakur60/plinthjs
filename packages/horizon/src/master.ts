/**
 * The master supervisor — the Laravel Horizon `MasterSupervisor` equivalent, headless. A
 * {@link MasterSupervisor} coordinates a set of named {@link Supervisor}s (one per "supervisor group",
 * e.g. a long-running pool and a high-priority pool), drives their shared lifecycle, and rolls their
 * individual states up into one aggregate.
 *
 * Like {@link Supervisor}, work is performed in discrete {@link MasterSupervisor.tick} rounds (each
 * master tick ticks every child once, concurrently) so the cadence stays caller-controlled and the
 * whole arrangement is testable without real processes or timers.
 */

import { Supervisor } from './supervisor'

import type { SupervisorState } from './supervisor'
import type { WorkSummary } from '@plinthjs/queue'

/** Sum the `processed`/`failed` counters of many summaries into one — folds a master tick's results. */
function sumSummaries(summaries: readonly WorkSummary[]): WorkSummary {
  let processed = 0
  let failed = 0
  for (const summary of summaries) {
    processed += summary.processed
    failed += summary.failed
  }
  return { processed, failed }
}

/**
 * Roll a set of child states into one aggregate — the master's reported status. `'running'` if **any**
 * child is running (the pool is doing work); otherwise `'terminated'` only when **every** child has
 * terminated (and there is at least one child); otherwise `'paused'`. An empty master reports
 * `'paused'` (nothing to run yet, but not torn down).
 */
function aggregateState(states: readonly SupervisorState[]): SupervisorState {
  if (states.includes('running')) return 'running'
  if (states.length > 0 && states.every((state) => state === 'terminated')) return 'terminated'
  return 'paused'
}

/**
 * `MasterSupervisor` — supervises a collection of named {@link Supervisor}s, the Horizon
 * `MasterSupervisor` equivalent (headless). Add child supervisors with {@link MasterSupervisor.add};
 * drive them all together with {@link MasterSupervisor.start}, {@link MasterSupervisor.pause},
 * {@link MasterSupervisor.continue}, and {@link MasterSupervisor.terminate}; observe the rolled-up
 * phase via {@link MasterSupervisor.state}. {@link MasterSupervisor.tick} ticks every child once and
 * folds their {@link WorkSummary | summaries} together.
 */
export class MasterSupervisor {
  /** Child supervisors keyed by name, in insertion order. */
  private readonly children = new Map<string, Supervisor>()

  /**
   * @param supervisors Optional named supervisors to register up front (the common case). Equivalent
   *                    to calling {@link MasterSupervisor.add} for each entry.
   */
  constructor(supervisors?: Record<string, Supervisor>) {
    for (const [name, supervisor] of Object.entries(supervisors ?? {})) {
      this.children.set(name, supervisor)
    }
  }

  /**
   * Register (or replace) a child supervisor under `name` — the `MasterSupervisor::supervise`
   * equivalent. Returns `this` for chaining.
   */
  add(name: string, supervisor: Supervisor): this {
    this.children.set(name, supervisor)
    return this
  }

  /** The child supervisor registered under `name`, or `undefined` if there is none. */
  supervisor(name: string): Supervisor | undefined {
    return this.children.get(name)
  }

  /** Every child supervisor, in insertion order — a defensive copy. */
  supervisors(): Supervisor[] {
    return [...this.children.values()]
  }

  /** The registered supervisor names, in insertion order. */
  names(): string[] {
    return [...this.children.keys()]
  }

  /** Number of child supervisors registered. */
  size(): number {
    return this.children.size
  }

  /**
   * The aggregate lifecycle phase across all children — `'running'` if any child is running, else
   * `'terminated'` only when every child has terminated, else `'paused'`. See {@link aggregateState}.
   */
  state(): SupervisorState {
    return aggregateState(this.supervisors().map((supervisor) => supervisor.state()))
  }

  /** The per-child states keyed by name — the breakdown behind {@link MasterSupervisor.state}. */
  states(): Record<string, SupervisorState> {
    const out: Record<string, SupervisorState> = {}
    for (const [name, supervisor] of this.children) {
      out[name] = supervisor.state()
    }
    return out
  }

  /** Total worker slots across every child supervisor — the whole pool's size. */
  processCount(): number {
    let total = 0
    for (const supervisor of this.children.values()) total += supervisor.processCount()
    return total
  }

  /**
   * The combined per-queue allocation across every child, summing slots when two supervisors watch the
   * same queue name. The fleet-wide "processes per queue" view.
   */
  processes(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const supervisor of this.children.values()) {
      for (const [queue, slots] of Object.entries(supervisor.processes())) {
        out[queue] = (out[queue] ?? 0) + slots
      }
    }
    return out
  }

  /** Start every child supervisor — the `start` fan-out. Returns `this`. */
  start(): this {
    for (const supervisor of this.children.values()) supervisor.start()
    return this
  }

  /** Pause every child supervisor — the `pause` fan-out. Returns `this`. */
  pause(): this {
    for (const supervisor of this.children.values()) supervisor.pause()
    return this
  }

  /** Resume every child supervisor — the `continue` fan-out. Returns `this`. */
  continue(): this {
    for (const supervisor of this.children.values()) supervisor.continue()
    return this
  }

  /** Terminate every child supervisor permanently — the `terminate` fan-out. Returns `this`. */
  terminate(): this {
    for (const supervisor of this.children.values()) supervisor.terminate()
    return this
  }

  /**
   * Tick every child supervisor once, concurrently, and fold their {@link WorkSummary | summaries}
   * into one — the master's drain round. Paused/terminated children contribute a zeroed summary (their
   * own {@link Supervisor.tick} no-ops). Awaiting the result waits for every child's tick to settle.
   */
  async tick(): Promise<WorkSummary> {
    const summaries = await Promise.all(
      [...this.children.values()].map((supervisor) => supervisor.tick()),
    )
    return sumSummaries(summaries)
  }
}
