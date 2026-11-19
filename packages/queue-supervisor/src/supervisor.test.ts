import { describe, expect, it } from 'vitest'

import { MasterSupervisor } from './master'
import { MetricsRecorder } from './metrics'
import { pendingSizeFor, Supervisor, workLoopFor } from './supervisor'

import * as queueSupervisor from '.'

import type { WorkLoop } from './supervisor'
import type { Queue, WorkSummary } from '@plinthjs/queue'

/**
 * A fake {@link WorkLoop} that records every queue it was asked to drain and returns a scripted
 * summary, so a supervisor can be driven without a real queue or processes. {@link calls} preserves
 * call order; {@link countFor} tallies per queue (the per-tick "slots dispatched" for that queue).
 */
class FakeWorkLoop {
  readonly calls: string[] = []

  constructor(private readonly summary: WorkSummary = { processed: 1, failed: 0 }) {}

  readonly loop: WorkLoop = (queue: string): Promise<WorkSummary> => {
    this.calls.push(queue)
    return Promise.resolve(this.summary)
  }

  countFor(queue: string): number {
    return this.calls.filter((name) => name === queue).length
  }

  reset(): void {
    this.calls.length = 0
  }
}

/** Build a single-queue {@link Supervisor} over a fresh {@link FakeWorkLoop}, returning both. */
function makeSupervisor(queue: string, max: number): { fake: FakeWorkLoop; sup: Supervisor } {
  const fake = new FakeWorkLoop()
  const sup = new Supervisor(fake.loop, { queues: [queue], maxProcesses: max })
  return { fake, sup }
}

