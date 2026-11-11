/**
 * The shared test harness for the `@plinthjs/redis` suites - a deterministic, in-process stand-in for
 * `node:net.Socket` so the whole client is exercisable without a live Redis. {@link FakeSocket}
 * records every write (so assertions can inspect the exact bytes sent) and pushes inbound RESP
 * bytes by firing the `'data'` listener exactly as the kernel would. {@link FakeSocket.respondWith}
 * scripts replies ahead of time - each subsequent write dequeues one and delivers it on a
 * microtask - which is what lets the cursor-driven `*scanIterator` helpers run unattended.
 *
 * Test-only: imported by the `*.test.ts` files, never exported from the package entry point.
 */

import { RedisConnection } from './connection'

import type { RedisConnectionConfig, SocketFactory, SocketLike } from './connection'

/** Yield to the microtask queue so a settled command can resume the next dependent write. */
export async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

/**
 * A fake {@link SocketLike} - the deterministic stand-in for `node:net.Socket` that makes the whole
 * client testable without a live Redis. It records every {@link FakeSocket.write} (so assertions can
 * inspect the exact bytes sent), and {@link FakeSocket.reply}/{@link FakeSocket.emit} push inbound
 * bytes by firing the `'data'` listener, exactly as the kernel would. It fires `'connect'` as soon as
 * a `'connect'` listener attaches, simulating an already-reachable server.
 */
export class FakeSocket implements SocketLike {
  /** Every buffer handed to {@link write}, in order. */
  readonly writes: Buffer[] = []
  /** `true` once {@link end} has been called. */
  ended = false
  /** `true` once {@link destroy} has been called. */
  destroyed = false

  private readonly listeners = new Map<string, ((...args: never[]) => void)[]>()
  private readonly scripted: string[] = []

  write(data: Buffer): boolean {
    this.writes.push(data)
    const next = this.scripted.shift()
    if (next !== undefined) {
      queueMicrotask(() => {
        this.reply(next)
      })
    }
    return true
  }

  on(event: string, listener: (...args: never[]) => void): this {
    const bucket = this.listeners.get(event) ?? []
    bucket.push(listener)
    this.listeners.set(event, bucket)
    // Mimic a reachable server: connect resolves as soon as someone is listening.
    if (event === 'connect') this.emit('connect')
    return this
  }

  off(event: string, listener: (...args: never[]) => void): this {
    const bucket = this.listeners.get(event)
    if (bucket)
      this.listeners.set(
        event,
        bucket.filter((fn) => fn !== listener),
      )
    return this
  }

  end(): void {
    this.ended = true
  }

  destroy(): void {
    this.destroyed = true
  }

  /** Fire every listener registered for `event` with `args`. */
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) {
      ;(listener as (...a: unknown[]) => void)(...args)
    }
  }

  /** Push a raw RESP reply string to the connection by firing a `'data'` event. */
  reply(resp: string): void {
    this.emit('data', Buffer.from(resp, 'utf8'))
  }

  /**
   * Script replies in advance: each subsequent {@link write} dequeues the next payload and delivers
   * it on a microtask, simulating a server that answers every command - the seam the cursor-driven
   * iterator tests rely on, where the client decides how many commands it sends.
   */
  respondWith(...replies: string[]): void {
    this.scripted.push(...replies)
  }

  /** All bytes written so far, concatenated to a string - for byte-level assertions. */
  written(): string {
    return Buffer.concat(this.writes).toString('utf8')
  }

  /** The bytes of the Nth write (0-based) as a string. */
  writeAt(index: number): string {
    return (this.writes[index] ?? Buffer.alloc(0)).toString('utf8')
  }
}

/** Build a connection wired to a fresh {@link FakeSocket}, returning both. */
export function makeConnection(config: Omit<RedisConnectionConfig, 'socketFactory'> = {}): {
  connection: RedisConnection
  socket: FakeSocket
} {
  const socket = new FakeSocket()
  const socketFactory: SocketFactory = () => socket
  const connection = new RedisConnection({ ...config, socketFactory })
  return { connection, socket }
}

/** A throwaway {@link FakeSocket} for manager tests that never exchange real traffic. */
export function fakeSocket(): FakeSocket {
  return new FakeSocket()
}
