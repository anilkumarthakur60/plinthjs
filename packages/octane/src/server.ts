/**
 * `OctaneServer` — serves a warm {@link OctaneWorker} over Node's built-in `node:http`, the conventional
 * Octane *server* (the `swoole:start` / `frankenphp` equivalent, here over plain `node:http`). It
 * reuses `@plinthjs/http`'s {@link serve}/{@link createServer} adapter verbatim: that adapter drains a
 * Node request into a {@link Request}, calls `.handle(request)`, and flushes the {@link Response}.
 * Because an {@link OctaneWorker} exposes the very same `handle(request): Promise<Response>` contract
 * as an {@link HttpKernel}, the worker is dropped in where the kernel would go — so every served
 * request flows through the worker's warm-boot + per-request-flush path.
 *
 * Single-process mode (`workers: 1`) is the default and is all the tests use — no real socket or
 * cluster is touched until {@link OctaneServer.start} is called. For `workers > 1` the primary uses
 * `node:cluster` to fork children that each boot their own warm worker over the shared listening
 * socket; the cluster path is a thin, guarded wrapper that never forks under a test runner.
 */
import { createServer, serve } from '@plinthjs/http'

import type { OctaneWorker } from './worker'
import type { HttpKernel, Request, Response } from '@plinthjs/http'
import type { Server } from 'node:http'

/** Anything exposing the kernel's `handle(request)` contract — both {@link HttpKernel} and worker. */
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

/** Options for {@link OctaneServer.start}. */
export interface OctaneServeOptions {
  /** Port to listen on (`0` binds an ephemeral port, useful for tests). Defaults to `8000`. */
  port?: number
  /** Host/interface to bind. Defaults to `node:http`'s own default when omitted. */
  host?: string
  /**
   * Number of worker processes. `1` (the default) serves in-process — no `node:cluster`. Greater
   * than `1` forks that many children via `node:cluster`, each running a warm worker over the shared
   * socket. Forking is additionally guarded so it never happens under a test runner.
   */
  workers?: number
}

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

export class OctaneServer {
  private readonly worker: OctaneWorker
  private server: Server | undefined

  /** Wrap a warm {@link OctaneWorker}; nothing is booted or bound until {@link OctaneServer.start}. */
  constructor(worker: OctaneWorker) {
    this.worker = worker
  }

  /**
   * Boot the worker and start serving it over `node:http`, resolving with the listening
   * {@link Server}. With `workers > 1` (and not under a test runner) the primary forks children via
   * {@link OctaneServer.startCluster} and this resolves with `undefined` in the primary (children do
   * the listening); single-worker mode always resolves with the live server. The worker is booted
   * before the socket opens so the first request is served warm, and its tick timers are started.
   */
  async start(options: OctaneServeOptions = {}): Promise<Server | undefined> {
    const workers = options.workers ?? 1
    if (workers > 1 && !isUnderTestRunner()) {
      return this.startCluster(options, workers)
    }
    return this.startSingle(options)
  }

  /** Boot the worker, start its tick timers, and serve it in-process over `node:http`. */
  private async startSingle(options: OctaneServeOptions): Promise<Server> {
    await this.worker.boot()
    this.worker.startTicking()
    const port = options.port ?? 8000
    this.server = await serve(asKernel(this.worker), port, options.host)
    return this.server
  }

  /**
   * Build (without listening) the `node:http` server that pipes requests through the warm worker —
   * the seam a custom bootstrap can `listen()` on itself. Boots the worker first so it is warm.
   */
  async build(): Promise<Server> {
    await this.worker.boot()
    return createServer(asKernel(this.worker))
  }

  /**
   * The primary side of multi-worker mode: fork `workers` children with `node:cluster`, each of which
   * re-enters this process and (as a non-primary) runs {@link OctaneServer.startSingle} over the
   * shared socket. A child that exits is re-forked so the pool stays full. `node:cluster` is imported
   * lazily and behind the {@link isUnderTestRunner} guard in {@link OctaneServer.start}, so it is
   * never loaded or exercised by the test suite. Resolves with `undefined` in the primary; in a
   * child it serves and resolves with that child's server.
   */
  private async startCluster(
    options: OctaneServeOptions,
    workers: number,
  ): Promise<Server | undefined> {
    const clusterModule = await import('node:cluster')
    const cluster = clusterModule.default
    if (cluster.isPrimary) {
      for (let i = 0; i < workers; i++) {
        cluster.fork()
      }
      cluster.on('exit', () => {
        cluster.fork()
      })
      return undefined
    }
    return this.startSingle(options)
  }

  /** The live `node:http` server once {@link OctaneServer.start}ed in-process, else `undefined`. */
  getServer(): Server | undefined {
    return this.server
  }

  /** The warm worker this server drives. */
  getWorker(): OctaneWorker {
    return this.worker
  }

  /**
   * Stop serving: close the listening socket (if any) and {@link OctaneWorker.terminate terminate}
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
