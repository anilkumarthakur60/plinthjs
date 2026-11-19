/**
 * The queue supervisor, headless. A
 * {@link Supervisor} owns a pool of logical worker "slots" that drain one or more queues by calling a
 * {@link WorkLoop} (the `queue:work` loop seam), and an auto-balancer that shifts those slots between
 * queues according to pending load.
 *
 * ## Logical workers, not OS processes
 *
 * Spawning real OS processes is heavy and
 * non-deterministic, so Plinth models a "worker" as a **logical concurrency slot** over an injected
 * {@link WorkLoop} - a function `(queue) => Promise<WorkSummary>`. Each "process" is one allotment in
 * the per-queue allocation; one {@link Supervisor.tick} fans out exactly that many concurrent
 * work-loop calls. This keeps the whole supervisor - scaling, balancing, lifecycle - fully testable
 * with a fake work loop and no real processes, The default
 * {@link workLoopFor} wraps a real `@plinthjs/queue` {@link Queue.work}.
 *
 * ## Lifecycle
 *
 * {@link Supervisor.start} flips the supervisor to `'running'`; {@link Supervisor.pause} halts
 * dispatching (workers finish their in-flight call, then idle) while staying alive;
 * {@link Supervisor.continue} resumes; {@link Supervisor.terminate} stops permanently. The current
 * phase is reported by {@link Supervisor.state}. Work is performed in discrete {@link Supervisor.tick}
 * rounds so callers (and tests) control the cadence; {@link Supervisor.run} is a convenience loop that
 * ticks until paused/terminated.
 */

import type { Clock, Queue, WorkSummary } from '@plinthjs/queue'

/**
 * The narrow slice of a `@plinthjs/queue` driver the default {@link workLoopFor} needs: a `work()` that
 * drains the queue once and reports a {@link WorkSummary}. The contract {@link Queue} only guarantees
 * `push`/`later`/`size`/`pop`; the in-memory {@link ArrayQueue} adds `work()` (the `queue:work` drain),
 * so this structural type lets the supervisor wrap any driver that can be worked without depending on
 * a concrete class.
 */
export interface WorkableQueue {
  /** Drain the queue's due jobs once, returning how many were processed/failed. */
  work(): Promise<WorkSummary>
}

/**
 * The worker loop seam - one drain of a single queue, the `queue:work --once` equivalent. A
 * {@link Supervisor} calls this once per allocated slot per {@link Supervisor.tick}; the default
 * implementation ({@link workLoopFor}) delegates to a real {@link Queue.work}, but tests inject a fake
 * to drive the supervisor deterministically without a queue or processes.
 */
export type WorkLoop = (queue: string) => Promise<WorkSummary>

/**
 * Reports the number of jobs currently pending on a queue - the seam the auto-balancer reads load
 * from. The default ({@link pendingSizeFor}) reads a real
 * {@link Queue.size}; tests inject a fake to script load and assert the resulting allocation.
 */
export type PendingSize = (queue: string) => number

/** How a {@link Supervisor} distributes its process pool across its queues */
export type BalanceStrategy = 'simple' | 'auto' | 'off'

/** Lifecycle phase of a {@link Supervisor} - the `running`/`paused`/`terminated` state machine. */
export type SupervisorState = 'running' | 'paused' | 'terminated'

