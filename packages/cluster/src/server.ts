/**
 * `ClusterServer` - serves a warm {@link ClusterWorker} over Node's built-in `node:http`, the conventional
 * Cluster *server* (the `swoole:start` / `frankenphp` equivalent, here over plain `node:http`). It
 * reuses `@plinthjs/http`'s {@link serve}/{@link createServer} adapter verbatim: that adapter drains a
 * Node request into a {@link Request}, calls `.handle(request)`, and flushes the {@link Response}.
 * Because an {@link ClusterWorker} exposes the very same `handle(request): Promise<Response>` contract
 * as an {@link HttpKernel}, the worker is dropped in where the kernel would go - so every served
 * request flows through the worker's warm-boot + per-request-flush path.
 *
 * Single-process mode (`workers: 1`) is the default and is all the tests use - no real socket or
 * cluster is touched until {@link ClusterServer.start} is called. For `workers > 1` the primary uses
 * `node:cluster` to fork children that each boot their own warm worker over the shared listening
 * socket; the cluster path is a thin, guarded wrapper that never forks under a test runner.
 */
import { createServer as createHttpServer } from 'node:http'

import { createServer, serve } from '@plinthjs/http'

import type { ClusterWorker } from './worker'
import type { HttpKernel, Request, Response } from '@plinthjs/http'
import type { Server } from 'node:http'

/** Anything exposing the kernel's `handle(request)` contract - both {@link HttpKernel} and worker. */
interface RequestHandler {
  handle(request: Request): Promise<Response>
}

/**
 * Present a {@link RequestHandler} (the worker) to the `@plinthjs/http` adapter, whose signatures are
 * typed against the concrete {@link HttpKernel}. The adapter only ever calls `.handle(request)`, so a
 * worker is a faithful stand-in; {@link HttpKernel}'s private fields merely make the structural match
 * nominal, so the assignment is bridged here in one place rather than with a scattered inline cast.
 */
function asKernel(handler: RequestHandler): HttpKernel {
  return handler as unknown as HttpKernel
}

/** Options for {@link ClusterServer.start}. */
export interface ClusterServeOptions {
  /** Port to listen on (`0` binds an ephemeral port, useful for tests). Defaults to `8000`. */
  port?: number
  /** Host/interface to bind. Defaults to `node:http`'s own default when omitted. */
  host?: string
  /**
   * Number of worker processes. `1` (the default) serves in-process - no `node:cluster`. Greater
   * than `1` forks that many children via `node:cluster`, each running a warm worker over the shared
   * socket. Forking is additionally guarded so it never happens under a test runner.
   */
  workers?: number
  /**
   * Which process runs the worker's {@link ClusterWorker.onTick tick} tasks when `workers > 1`:
   * `'every-worker'` (default, each child ticks, so a task runs N times per interval),
   * `'first-worker'` (exactly one child at a time; a replacement takes over if it dies) or
   * `'primary'` (the primary boots its own warm worker just to tick and serves nothing). Single-process
   * mode always ticks in the one process.
   */
  ticks?: 'every-worker' | 'first-worker' | 'primary'
  /** Backoff and crash-loop limits for re-forking exited children. See {@link RestartPolicy}. */
  restart?: RestartPolicy
  /** Called once with the error when the crash-loop breaker trips. Default: log it and exit non-zero. */
  onFatal?: (error: Error) => void
}

/** Limits for re-forking exited workers. */
export interface RestartPolicy {
  /** First re-fork delay in ms; doubles with each restart in the window. Default `500`. */
  baseDelayMs?: number
  /** Cap for the doubled delay. Default `30000`. */
  maxDelayMs?: number
  /** Restarts allowed within `windowMs` before the circuit breaker trips. Default `5`. */
  maxRestarts?: number
  /** Sliding window for counting restarts, in ms. Default `60000`. */
  windowMs?: number
}

/** Thrown (and passed to `onFatal`) when children keep exiting faster than the policy allows. */
export class ClusterCrashLoopError extends Error {
  override readonly name = 'ClusterCrashLoopError'

  constructor(
    readonly restarts: number,
    readonly windowMs: number,
  ) {
    super(
      `Cluster workers exited ${String(restarts)} times within ${String(windowMs)}ms; giving up instead of restarting them forever. Check the worker's startup logs.`,
    )
  }
}

/**
 * Decides when (and whether) to re-fork an exited child: exponential backoff, plus a circuit
 * breaker that throws {@link ClusterCrashLoopError} once more than `maxRestarts` restarts fall in
 * the sliding window. Pure and clock-injected so it is testable without forking.
 */
export class RestartGuard {
  private readonly times: number[] = []
  private readonly baseDelayMs: number
  private readonly maxDelayMs: number
  private readonly maxRestarts: number
  private readonly windowMs: number

  constructor(
    policy: RestartPolicy = {},
    private readonly now: () => number = Date.now,
  ) {
    this.baseDelayMs = policy.baseDelayMs ?? 500
    this.maxDelayMs = policy.maxDelayMs ?? 30_000
    this.maxRestarts = policy.maxRestarts ?? 5
    this.windowMs = policy.windowMs ?? 60_000
  }

  /** Record an exit and return the delay (ms) before the replacement may be forked. */
  next(): number {
    const at = this.now()
    while (this.times.length > 0 && at - this.times[0]! >= this.windowMs) this.times.shift()
    if (this.times.length >= this.maxRestarts) {
      throw new ClusterCrashLoopError(this.times.length + 1, this.windowMs)
    }
    const delay = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** this.times.length)
    this.times.push(at)
    return delay
  }
}

/** Environment flag the primary sets on the one child that should run ticks. */
const TICKER_ENV = 'PLINTH_CLUSTER_TICKER'

