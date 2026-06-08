import { describe, expect, it } from 'vitest'

import { Job } from './job'
import { QueueManager } from './manager'
import { ArrayQueue, SyncQueue } from './queue'

import type { FailedJobStore } from './job'

/** A trivial job that records each run into a shared log. */
class RecordingJob extends Job {
  constructor(
    private readonly log: string[],
    private readonly label: string,
  ) {
    super()
  }
  override handle(): void {
    this.log.push(this.label)
  }
}

describe('QueueManager', () => {
  describe('connection resolution', () => {
    it('resolves the built-in sync connection to a SyncQueue', () => {
      const manager = new QueueManager()
      const queue = manager.connection('sync')
      expect(queue).toBeInstanceOf(SyncQueue)
      expect(queue).not.toBeInstanceOf(ArrayQueue)
    })

    it('resolves the built-in array connection to an ArrayQueue', () => {
      const manager = new QueueManager()
      const queue = manager.connection('array')
      expect(queue).toBeInstanceOf(ArrayQueue)
      expect(queue).not.toBeInstanceOf(SyncQueue)
    })

    it('caches the resolved connection (same instance on repeat calls)', () => {
      const manager = new QueueManager()
      expect(manager.connection('array')).toBe(manager.connection('array'))
      expect(manager.connection('sync')).toBe(manager.connection('sync'))
    })

    it('throws for an unknown connection name', () => {
      const manager = new QueueManager()
      expect(() => manager.connection('redis')).toThrow('Queue connection [redis] is not defined.')
    })

    it('forwards the shared failer to the connections it builds', async () => {
      const recorded: { job: Job; error: unknown }[] = []
      const failer: FailedJobStore = {
        log: (job, error) => {
          recorded.push({ job, error })
        },
      }
      const manager = new QueueManager({ failer })
      const sync = manager.connection('sync') as SyncQueue
      expect(sync.failer).toBe(failer)
      const array = manager.connection('array') as ArrayQueue
      expect(array.failer).toBe(failer)
    })

    it('forwards the injected clock to the array connection', async () => {
      const current = 1_000_000
      const manager = new QueueManager({ now: () => current })
      const queue = manager.connection('array') as ArrayQueue
      await queue.later(60, new RecordingJob([], 'a'))
      expect(queue.pop()?.availableAt).toBe(current + 60_000)
    })
  })

  describe('default connection', () => {
    it('defaults to the sync connection when none is configured', () => {
      const manager = new QueueManager()
      expect(manager.getDefaultConnection()).toBe('sync')
      expect(manager.connection()).toBe(manager.connection('sync'))
    })

    it('honours a configured default name', () => {
      const manager = new QueueManager({ default: 'array' })
      expect(manager.getDefaultConnection()).toBe('array')
      expect(manager.connection()).toBe(manager.connection('array'))
    })

    it('push() runs a job inline through the default sync connection', async () => {
      const log: string[] = []
      const manager = new QueueManager()
      await manager.push(new RecordingJob(log, 'a'))
      expect(log).toEqual(['a'])
      expect(manager.connection('array').size()).toBe(0)
    })

    it('push() targets a named connection without running it (array defers)', async () => {
      const log: string[] = []
      const manager = new QueueManager()
      await manager.push(new RecordingJob(log, 'a'), 'array')
      expect(log).toEqual([])
      expect(manager.connection('array').size()).toBe(1)
    })

    it('later() records a delay on a named connection', async () => {
      const current = 1_000_000
      const manager = new QueueManager({ now: () => current })
      await manager.later(90, new RecordingJob([], 'a'), 'array')
      const queued = manager.connection('array').pop()
      expect(queued?.delaySeconds).toBe(90)
      expect(queued?.availableAt).toBe(current + 90_000)
    })
  })

  describe('extend', () => {
    it('registers a custom connection and resolves it', async () => {
      const log: string[] = []
      const manager = new QueueManager()
      const custom = new ArrayQueue()
      manager.extend('custom', () => custom)
      expect(manager.connection('custom')).toBe(custom)
      await manager.push(new RecordingJob(log, 'a'), 'custom')
      expect(custom.size()).toBe(1)
    })

    it('returns this for chaining and re-resolves after replacing a connection', () => {
      const manager = new QueueManager()
      const first = new ArrayQueue()
      const second = new ArrayQueue()
      expect(manager.extend('custom', () => first)).toBe(manager)
      expect(manager.connection('custom')).toBe(first)

      // Replacing the factory drops the cached connection, so the next resolve builds afresh.
      manager.extend('custom', () => second)
      expect(manager.connection('custom')).toBe(second)
    })

    it('accepts connections registered up front via options', () => {
      const custom = new ArrayQueue()
      const manager = new QueueManager({ connections: { custom: () => custom } })
      expect(manager.connection('custom')).toBe(custom)
      expect(manager.connection('custom')).toBe(custom) // cached
    })
  })
})