/** Construction options for a {@link Supervisor} */
export interface SupervisorOptions {
  /** Queues this supervisor drains, in priority order - the `--queue` list. Must be non-empty. */
  queues: string[]
  /** Hard ceiling on total worker slots across all queues - the `maxProcesses` equivalent. */
  maxProcesses: number
  /**
   * Floor on total worker slots when balancing - the `minProcesses` equivalent. Defaults to `1`.
   * The auto-balancer keeps at least this many slots per queue so an idle queue is not starved.
   */
  minProcesses?: number
  /**
   * How to spread {@link SupervisorOptions.maxProcesses} across the queues:
   * `'off'` puts the whole pool on the first queue; `'simple'` splits it evenly; `'auto'` shifts
   * slots toward busier queues each rebalance. Defaults to `'off'`.
   */
  balance?: BalanceStrategy
  /**
   * Most slots the `'auto'` balancer may move *in or out of any single queue* per rebalance - the
   * `balanceMaxShift` equivalent, damping oscillation. Defaults to `1`. Ignored unless `balance` is
   * `'auto'`.
   */
  balanceMaxShift?: number
  /**
   * Minimum milliseconds between `'auto'` rebalances - the `balanceCooldown` equivalent (in
   * milliseconds, to match the injected {@link Clock}). A {@link Supervisor.tick} within
   * the cooldown of the last rebalance leaves the allocation untouched. Defaults to `0` (rebalance
   * every tick). Ignored unless `balance` is `'auto'`.
   */
  balanceCooldownMs?: number
  /** Returns the current time in epoch milliseconds - drives the balance cooldown. Defaults to `Date.now`. */
  now?: Clock
  /**
   * Milliseconds {@link Supervisor.run} sleeps after a tick that found no work, so an empty queue is
   * polled instead of spun on. Defaults to `1000`. Use `0` to poll back to back.
   */
  idleSleepMs?: number
  /** The sleep used for the idle wait. Defaults to a `setTimeout` promise; tests inject a fake. */
  sleep?: (ms: number) => Promise<void>
  /**
   * Stop {@link Supervisor.run} once this many jobs (processed plus failed) have been worked - the
   * `--max-jobs` worker option. Checked after each tick, so a tick may overshoot it.
   */
  maxJobs?: number
  /**
   * Stop {@link Supervisor.run} once it has been running this many seconds (measured with the
   * injected {@link SupervisorOptions.now} clock) - the `--max-time` worker option. Checked after
   * each tick and each idle sleep.
   */
  maxTimeSeconds?: number
}

/** A resolver mapping a configured queue name to the workable queue behind it. */
export type WorkableQueueResolver = (name: string) => WorkableQueue | undefined

/**
 * Wrap real `@plinthjs/queue` drivers as a {@link WorkLoop} - the default worker loop. Each call drains
 * one queue once via {@link WorkableQueue.work}; the supervisor handles concurrency and cadence.
 *
 * - A single driver: every configured queue name is served by that driver (a driver is one queue, so
 *   the name carries no meaning).
 * - A record or a resolver function: the supervisor's queue name picks the driver, so each name
 *   configured in {@link SupervisorOptions.queues} drains its own queue. An unknown name throws.
 *
 * Which queue gets worked and how often is the supervisor's decision, not this function's: each
 * {@link Supervisor.tick} visits the configured queues in their listed (priority) order and gives
 * each as many concurrent drains as its slot allocation says (see {@link SupervisorOptions.balance}).
 */
export function workLoopFor(
  queue: WorkableQueue | Readonly<Record<string, WorkableQueue>> | WorkableQueueResolver,
): WorkLoop {
  if (typeof queue === 'function') {
    return (name: string): Promise<WorkSummary> => resolveQueue(name, queue(name)).work()
  }
  if ('work' in queue && typeof queue.work === 'function') {
    const single = queue as WorkableQueue
    return (_name: string): Promise<WorkSummary> => single.work()
  }
  const byName = queue as Readonly<Record<string, WorkableQueue>>
  return (name: string): Promise<WorkSummary> => resolveQueue(name, byName[name]).work()
}

/** Return the resolved queue or throw a clear error for an unconfigured name. */
function resolveQueue(name: string, queue: WorkableQueue | undefined): WorkableQueue {
  if (queue === undefined) throw new Error(`No queue is configured for [${name}].`)
  return queue
}