describe('Supervisor', () => {
  describe('work dispatch via the injected work loop', () => {
    it('drains the configured queue once per allocated slot and folds the summary', async () => {
      const fake = new FakeWorkLoop({ processed: 2, failed: 1 })
      const supervisor = new Supervisor(fake.loop, { queues: ['emails'], maxProcesses: 3 })
      supervisor.start()

      const summary = await supervisor.tick()

      // 3 slots, all on the single queue (balance 'off' default), each returning {2,1}.
      expect(fake.countFor('emails')).toBe(3)
      expect(summary).toEqual({ processed: 6, failed: 3 })
    })

    it('does no work and returns a zeroed summary before start()', async () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, { queues: ['emails'], maxProcesses: 3 })

      const summary = await supervisor.tick()

      expect(fake.calls).toEqual([])
      expect(summary).toEqual({ processed: 0, failed: 0 })
    })

    it('run() loops ticks until the predicate stops it, accumulating the totals', async () => {
      const fake = new FakeWorkLoop({ processed: 1, failed: 0 })
      const supervisor = new Supervisor(fake.loop, { queues: ['q'], maxProcesses: 2 })
      supervisor.start()

      let ticks = 0
      const totals = await supervisor.run(() => {
        ticks += 1
        return ticks < 3
      })

      // 3 ticks * 2 slots = 6 drains, each processing one job.
      expect(ticks).toBe(3)
      expect(totals).toEqual({ processed: 6, failed: 0 })
    })
  })

  describe('process allocation per queue', () => {
    it("balance 'off' loads the whole pool onto the first queue", () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, {
        queues: ['high', 'low'],
        maxProcesses: 5,
        balance: 'off',
      })

      expect(supervisor.processes()).toEqual({ high: 5, low: 0 })
      expect(supervisor.processCount()).toBe(5)
    })

    it("balance 'simple' splits the pool evenly (remainder to earlier queues)", () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, {
        queues: ['a', 'b', 'c'],
        maxProcesses: 5,
        balance: 'simple',
      })

      // 5 across 3 → 2,2,1.
      expect(supervisor.processes()).toEqual({ a: 2, b: 2, c: 1 })
      expect(supervisor.processesFor('a')).toBe(2)
    })
  })

  describe('scale', () => {
    it('resizes the pool and re-spreads across queues', () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, {
        queues: ['a', 'b'],
        maxProcesses: 8,
        balance: 'simple',
      })
      expect(supervisor.processCount()).toBe(8)

      supervisor.scale(4)

      expect(supervisor.processCount()).toBe(4)
      expect(supervisor.processes()).toEqual({ a: 2, b: 2 })
    })

    it('clamps to [1, maxProcesses]', () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, { queues: ['a'], maxProcesses: 6 })

      supervisor.scale(100)
      expect(supervisor.processCount()).toBe(6)

      supervisor.scale(0)
      expect(supervisor.processCount()).toBe(1)
    })

    it('changes how many slots a tick dispatches', async () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, { queues: ['q'], maxProcesses: 4 })
      supervisor.start()
      supervisor.scale(2)

      await supervisor.tick()

      expect(fake.countFor('q')).toBe(2)
      expect(supervisor.processCount()).toBe(2)
    })
  })

  describe('auto-balancing by pending load', () => {
    it('shifts allocation toward the busier queue', () => {
      const fake = new FakeWorkLoop()
      const load: Record<string, number> = { a: 30, b: 10 }
      const supervisor = new Supervisor(
        fake.loop,
        { queues: ['a', 'b'], maxProcesses: 4, balance: 'auto', balanceMaxShift: 10 },
        (queue) => load[queue] ?? 0,
      )
      // Even baseline before any rebalance.
      expect(supervisor.processes()).toEqual({ a: 2, b: 2 })

      supervisor.rebalance()

      // Floor 1 each, 2 distributable weighted 30:10 → a gets both → a:3, b:1.
      expect(supervisor.processes()).toEqual({ a: 3, b: 1 })
      expect(supervisor.processesFor('a')).toBeGreaterThan(supervisor.processesFor('b'))
    })

    it('respects balanceMaxShift, drifting toward the ideal over several rebalances', () => {
      const fake = new FakeWorkLoop()
      const load: Record<string, number> = { a: 100, b: 0 }
      const supervisor = new Supervisor(
        fake.loop,
        { queues: ['a', 'b'], maxProcesses: 6, balance: 'auto', balanceMaxShift: 1 },
        (queue) => load[queue] ?? 0,
      )
      // Even baseline 3,3; ideal under this load is 5,1.
      expect(supervisor.processes()).toEqual({ a: 3, b: 3 })

      supervisor.rebalance()
      // One step capped at 1 slot per queue: 3→4, 3→2 (not yet 5,1).
      expect(supervisor.processes()).toEqual({ a: 4, b: 2 })

      supervisor.rebalance()
      expect(supervisor.processes()).toEqual({ a: 5, b: 1 })
    })

    it('honours the balance cooldown using the injected clock', () => {
      const fake = new FakeWorkLoop()
      let current = 0
      const load: Record<string, number> = { a: 100, b: 0 }
      const supervisor = new Supervisor(
        fake.loop,
        {
          queues: ['a', 'b'],
          maxProcesses: 6,
          balance: 'auto',
          balanceMaxShift: 10,
          balanceCooldownMs: 1000,
          now: () => current,
        },
        (queue) => load[queue] ?? 0,
      )
      supervisor.start()

      void supervisor.tick() // first tick rebalances at t=0 → ideal 5,1
      expect(supervisor.processes()).toEqual({ a: 5, b: 1 })

      // Flip the load, but tick again within the cooldown: allocation must NOT move.
      load['a'] = 0
      load['b'] = 100
      current = 500
      void supervisor.tick()
      expect(supervisor.processes()).toEqual({ a: 5, b: 1 })

      // Past the cooldown it rebalances toward the new load.
      current = 1500
      void supervisor.tick()
      expect(supervisor.processes()).toEqual({ a: 1, b: 5 })
    })

    it('falls back to an even spread when no queue reports load', () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(
        fake.loop,
        { queues: ['a', 'b'], maxProcesses: 4, balance: 'auto', balanceMaxShift: 10 },
        () => 0,
      )

      supervisor.rebalance()

      expect(supervisor.processes()).toEqual({ a: 2, b: 2 })
      expect(supervisor.processCount()).toBe(4)
    })
  })

  describe('lifecycle state transitions', () => {
    it('starts paused, runs after start(), and reports isRunning()', () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, { queues: ['q'], maxProcesses: 1 })
      expect(supervisor.state()).toBe('paused')
      expect(supervisor.isRunning()).toBe(false)

      supervisor.start()
      expect(supervisor.state()).toBe('running')
      expect(supervisor.isRunning()).toBe(true)
    })

    it('pause() halts dispatching and continue() resumes it', async () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, { queues: ['q'], maxProcesses: 2 })
      supervisor.start()

      supervisor.pause()
      expect(supervisor.state()).toBe('paused')
      await supervisor.tick()
      expect(fake.calls).toEqual([]) // no work while paused

      supervisor.continue()
      expect(supervisor.state()).toBe('running')
      await supervisor.tick()
      expect(fake.countFor('q')).toBe(2)
    })

    it('terminate() stops permanently and blocks restart', async () => {
      const fake = new FakeWorkLoop()
      const supervisor = new Supervisor(fake.loop, { queues: ['q'], maxProcesses: 2 })
      supervisor.start()

      supervisor.terminate()
      expect(supervisor.state()).toBe('terminated')
      await supervisor.tick()
      expect(fake.calls).toEqual([])
      expect(() => supervisor.start()).toThrow('terminated')
    })
  })

  describe('construction guards', () => {
    it('rejects an empty queue list', () => {
      const fake = new FakeWorkLoop()
      expect(() => new Supervisor(fake.loop, { queues: [], maxProcesses: 1 })).toThrow('queue')
    })

    it('rejects a non-positive maxProcesses', () => {
      const fake = new FakeWorkLoop()
      expect(() => new Supervisor(fake.loop, { queues: ['q'], maxProcesses: 0 })).toThrow(
        'maxProcesses',
      )
    })
  })
})