/**
 * Detect a test runner so the cluster path never forks during tests (Vitest/Jest set
 * `VITEST`/`JEST_WORKER_ID`, and `NODE_ENV=test` is the conventional fallback). A forking server
 * under a test process would spawn the suite recursively, so multi-worker mode degrades to a single
 * in-process worker here.
 */
function isUnderTestRunner(): boolean {
  if (typeof process === 'undefined') return false
  const env = process.env
  return (
    env['VITEST'] !== undefined || env['JEST_WORKER_ID'] !== undefined || env['NODE_ENV'] === 'test'
  )
}

export class ClusterServer {
  private readonly worker: ClusterWorker
  private server: Server | undefined

  /** Wrap a warm {@link ClusterWorker}; nothing is booted or bound until {@link ClusterServer.start}. */
  constructor(worker: ClusterWorker) {
    this.worker = worker
  }

  /**
   * Boot the worker and start serving it over `node:http`, resolving with the listening
   * {@link Server}. With `workers > 1` (and not under a test runner) the primary forks children via
   * {@link ClusterServer.startCluster}; children do the listening, and the primary resolves with a
   * server-shaped handle whose `close()` stops re-forking and shuts the children down, so
   * `gracefulShutdown(handle, ...)` works in both roles. Single-worker mode resolves with the live
   * server. The worker is booted before the socket opens so the first request is served warm.
   */
  async start(options: ClusterServeOptions = {}): Promise<Server> {
    const workers = options.workers ?? 1
    if (workers > 1 && !isUnderTestRunner()) {
      return this.startCluster(options, workers)
    }
    return this.startSingle(options)
  }

  /** Boot the worker, start its tick timers, and serve it in-process over `node:http`. */
  private async startSingle(options: ClusterServeOptions, ticking = true): Promise<Server> {
    await this.worker.boot()
    if (ticking) this.worker.startTicking()
    const port = options.port ?? 8000
    this.server = await serve(asKernel(this.worker), port, options.host)
    return this.server
  }

  /**
   * Build (without listening) the `node:http` server that pipes requests through the warm worker -
   * the seam a custom bootstrap can `listen()` on itself. Boots the worker first so it is warm.
   */
  async build(): Promise<Server> {
    await this.worker.boot()
    return createServer(asKernel(this.worker))
  }

  /**
   * The primary side of multi-worker mode: fork `workers` children with `node:cluster`, each of which
   * re-enters this process and (as a non-primary) runs {@link ClusterServer.startSingle} over the
   * shared socket. A child that exits is re-forked so the pool stays full. `node:cluster` is imported
   * lazily and behind the {@link isUnderTestRunner} guard in {@link ClusterServer.start}, so it is
   * never loaded or exercised by the test suite. Resolves with `undefined` in the primary; in a
   * child it serves and resolves with that child's server.
   */
  private async startCluster(options: ClusterServeOptions, workers: number): Promise<Server> {
    const clusterModule = await import('node:cluster')
    const cluster = clusterModule.default
    if (!cluster.isPrimary) {
      // `first-worker` ticking is decided by the primary through an env flag; others never tick.
      const mode = options.ticks ?? 'every-worker'
      const ticking =
        mode === 'every-worker' || (mode === 'first-worker' && process.env[TICKER_ENV] === '1')
      return this.startSingle(options, ticking)
    }

    const guard = new RestartGuard(options.restart)
    let stopping = false
    let tickerId: number | undefined
    const timers = new Set<ReturnType<typeof setTimeout>>()

    const fork = (): void => {
      const wantsTicker = options.ticks === 'first-worker' && tickerId === undefined
      const child = wantsTicker ? cluster.fork({ [TICKER_ENV]: '1' }) : cluster.fork()
      if (wantsTicker) tickerId = child.id
    }
    for (let i = 0; i < workers; i++) fork()

    if (options.ticks === 'primary') {
      await this.worker.boot()
      this.worker.startTicking()
    }

    const handle = createHttpServer()
    const close = async (): Promise<void> => {
      stopping = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      this.worker.stopTicking()
      const alive = Object.values(cluster.workers ?? {}).filter((w) => w !== undefined)
      await Promise.all(
        alive.map(
          (w) =>
            new Promise<void>((resolve) => {
              w.once('exit', () => {
                resolve()
              })
              w.kill('SIGTERM')
            }),
        ),
      )
    }

    cluster.on('exit', (child) => {
      if (stopping) return
      if (child.id === tickerId) tickerId = undefined
      let delay: number
      try {
        delay = guard.next()
      } catch (error) {
        const fatal = error as Error
        if (options.onFatal === undefined) {
          console.error(fatal.message)
          process.exitCode = 1
        } else {
          options.onFatal(fatal)
        }
        void close()
        return
      }
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (!stopping) fork()
      }, delay)
      timers.add(timer)
    })

    // A not-listening http.Server whose close() tears the pool down: gracefulShutdown only needs
    // `close(callback)`, so the primary can be passed to it like any server.
    handle.close = (callback?: (error?: Error) => void): Server => {
      close().then(
        () => callback?.(),
        (error: unknown) => callback?.(error as Error),
      )
      return handle
    }
    return handle
  }

  /** The live `node:http` server once {@link ClusterServer.start}ed in-process, else `undefined`. */
  getServer(): Server | undefined {
    return this.server
  }

  /** The warm worker this server drives. */
  getWorker(): ClusterWorker {
    return this.worker
  }

  /**
   * Stop serving: close the listening socket (if any) and {@link ClusterWorker.terminate terminate}
   * the worker (clearing tick timers and running terminate hooks). Safe to call when never started.
   */
  async stop(): Promise<void> {
    const server = this.server
    if (server !== undefined) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        })
      })
      this.server = undefined
    }
    await this.worker.terminate()
  }
}