/** Default idle wait: a real timer. Injected away in tests. */
function timerSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Wrap real `@plinthjs/queue` {@link Queue}s as a {@link PendingSize} probe - the default load probe.
 * Reads {@link Queue.size} so the auto-balancer can weight allocation by real pending depth. Pass a
 * single queue (every name reads it) or a record of queues keyed by the supervisor's queue names; a
 * name with no queue reports `0`.
 */
export function pendingSizeFor(queue: Queue | Readonly<Record<string, Queue>>): PendingSize {
  if ('size' in queue && typeof queue.size === 'function') {
    const single = queue as Queue
    return (_name: string): number => single.size()
  }
  const byName = queue as Readonly<Record<string, Queue>>
  return (name: string): number => byName[name]?.size() ?? 0
}

/** A {@link WorkSummary} with both counters zeroed - returned for idle/paused slots. */
function emptySummary(): WorkSummary {
  return { processed: 0, failed: 0 }
}

/** Sum the `processed`/`failed` counters of many summaries into one - used to fold a tick's results. */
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
 * `Supervisor` - manages a pool of logical worker slots draining one or more queues through an
 * injected {@link WorkLoop} (headless). It tracks a per-queue
 * allocation ({@link Supervisor.processes}), supports manual {@link Supervisor.scale} and an automatic
 * {@link SupervisorOptions.balance | balancer} that shifts slots toward busier queues, and exposes a
 * `running`/`paused`/`terminated` lifecycle.
 *
 * Work happens in {@link Supervisor.tick} rounds: each tick optionally rebalances, then fans out one
 * concurrent {@link WorkLoop} call per allocated slot and folds the results into a single
 * {@link WorkSummary}. A paused or terminated supervisor ticks to a no-op. Drive ticks yourself, or
 * call {@link Supervisor.run} to loop until paused/terminated.
 */
export class Supervisor {
  private readonly workLoop: WorkLoop
  private readonly pendingSize: PendingSize
  private readonly queues: readonly string[]
  private readonly max: number
  private readonly min: number
  private readonly balance: BalanceStrategy
  private readonly maxShift: number
  private readonly cooldownMs: number
  private readonly now: Clock
  private readonly idleSleepMs: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly maxJobs: number | undefined
  private readonly maxTimeMs: number | undefined

  /** Current per-queue slot allocation, keyed by queue name - the live {@link Supervisor.processes}. */
  private readonly allocation = new Map<string, number>()
  private phase: SupervisorState = 'paused'
  private totalProcesses: number
  /** Epoch-ms instant of the last `'auto'` rebalance, or `undefined` if none yet (cooldown gate). */
  private lastBalanceAt: number | undefined

  /**
   * @param workLoop The per-slot drain seam - wrap a real queue with {@link workLoopFor}, or inject a
   *                 fake in tests.
   * @param options  The {@link SupervisorOptions}. `maxProcesses` is the pool size; `balance` and the
   *                 `balance*` knobs govern how it spreads across `queues`.
   * @param pendingSize The load probe the `'auto'` balancer reads - wrap a real queue with
   *                    {@link pendingSizeFor}, or inject a fake. Defaults to reporting `0` (no load),
   *                    which keeps the `'auto'` balancer at the even baseline.
   */
  constructor(workLoop: WorkLoop, options: SupervisorOptions, pendingSize?: PendingSize) {
    if (options.queues.length === 0) {
      throw new Error('Supervisor requires at least one queue.')
    }
    if (options.maxProcesses < 1) {
      throw new Error('Supervisor requires maxProcesses >= 1.')
    }
    this.workLoop = workLoop
    this.pendingSize = pendingSize ?? ((): number => 0)
    this.queues = [...options.queues]
    this.max = options.maxProcesses
    this.min = Math.max(options.minProcesses ?? 1, 0)
    this.balance = options.balance ?? 'off'
    this.maxShift = Math.max(options.balanceMaxShift ?? 1, 1)
    this.cooldownMs = Math.max(options.balanceCooldownMs ?? 0, 0)
    this.now = options.now ?? Date.now
    this.idleSleepMs = Math.max(options.idleSleepMs ?? 1000, 0)
    this.sleep = options.sleep ?? timerSleep
    this.maxJobs = options.maxJobs
    this.maxTimeMs =
      options.maxTimeSeconds === undefined ? undefined : options.maxTimeSeconds * 1000
    this.totalProcesses = this.max
    this.seedAllocation()
  }