describe('workLoopFor / pendingSizeFor', () => {
  it('workLoopFor delegates to the queue driver work()', async () => {
    let drained = 0
    const driver = {
      work: (): Promise<WorkSummary> => {
        drained += 1
        return Promise.resolve({ processed: 4, failed: 1 })
      },
    }
    const loop = workLoopFor(driver)

    expect(await loop('any')).toEqual({ processed: 4, failed: 1 })
    expect(drained).toBe(1)
  })

  it('pendingSizeFor reads the queue size()', () => {
    let size = 7
    const queue = {
      push: (): Promise<void> => Promise.resolve(),
      later: (): Promise<void> => Promise.resolve(),
      size: (): number => size,
      pop: (): undefined => undefined,
    }
    const probe = pendingSizeFor(queue)

    expect(probe('q')).toBe(7)
    size = 2
    expect(probe('q')).toBe(2)
  })
})

describe('MasterSupervisor', () => {
  it('aggregates state across children', () => {
    const a = makeSupervisor('a', 1)
    const b = makeSupervisor('b', 1)
    const master = new MasterSupervisor({ a: a.sup, b: b.sup })

    // Both paused → paused.
    expect(master.state()).toBe('paused')

    // Any running → running.
    a.sup.start()
    expect(master.state()).toBe('running')
    expect(master.states()).toEqual({ a: 'running', b: 'paused' })

    // All terminated → terminated.
    master.terminate()
    expect(master.state()).toBe('terminated')
  })

  it('starts and terminates every child via the fan-out', () => {
    const a = makeSupervisor('a', 1)
    const b = makeSupervisor('b', 1)
    const master = new MasterSupervisor().add('a', a.sup).add('b', b.sup)

    master.start()
    expect(a.sup.state()).toBe('running')
    expect(b.sup.state()).toBe('running')

    master.terminate()
    expect(a.sup.state()).toBe('terminated')
    expect(b.sup.state()).toBe('terminated')
  })

  it('pause()/continue() fan out to all children', () => {
    const a = makeSupervisor('a', 1)
    const b = makeSupervisor('b', 1)
    const master = new MasterSupervisor({ a: a.sup, b: b.sup }).start()

    master.pause()
    expect(master.states()).toEqual({ a: 'paused', b: 'paused' })

    master.continue()
    expect(master.states()).toEqual({ a: 'running', b: 'running' })
  })

  it('ticks every child once and folds their summaries', async () => {
    const a = makeSupervisor('a', 2)
    const b = makeSupervisor('b', 3)
    const master = new MasterSupervisor({ a: a.sup, b: b.sup }).start()

    const summary = await master.tick()

    // a: 2 slots, b: 3 slots, each drain returns {1,0}.
    expect(a.fake.countFor('a')).toBe(2)
    expect(b.fake.countFor('b')).toBe(3)
    expect(summary).toEqual({ processed: 5, failed: 0 })
  })

  it('reports combined process count and per-queue allocation', () => {
    const a = makeSupervisor('shared', 2)
    const b = makeSupervisor('shared', 3)
    const master = new MasterSupervisor({ a: a.sup, b: b.sup })

    expect(master.processCount()).toBe(5)
    // Both watch the same queue name → counts sum.
    expect(master.processes()).toEqual({ shared: 5 })
  })

  it('exposes registered children by name and size', () => {
    const a = makeSupervisor('a', 1)
    const master = new MasterSupervisor({ a: a.sup })

    expect(master.size()).toBe(1)
    expect(master.names()).toEqual(['a'])
    expect(master.supervisor('a')).toBe(a.sup)
    expect(master.supervisor('missing')).toBeUndefined()
    expect(master.supervisors()).toEqual([a.sup])
  })
})

