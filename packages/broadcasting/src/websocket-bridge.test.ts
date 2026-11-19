import { decodeFrames, encodeFrame, OPCODES, WebSocketServer } from '@plinthjs/websockets'
import { describe, expect, it } from 'vitest'

import { BroadcastManager, broadcast, broadcastNow, PrivateChannel, WebSocketBroadcaster } from '.'

import type { BroadcastJob, ShouldBroadcast } from '.'
import type { SocketLike } from '@plinthjs/websockets'

/** A socket that records written frames; no network. */
class FakeSocket implements SocketLike {
  readonly written: Buffer[] = []
  private readonly listeners = new Map<string, ((...args: never[]) => void)[]>()
  write(buffer: Buffer): void {
    this.written.push(buffer)
  }
  end(): void {}
  on(event: string, listener: (...args: never[]) => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
  }
  emit(text: string): void {
    for (const l of this.listeners.get('data') ?? []) {
      ;(l as (chunk: Buffer) => void)(encodeFrame(OPCODES.text, text, { mask: true }))
    }
  }
  messages(): { event: string; channel?: string; data?: unknown }[] {
    return decodeFrames(Buffer.concat(this.written))
      .frames.filter((f) => f.opcode === OPCODES.text)
      .map((f) => JSON.parse(f.payload.toString('utf8')))
  }
}

class OrderShipped implements ShouldBroadcast {
  broadcastOn(): PrivateChannel {
    return new PrivateChannel('orders.1')
  }
  broadcastAs(): string {
    return 'order.shipped'
  }
  broadcastWith(): Record<string, unknown> {
    return { id: 7 }
  }
}

function recordingQueue(): { jobs: BroadcastJob[]; push: (job: BroadcastJob) => void } {
  const jobs: BroadcastJob[] = []
  return { jobs, push: (job) => void jobs.push(job) }
}

describe('WebSocketBroadcaster', () => {
  it('delivers a broadcast event to a subscribed websocket connection', async () => {
    const server = new WebSocketServer()
    const socket = new FakeSocket()
    server.handleConnection(socket)
    socket.emit(
      JSON.stringify({ event: 'pusher:subscribe', data: { channel: 'private-orders.1' } }),
    )
    const other = new FakeSocket()
    server.handleConnection(other)

    const manager = new BroadcastManager({
      default: 'ws',
      drivers: { ws: () => new WebSocketBroadcaster(server) },
    })
    await manager.broadcast(new OrderShipped())

    expect(socket.messages().at(-1)).toEqual({
      event: 'order.shipped',
      channel: 'private-orders.1',
      data: { id: 7 },
    })
    // A connection that did not subscribe receives nothing but the handshake.
    expect(other.messages().map((m) => m.event)).toEqual(['pusher:connection_established'])
  })
})

describe('broadcast vs broadcastNow with a queue', () => {
  it('queues a plain event and publishes only when the job runs', async () => {
    const published: string[] = []
    const queue = recordingQueue()
    const driver = { broadcast: (_c: unknown, event: string) => void published.push(event) }

    await broadcast(new OrderShipped(), driver, queue)

    expect(published).toEqual([])
    expect(queue.jobs.map((j) => j.event)).toEqual(['order.shipped'])
    await queue.jobs[0]!.handle()
    expect(published).toEqual(['order.shipped'])
  })

  it('broadcastNow bypasses the queue', async () => {
    const published: string[] = []
    const queue = recordingQueue()
    const driver = { broadcast: (_c: unknown, event: string) => void published.push(event) }

    await broadcast(broadcastNow(new OrderShipped()), driver, queue)

    expect(published).toEqual(['order.shipped'])
    expect(queue.jobs).toEqual([])
  })

  it('the manager applies its configured queue the same way', async () => {
    const queue = recordingQueue()
    const manager = new BroadcastManager({ default: 'array', queue })

    await manager.broadcast(new OrderShipped())
    await manager.broadcast(broadcastNow(new OrderShipped()))

    expect(queue.jobs).toHaveLength(1)
    const fake = manager.driver() as unknown as { broadcasts(): unknown[] }
    expect(fake.broadcasts()).toHaveLength(1)
    await queue.jobs[0]!.handle()
    expect(fake.broadcasts()).toHaveLength(2)
  })

  it('stays inline when no queue is configured', async () => {
    const manager = new BroadcastManager({ default: 'array' })
    await manager.broadcast(new OrderShipped())
    expect((manager.driver() as unknown as { broadcasts(): unknown[] }).broadcasts()).toHaveLength(
      1,
    )
  })
})