  /** The lifecycle phase - `'running'`, `'paused'`, or `'terminated'`. The `status` equivalent. */
  state(): SupervisorState {
    return this.phase
  }

  /** Whether the supervisor is actively dispatching work (i.e. `state() === 'running'`). */
  isRunning(): boolean {
    return this.phase === 'running'
  }

  /**
   * Begin (or resume) dispatching work - the `start` equivalent. Moves the supervisor to `'running'`.
   * A terminated supervisor cannot be restarted; calling `start()` on one throws. Idempotent while
   * already running. Returns `this`.
   */
  start(): this {
    if (this.phase === 'terminated') {
      throw new Error('A terminated Supervisor cannot be restarted.')
    }
    this.phase = 'running'
    return this
  }

  /**
   * Pause dispatching - the `pause` equivalent. The supervisor stays alive but {@link Supervisor.tick}
   * becomes a no-op until {@link Supervisor.continue}; in-flight work-loop calls are not interrupted.
   * No-op (stays paused) if already paused; throws if terminated. Returns `this`.
   */
  pause(): this {
    if (this.phase === 'terminated') {
      throw new Error('A terminated Supervisor cannot be paused.')
    }
    this.phase = 'paused'
    return this
  }

  /**
   * Resume dispatching after a {@link Supervisor.pause} - the `continue` equivalent. Moves the
   * supervisor back to `'running'`. No-op if already running; throws if terminated. Returns `this`.
   */
  continue(): this {
    if (this.phase === 'terminated') {
      throw new Error('A terminated Supervisor cannot be continued.')
    }
    this.phase = 'running'
    return this
  }

  /**
   * Stop the supervisor permanently - the `terminate` equivalent. Moves it to `'terminated'`; further
   * {@link Supervisor.tick}s are no-ops and the lifecycle verbs throw. Idempotent. Returns `this`.
   */
  terminate(): this {
    this.phase = 'terminated'
    return this
  }

  /** The queues this supervisor drains, in priority order - a defensive copy. */
  watching(): string[] {
    return [...this.queues]
  }

  /** Total worker slots currently allocated across all queues - the sum of {@link Supervisor.processes}. */
  processCount(): number {
    return this.totalProcesses
  }