describe('MetricsRecorder', () => {
  it('records processed/failed counts per queue and overall', () => {
    const metrics = new MetricsRecorder({ now: () => 0 })
    metrics
      .recordJob({ queue: 'emails', runtimeMs: 100, status: 'processed' })
      .recordJob({ queue: 'emails', runtimeMs: 200, status: 'failed' })
      .recordJob({ queue: 'reports', runtimeMs: 50, status: 'processed' })

    expect(metrics.processed('emails')).toBe(1)
    expect(metrics.failed('emails')).toBe(1)
    expect(metrics.processed()).toBe(2)
    expect(metrics.failed()).toBe(1)
    expect(metrics.total()).toBe(3)
  })

  it('computes average runtime per queue and overall', () => {
    const metrics = new MetricsRecorder({ now: () => 0 })
    metrics
      .recordJob({ queue: 'emails', runtimeMs: 100, status: 'processed' })
      .recordJob({ queue: 'emails', runtimeMs: 300, status: 'processed' })
      .recordJob({ queue: 'reports', runtimeMs: 1000, status: 'processed' })

    expect(metrics.averageRuntime('emails')).toBe(200)
    expect(metrics.averageRuntime('reports')).toBe(1000)
    // Overall mean of 100, 300, 1000.
    expect(metrics.averageRuntime()).toBeCloseTo(466.6666, 3)
  })

  it('computes average wait, ignoring outcomes without a wait', () => {
    const metrics = new MetricsRecorder({ now: () => 0 })
    metrics
      .recordJob({ queue: 'emails', runtimeMs: 10, status: 'processed', waitMs: 200 })
      .recordJob({ queue: 'emails', runtimeMs: 10, status: 'processed', waitMs: 600 })
      .recordJob({ queue: 'emails', runtimeMs: 10, status: 'processed' }) // no wait

    expect(metrics.averageWait('emails')).toBe(400)
    // A queue with no reported waits averages to 0, not NaN.
    metrics.recordJob({ queue: 'reports', runtimeMs: 5, status: 'processed' })
    expect(metrics.averageWait('reports')).toBe(0)
  })

  it('computes throughput per minute over the window using a fixed clock', () => {
    let current = 0
    const metrics = new MetricsRecorder({ now: () => current, throughputWindowMs: 60_000 })

    // Three jobs at t=0.
    metrics.recordJob({ queue: 'q', runtimeMs: 10, status: 'processed' })
    metrics.recordJob({ queue: 'q', runtimeMs: 10, status: 'processed' })
    metrics.recordJob({ queue: 'q', runtimeMs: 10, status: 'failed' })

    // Still inside the 60s window → 3 jobs / minute.
    current = 30_000
    expect(metrics.throughput('q')).toBe(3)
    expect(metrics.throughput()).toBe(3)

    // Past the window → the early jobs no longer count.
    current = 120_000
    expect(metrics.throughput('q')).toBe(0)
  })

  it('normalises throughput to a per-minute rate for a sub-minute window', () => {
    let current = 0
    const metrics = new MetricsRecorder({ now: () => current, throughputWindowMs: 30_000 })
    metrics.recordJob({ queue: 'q', runtimeMs: 1, status: 'processed' })
    metrics.recordJob({ queue: 'q', runtimeMs: 1, status: 'processed' })

    // 2 jobs in a 30s window → 4 jobs/minute.
    current = 10_000
    expect(metrics.throughput('q')).toBe(4)
    expect(metrics.throughput()).toBe(4)
  })

  it('forQueue() returns the full per-queue figures', () => {
    const metrics = new MetricsRecorder({ now: () => 0 })
    metrics
      .recordJob({ queue: 'emails', runtimeMs: 100, status: 'processed', waitMs: 50 })
      .recordJob({ queue: 'emails', runtimeMs: 300, status: 'failed', waitMs: 150 })

    const figures = metrics.forQueue('emails')
    expect(figures).toMatchObject({
      queue: 'emails',
      processed: 1,
      failed: 1,
      averageRuntimeMs: 200,
      averageWaitMs: 100,
    })
    expect(figures.throughputPerMinute).toBe(2)
  })

  it('forQueue() zeroes an unknown queue rather than throwing', () => {
    const metrics = new MetricsRecorder({ now: () => 0 })
    const figures = metrics.forQueue('nope')
    expect(figures.processed).toBe(0)
    expect(figures.averageRuntimeMs).toBe(0)
    expect(figures.throughputPerMinute).toBe(0)
  })

  it('snapshot() captures every queue plus cross-queue totals at the clock instant', () => {
    let current = 0
    const metrics = new MetricsRecorder({ now: () => current })
    metrics
      .recordJob({ queue: 'emails', runtimeMs: 100, status: 'processed' })
      .recordJob({ queue: 'reports', runtimeMs: 200, status: 'failed' })

    current = 5000
    const snap = metrics.snapshot()

    expect(snap.at).toBe(5000)
    expect(snap.overall.processed).toBe(1)
    expect(snap.overall.failed).toBe(1)
    expect(Object.keys(snap.queues)).toEqual(['emails', 'reports'])
    expect(snap.queues['emails']?.processed).toBe(1)
    expect(snap.queues['reports']?.failed).toBe(1)
  })

  it('lists queues in first-seen order', () => {
    const metrics = new MetricsRecorder({ now: () => 0 })
    metrics.recordJob({ queue: 'b', runtimeMs: 1, status: 'processed' })
    metrics.recordJob({ queue: 'a', runtimeMs: 1, status: 'processed' })
    metrics.recordJob({ queue: 'b', runtimeMs: 1, status: 'processed' })

    expect(metrics.queues()).toEqual(['b', 'a'])
    expect(metrics.total()).toBe(3)
  })
})

