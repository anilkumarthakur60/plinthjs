/**
 * `OctaneWorker` — the warm-boot, state-isolated request runner at the heart of Plinth Octane (the
 * Laravel Octane `Worker` equivalent). A traditional PHP/Node request lifecycle boots the whole
 * framework, serves one request, and throws everything away. Octane inverts that: the
 * {@link Application} is booted **once** and the same booted instance + {@link HttpKernel} are reused
 * across many requests for the lifetime of the process.
 *
 * That reuse is the entire point — and its entire risk. Because the application is long-lived, any
 * per-request state left bound in the container would **leak into the next request**. The correctness
 * property this class guarantees is therefore: after every request (success or failure) the
 * per-request state is flushed — at minimum the container's
 * {@link Application.forgetScopedInstances scoped instances} — so requests are isolated from one
 * another. See {@link OctaneWorker.handle}, which performs that flush in a `finally` so it runs even
 * when the kernel throws.
 *
 * The worker is deliberately socket-free and synchronous to test: it drives the kernel via
 * `kernel.handle(request)` with synthetic {@link Request}s, exactly like the HTTP layer's own tests.
 * The {@link import('./server').OctaneServer} wraps a warm worker behind `node:http`.
 */
import type { Application } from '@plinthjs/core'
import type { HttpKernel, Request, Response } from '@plinthjs/http'

/** A lifecycle callback fired once when the worker boots its {@link Application}. */
export type BootHook = (app: Application) => void | Promise<void>

/** A per-request callback fired with the inbound {@link Request} before the kernel handles it. */
export type RequestHook = (request: Request) => void | Promise<void>

/** A per-request callback fired with the request and the {@link Response} the kernel produced. */
export type RequestHandledHook = (request: Request, response: Response) => void | Promise<void>

/** A callback fired on each {@link OctaneWorker.tick}, periodically while the server runs. */
export type TickHook = () => void | Promise<void>

/** A callback fired once when the worker {@link OctaneWorker.terminate terminates}. */
export type TerminateHook = (app: Application) => void | Promise<void>

/**
 * The two halves a worker drives: the booted {@link Application} (the container whose per-request
 * state is flushed) and the {@link HttpKernel} that runs the request pipeline.
 */
export interface OctaneContext {
  /** The long-lived application/container, booted once and reused across requests. */
  readonly app: Application
  /** The kernel that runs each request through the middleware + routing pipeline. */
  readonly kernel: HttpKernel
}

/** Builds the {@link OctaneContext} (app + kernel). Used when each worker process must boot its own. */
export type OctaneContextFactory = () => OctaneContext | Promise<OctaneContext>

/**
 * How an {@link OctaneWorker} is constructed: either with an already-built {@link OctaneContext}
 * (`{ app, kernel }`) or with a `factory` that builds one. A factory is what cluster workers use, so
 * each forked process boots its own application over the shared socket.
 */
export type OctaneWorkerInit = OctaneContext | { readonly factory: OctaneContextFactory }

/** A registered tick task: the callback plus its requested interval in milliseconds. */
interface TickTask {
  readonly hook: TickHook
  readonly intervalMs: number
}

/** Narrow an {@link OctaneWorkerInit} to its factory-bearing form. */
function isFactoryInit(init: OctaneWorkerInit): init is { readonly factory: OctaneContextFactory } {
  return 'factory' in init
}

export class OctaneWorker {
  private readonly factory: OctaneContextFactory
  private context: OctaneContext | undefined

  private readonly bootHooks: BootHook[] = []
  private readonly requestHooks: RequestHook[] = []
  private readonly requestHandledHooks: RequestHandledHook[] = []
  private readonly tickTasks: TickTask[] = []
  private readonly terminateHooks: TerminateHook[] = []

  /** Live `setInterval` handles created by {@link OctaneWorker.startTicking}, cleared on stop. */
  private readonly timers: ReturnType<typeof setInterval>[] = []

  private booted = false
  private requests = 0

  /**
   * Construct from either a ready {@link OctaneContext} (`{ app, kernel }`) or `{ factory }` that
   * builds one on {@link OctaneWorker.boot}. With a direct context the app may already be booted —
   * the worker never re-bootstraps it; {@link OctaneWorker.boot} only fires the {@link onBoot} hooks
   * (and `app.boot()`, which is itself idempotent) exactly once.
   */
  constructor(init: OctaneWorkerInit) {
    if (isFactoryInit(init)) {
      this.factory = init.factory
    } else {
      const context = init
      this.factory = () => context
    }
  }

  // --- Lifecycle hooks -----------------------------------------------------

  /** Register a callback fired exactly once when the worker boots its application. Chains. */
  onBoot(hook: BootHook): this {
    this.bootHooks.push(hook)
    return this
  }

  /** Register a callback fired with each inbound request before the kernel handles it. Chains. */
  onRequest(hook: RequestHook): this {
    this.requestHooks.push(hook)
    return this
  }

  /** Register a callback fired with each request + response after the kernel handles it. Chains. */
  onRequestHandled(hook: RequestHandledHook): this {
    this.requestHandledHooks.push(hook)
    return this
  }