  /**
   * The current per-queue slot allocation as a plain map (queue name → slot count) - the
   * "processes per queue" view. A defensive copy: mutating it does not affect the supervisor.
   */
  processes(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const queue of this.queues) {
      out[queue] = this.allocation.get(queue) ?? 0
    }
    return out
  }

  /** Slots currently allocated to a single queue (`0` if the queue is not watched). */
  processesFor(queue: string): number {
    return this.allocation.get(queue) ?? 0
  }

  /**
   * Resize the worker pool to `n` total slots - the `scale` equivalent - clamped to
   * `[1, maxProcesses]`, then re-spread across the queues using the configured balance strategy. Use
   * this to grow or shrink capacity at runtime. Returns `this`.
   */
  scale(n: number): this {
    this.totalProcesses = Math.min(Math.max(Math.trunc(n), 1), this.max)
    this.distribute(this.totalProcesses)
    return this
  }

  /**
   * Run one round of work - the heart of the supervisor. When `'running'`, this first applies the
   * `'auto'` balancer (subject to the cooldown), then issues one concurrent {@link WorkLoop} call per
   * allocated slot across all queues and folds every result into a single {@link WorkSummary}. When
   * paused or terminated it does no work and returns a zeroed summary. Awaiting the returned promise
   * waits for every slot's drain to settle.
   */
  async tick(): Promise<WorkSummary> {
    if (this.phase !== 'running') return emptySummary()
    if (this.balance === 'auto') this.autoBalance()
    const calls: Promise<WorkSummary>[] = []
    for (const queue of this.queues) {
      const slots = this.allocation.get(queue) ?? 0
      for (let slot = 0; slot < slots; slot += 1) {
        calls.push(this.workLoop(queue))
      }
    }
    const summaries = await Promise.all(calls)
    return sumSummaries(summaries)
  }

  /**
   * Tick repeatedly until the supervisor leaves the `'running'` state - a convenience driver for the
   * `queue:work` loop. Folds every tick's {@link WorkSummary} into a running total. The supervisor must
   * already be {@link Supervisor.start | started}; if it is not running this returns immediately with a
   * zeroed summary.
   *
   * A tick that worked nothing is followed by an idle sleep of {@link SupervisorOptions.idleSleepMs}
   * so an empty queue is polled rather than spun on. The loop ends when the supervisor is paused or
   * terminated, when {@link SupervisorOptions.maxJobs} jobs have been worked, when
   * {@link SupervisorOptions.maxTimeSeconds} has elapsed, or when the optional `shouldContinue`
   * predicate (checked after each tick) returns `false`.
   */
  async run(shouldContinue?: () => boolean): Promise<WorkSummary> {
    const totals = emptySummary()
    const startedAt = this.now()
    const timedOut = (): boolean =>
      this.maxTimeMs !== undefined && this.now() - startedAt >= this.maxTimeMs
    while (this.phase === 'running') {
      const summary = await this.tick()
      totals.processed += summary.processed
      totals.failed += summary.failed
      if (shouldContinue !== undefined && !shouldContinue()) break
      if (this.maxJobs !== undefined && totals.processed + totals.failed >= this.maxJobs) break
      if (timedOut()) break
      if (summary.processed + summary.failed === 0 && this.idleSleepMs > 0) {
        await this.sleep(this.idleSleepMs)
        if (timedOut()) break
      }
    }
    return totals
  }

  /**
   * Force one `'auto'` rebalance immediately, ignoring the cooldown - exposed for tests and manual
   * control. Re-spreads the current pool across the queues weighted by {@link PendingSize}. Returns
   * the resulting per-queue allocation. A no-op for non-`'auto'` strategies (returns the current map).
   */
  rebalance(): Record<string, number> {
    if (this.balance === 'auto') {
      this.applyAutoAllocation()
      this.lastBalanceAt = this.now()
    }
    return this.processes()
  }

  /** Seed the initial allocation from the starting pool size using the configured strategy. */
  private seedAllocation(): void {
    this.distribute(this.totalProcesses)
  }

  /**
   * Spread `total` slots across the queues per the configured {@link BalanceStrategy}. `'off'` loads
   * the whole pool onto the first (highest-priority) queue; `'simple'` and the `'auto'` baseline split
   * evenly (remainder to the earliest queues). `'auto'` then nudges toward load on each
   * {@link Supervisor.tick}; here it only establishes the even starting point.
   */
  private distribute(total: number): void {
    if (this.balance === 'off') {
      this.allocation.clear()
      const [first, ...rest] = this.queues
      this.allocation.set(first!, total)
      for (const queue of rest) this.allocation.set(queue, 0)
      return
    }
    this.distributeEvenly(total)
  }

  /** Split `total` slots as evenly as possible across the queues, remainder to the earliest queues. */
  private distributeEvenly(total: number): void {
    this.allocation.clear()
    const count = this.queues.length
    const base = Math.floor(total / count)
    let remainder = total - base * count
    for (const queue of this.queues) {
      const extra = remainder > 0 ? 1 : 0
      this.allocation.set(queue, base + extra)
      if (remainder > 0) remainder -= 1
    }
  }

  /** Apply the `'auto'` balancer if its cooldown has elapsed, stamping the rebalance instant. */
  private autoBalance(): void {
    const at = this.now()
    if (this.lastBalanceAt !== undefined && at - this.lastBalanceAt < this.cooldownMs) return
    this.applyAutoAllocation()
    this.lastBalanceAt = at
  }

  /**
   * Recompute the allocation for the `'auto'` strategy: the ideal split weights the pool by each
   * queue's {@link PendingSize} (falling back to an even split when no queue reports load), every queue
   * is floored at {@link SupervisorOptions.minProcesses}, and the move per queue is capped at
   * {@link SupervisorOptions.balanceMaxShift} so allocation drifts toward load rather than snapping.
   */
  private applyAutoAllocation(): void {
    const ideal = this.idealAllocation()
    for (const queue of this.queues) {
      const current = this.allocation.get(queue) ?? 0
      const target = ideal.get(queue) ?? 0
      this.allocation.set(queue, this.stepToward(current, target))
    }
  }

  /** Move `current` toward `target` by at most {@link Supervisor.maxShift} slots (the shift cap). */
  private stepToward(current: number, target: number): number {
    const delta = target - current
    if (delta > 0) return current + Math.min(delta, this.maxShift)
    if (delta < 0) return current - Math.min(-delta, this.maxShift)
    return current
  }

  /**
   * The ideal `'auto'` allocation for the current pool: distribute slots above the per-queue floor in
   * proportion to pending load (largest-remainder rounding so the totals add up), or fall back to an
   * even split when total load is zero. Each queue ends at no fewer than its floor.
   */
  private idealAllocation(): Map<string, number> {
    const total = this.totalProcesses
    const count = this.queues.length
    const floor = Math.min(this.min, Math.floor(total / count))
    const reserved = floor * count
    const distributable = Math.max(total - reserved, 0)

    const loads = this.queues.map((queue) => Math.max(this.pendingSize(queue), 0))
    const loadTotal = loads.reduce((sum, load) => sum + load, 0)

    const ideal = new Map<string, number>()
    if (loadTotal === 0 || distributable === 0) {
      // No load signal (or nothing to distribute): fall back to an even spread above the floor.
      const base = Math.floor(distributable / count)
      let remainder = distributable - base * count
      for (const queue of this.queues) {
        const extra = remainder > 0 ? 1 : 0
        ideal.set(queue, floor + base + extra)
        if (remainder > 0) remainder -= 1
      }
      return ideal
    }

    // Proportional split of the distributable slots, largest-remainder rounded to preserve the total.
    // Floor each share first, tracking how many whole slots were assigned so we can hand out the rest.
    const exact = this.queues.map((queue, index) => {
      const share = (loads[index]! / loadTotal) * distributable
      return { queue, remainder: share - Math.floor(share) }
    })
    let assigned = 0
    for (let index = 0; index < this.queues.length; index += 1) {
      const queue = this.queues[index]!
      const share = (loads[index]! / loadTotal) * distributable
      const whole = Math.floor(share)
      ideal.set(queue, floor + whole)
      assigned += whole
    }
    // Hand the remaining slots to the queues with the largest fractional remainders, one at a time.
    // Repeated max-pick (queue counts are tiny) avoids ES2023 `Array#toSorted`.
    let leftover = distributable - assigned
    const claimed = new Set<string>()
    while (leftover > 0) {
      let best: { queue: string; remainder: number } | undefined
      for (const entry of exact) {
        if (claimed.has(entry.queue)) continue
        if (best === undefined || entry.remainder > best.remainder) best = entry
      }
      if (best === undefined) break
      claimed.add(best.queue)
      ideal.set(best.queue, (ideal.get(best.queue) ?? floor) + 1)
      leftover -= 1
    }
    return ideal
  }
}