describe('@plinthjs/queue-supervisor barrel', () => {
  it('exposes the version', () => {
    expect(queueSupervisor.VERSION).toBe('0.1.0')
  })

  it('re-exports the public API', () => {
    expect(typeof queueSupervisor.Supervisor).toBe('function')
    expect(typeof queueSupervisor.MasterSupervisor).toBe('function')
    expect(typeof queueSupervisor.MetricsRecorder).toBe('function')
    expect(typeof queueSupervisor.workLoopFor).toBe('function')
    expect(typeof queueSupervisor.pendingSizeFor).toBe('function')
  })
})

/** A work loop that returns scripted summaries, then idle ones. */
function scripted(...summaries: WorkSummary[]): WorkLoop {
  let i = 0
  return () => Promise.resolve(summaries[i++] ?? { processed: 0, failed: 0 })
}

describe('Supervisor.run idle polling and stop options', () => {
  it('sleeps for the idle interval after an empty tick instead of spinning', async () => {
    const sleeps: number[] = []
    const supervisor = new Supervisor(scripted({ processed: 1, failed: 0 }), {
      queues: ['q'],
      maxProcesses: 1,
      idleSleepMs: 250,
      sleep: (ms) => {
        sleeps.push(ms)
        if (sleeps.length === 3) supervisor.terminate()
        return Promise.resolve()
      },
    })
    supervisor.start()

    const totals = await supervisor.run()

    expect(totals).toEqual({ processed: 1, failed: 0 })
    expect(sleeps).toEqual([250, 250, 250])
  })

  it('does not sleep while jobs are being found', async () => {
    const sleeps: number[] = []
    const loop = scripted(...Array.from({ length: 3 }, () => ({ processed: 1, failed: 0 })))
    const supervisor = new Supervisor(loop, {
      queues: ['q'],
      maxProcesses: 1,
      maxJobs: 3,
      sleep: (ms) => {
        sleeps.push(ms)
        return Promise.resolve()
      },
    })
    supervisor.start()
    await supervisor.run()
    expect(sleeps).toEqual([])
  })

  it('stops after maxJobs processed or failed jobs', async () => {
    const supervisor = new Supervisor(() => Promise.resolve({ processed: 1, failed: 1 }), {
      queues: ['q'],
      maxProcesses: 1,
      maxJobs: 5,
      sleep: () => Promise.resolve(),
    })
    supervisor.start()
    const totals = await supervisor.run()
    expect(totals).toEqual({ processed: 3, failed: 3 })
  })

  it('stops after maxTimeSeconds on the injected clock', async () => {
    let at = 0
    const supervisor = new Supervisor(() => Promise.resolve({ processed: 0, failed: 0 }), {
      queues: ['q'],
      maxProcesses: 1,
      maxTimeSeconds: 3,
      idleSleepMs: 1000,
      now: () => at,
      sleep: (ms) => {
        at += ms
        return Promise.resolve()
      },
    })
    supervisor.start()
    await supervisor.run()
    expect(at).toBe(3000)
  })
})