  /**
   * Register a periodic task plus the interval (ms) at which it should run. The task is only driven
   * automatically once {@link OctaneWorker.startTicking} schedules real timers; tests fire every
   * registered task synchronously via {@link OctaneWorker.tick}. Chains.
   */
  onTick(hook: TickHook, intervalMs: number): this {
    this.tickTasks.push({ hook, intervalMs })
    return this
  }

  /** Register a callback fired once when the worker terminates. Chains. */
  onTerminate(hook: TerminateHook): this {
    this.terminateHooks.push(hook)
    return this
  }

  // --- Boot ----------------------------------------------------------------

  /**
   * Boot the worker: build the {@link OctaneContext} via the factory, ensure the application is
   * booted (idempotent), and fire every {@link onBoot} hook — all exactly once. Subsequent calls are
   * a no-op and return the same context, so the application is never re-bootstrapped (the whole point
   * of Octane). Returns the booted context.
   */
  async boot(): Promise<OctaneContext> {
    if (this.context !== undefined) return this.context
    const context = await this.factory()
    // `Application.boot()` is itself idempotent; calling it here makes a factory that returns an
    // un-booted app safe, while a pre-booted app is left untouched.
    await context.app.boot()
    this.context = context
    if (!this.booted) {
      this.booted = true
      for (const hook of this.bootHooks) {
        await hook(context.app)
      }
    }
    return context
  }

  /** Whether the worker has booted its application. */
  isBooted(): boolean {
    return this.booted
  }

  // --- Request handling ----------------------------------------------------

  /**
   * Run one request through the warm kernel **without re-bootstrapping**, then flush per-request
   * state so nothing leaks into the next request. The flow is: ensure booted → fire {@link onRequest}
   * hooks → `kernel.handle(request)` → fire {@link onRequestHandled} hooks → (always, in `finally`)
   * {@link flushRequestState} + bump {@link requestsHandled}.
   *
   * The flush runs in a `finally` so per-request container state is reset even when the kernel (or a
   * hook) throws — this is the memory-safety / isolation guarantee that makes a long-lived
   * application safe to reuse across requests.
   */
  async handle(request: Request): Promise<Response> {
    const context = await this.boot()
    try {
      for (const hook of this.requestHooks) {
        await hook(request)
      }
      const response = await context.kernel.handle(request)
      for (const hook of this.requestHandledHooks) {
        await hook(request, response)
      }
      return response
    } finally {
      this.flushRequestState(context.app)
      this.requests += 1
    }
  }

  /**
   * Flush all per-request container state on the long-lived application — the key correctness step.
   * Drops every {@link Application.forgetScopedInstances scoped} instance (request-bound singletons
   * registered via `scoped()`), so the next request rebuilds them fresh and cannot observe a previous
   * request's values. This is the documented per-request reset Octane relies on; it is the inverse of
   * the per-request bootstrap a non-persistent runtime would otherwise do.
   */
  private flushRequestState(app: Application): void {
    app.forgetScopedInstances()
  }

  /** How many requests this worker has handled (incremented after each, success or failure). */
  requestsHandled(): number {
    return this.requests
  }

  // --- Ticks ---------------------------------------------------------------

  /**
   * Fire every registered {@link onTick} task once, in registration order, awaiting each. Exposed so
   * tests (and any external scheduler) can drive ticks deterministically without real timers; the
   * running server uses {@link OctaneWorker.startTicking} for wall-clock scheduling.
   */
  async tick(): Promise<void> {
    for (const task of this.tickTasks) {
      await task.hook()
    }
  }

  /**
   * Schedule every registered tick task on a real `setInterval` at its requested interval, returning
   * `this`. A task whose callback rejects has the rejection swallowed (a periodic task must not crash
   * the worker). Timers are `unref`'d where supported so they never keep the process alive on their
   * own. Idempotent-safe to pair with {@link OctaneWorker.stopTicking}, which clears them.
   */
  startTicking(): this {
    for (const task of this.tickTasks) {
      const timer = setInterval(() => {
        void Promise.resolve(task.hook()).catch(() => {
          // A periodic task must not be able to crash the worker; its failure is intentionally
          // swallowed here (callers that need visibility should report inside the hook).
        })
      }, task.intervalMs)
      // Node's Timeout `unref` keeps these timers from holding the process open on their own.
      timer.unref()
      this.timers.push(timer)
    }
    return this
  }

  /** Clear every interval started by {@link OctaneWorker.startTicking}. Chains. */
  stopTicking(): this {
    for (const timer of this.timers) {
      clearInterval(timer)
    }
    this.timers.length = 0
    return this
  }

  // --- Termination ---------------------------------------------------------

  /**
   * Stop the worker: clear any running tick timers, run the application's own
   * {@link Application.terminate terminating} callbacks, then fire every {@link onTerminate} hook. A
   * worker that never booted still runs its terminate hooks against the freshly built context so
   * cleanup is symmetric. Returns once all hooks have settled.
   */
  async terminate(): Promise<void> {
    this.stopTicking()
    const context = await this.boot()
    await context.app.terminate()
    for (const hook of this.terminateHooks) {
      await hook(context.app)
    }
  }
}