describe('workLoopFor queue names', () => {
  it('routes each configured queue name to its own driver', async () => {
    const worked: string[] = []
    const driver = (name: string, processed: number): { work: () => Promise<WorkSummary> } => ({
      work: () => {
        worked.push(name)
        return Promise.resolve({ processed, failed: 0 })
      },
    })
    const loop = workLoopFor({ high: driver('high', 2), low: driver('low', 1) })
    const supervisor = new Supervisor(loop, {
      queues: ['high', 'low'],
      maxProcesses: 2,
      balance: 'simple',
    })
    supervisor.start()

    const summary = await supervisor.tick()

    expect(worked).toEqual(['high', 'low'])
    expect(summary).toEqual({ processed: 3, failed: 0 })
  })

  it('accepts a resolver function and throws for an unknown name', async () => {
    const loop = workLoopFor((name) =>
      name === 'known' ? { work: () => Promise.resolve({ processed: 1, failed: 0 }) } : undefined,
    )
    await expect(loop('known')).resolves.toEqual({ processed: 1, failed: 0 })
    expect(() => loop('other')).toThrow('No queue is configured for [other]')
  })
})

function sized(n: number): Queue {
  return {
    push: () => Promise.resolve(),
    later: () => Promise.resolve(),
    size: () => n,
    pop: () => void 0,
  }
}

describe('pendingSizeFor queue names', () => {
  it('reads each named queue from a record and reports 0 for an unknown name', () => {
    const probe = pendingSizeFor({ high: sized(5), low: sized(2) })
    expect(probe('high')).toBe(5)
    expect(probe('low')).toBe(2)
    expect(probe('missing')).toBe(0)
  })
})
