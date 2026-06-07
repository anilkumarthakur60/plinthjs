/**
 * `Bus` — the Mason command/message bus, the Laravel `Illuminate\Bus\Dispatcher` equivalent.
 *
 * A command is any object; its constructor identifies which handler runs it. Register handlers
 * with {@link Bus.register} / {@link Bus.map}, then {@link Bus.dispatch} the command: it resolves
 * the handler by `command.constructor`, runs the command through a middleware {@link Pipeline}, and
 * finally invokes the handler, returning its result.
 *
 * Two conveniences mirror Laravel: a {@link SelfHandling} command carries its own `handle()` so it
 * needs no registration, and {@link Bus.dispatchToQueue} records the command for a (future) queue
 * worker instead of running it inline.
 */

/**
 * A command class — anything `new`-able. The class object is the key handlers are registered under,
 * matched against a dispatched instance's `constructor`. Mirrors passing `MyCommand::class` in
 * Laravel.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a command class may take any constructor arguments
export type CommandClass<T = object> = new (...args: any[]) => T

/**
 * A command handler — receives the resolved command instance and returns its result, sync or async.
 * The `Illuminate` `handle($command)` equivalent.
 */
export type Handler<T = object, R = unknown> = (command: T) => R | Promise<R>

/**
 * Bus middleware — wraps the handler, receiving the command and a `next` continuation. Call
 * `next(command)` to continue the pipeline (returning its result), or return a value directly to
 * short-circuit. The Laravel "command pipe" / `pipeThrough` equivalent.
 */
export type Middleware = (command: object, next: (command: object) => Promise<unknown>) => unknown

/**
 * A self-handling command — carries its own `handle()` so the bus can run it without a registered
 * handler. The Laravel `SelfHandling` convention. Used as a structural check, not a base class.
 */
export interface SelfHandling {
  /** Run the command and return its result. Invoked by the bus when no handler is registered. */
  handle(): unknown
}

/** A command instance that may optionally self-handle. */
type MaybeSelfHandling = object & { handle?: () => unknown }

/**
 * `Bus` — dispatches commands to their handlers through a middleware pipeline.
 */
export class Bus {
  /** Registered handlers, keyed by the command class they run. The Laravel `$handlers` map. */
  private readonly handlers = new Map<CommandClass, Handler>()

  /** Middleware run around every dispatched command, in registration order. */
  private middleware: Middleware[] = []

  /**
   * Commands pushed by {@link Bus.dispatchToQueue} instead of being run inline. A public stand-in
   * for real queue integration; a worker (or a test) can drain it later.
   */
  readonly queued: object[] = []

  /**
   * Register the `handler` that runs instances of `command`. The `Bus::map([Command => Handler])`
   * single-entry equivalent. Re-registering a command replaces its handler.
   */
  register<T extends object, R>(command: CommandClass<T>, handler: Handler<T, R>): this {
    this.handlers.set(command, handler as Handler)
    return this
  }

  /**
   * Register many command/handler pairs at once — the `Bus::map` equivalent. Each entry is a
   * `[CommandClass, handler]` tuple; later entries win on duplicate classes.
   */
  map(entries: [CommandClass, Handler][]): this {
    for (const [command, handler] of entries) this.register(command, handler)
    return this
  }

  /**
   * Whether a handler is registered for the given command class. The `Bus::hasCommandHandler`
   * equivalent.
   */
  hasHandler(command: CommandClass): boolean {
    return this.handlers.has(command)
  }

  /**
   * Set the middleware run around every dispatch, replacing any existing list — the
   * `Bus::pipeThrough` equivalent. Each middleware receives `(command, next)`; calling `next`
   * continues the pipeline, returning a value short-circuits it.
   */
  pipeThrough(middleware: Middleware[]): this {
    this.middleware = [...middleware]
    return this
  }

  /**
   * Dispatch `command` to its handler, running it through the middleware pipeline first, and resolve
   * with the handler's result. The `Bus::dispatch` equivalent.
   *
   * Resolution order: a registered handler wins; otherwise a {@link SelfHandling} command's own
   * `handle()` runs; otherwise this throws.
   */
  async dispatch<R = unknown>(command: object): Promise<R> {
    // Compose the middleware around the handler, innermost (the handler) first. Each layer can call
    // `next(command)` to continue — returning the inner result — or return a value to short-circuit.
    // This is the `Pipeline`-around-destination shape from @mason/support, specialised so the value
    // flowing back out is the *result* (which need not be the command) rather than the passable.
    const run = this.middleware.reduceRight<(c: object) => Promise<unknown>>(
      (next, m) => async (c: object) => m(c, next),
      async (c: object) => this.callHandler(c),
    )
    const result = await run(command)
    return result as R
  }

  /**
   * Dispatch synchronously, asserting the handler (and every middleware) resolves without awaiting.
   * The `Bus::dispatchSync` equivalent. Throws if any step returns a promise, since the result must
   * be available immediately.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- R allows callers to narrow the sync return type; removing it forces casts at every call site
  dispatchSync<R = unknown>(command: object): R {
    // Same composition as dispatch, but `next` hands back the raw (synchronous) value. We cast it to
    // the Promise-typed continuation so the shared Middleware type still applies, then assert the
    // final result is not a Promise — i.e. no step actually did async work.
    const run = this.middleware.reduceRight<(c: object) => unknown>(
      (next, m) => (c: object) => m(c, next as (c: object) => Promise<unknown>),
      (c: object) => this.callHandler(c),
    )
    return this.assertSync(run(command)) as R
  }

  /**
   * Record `command` onto {@link Bus.queued} for later processing instead of running it now — the
   * `Bus::dispatchToQueue` / queued-job equivalent. Resolves immediately; no handler runs here.
   */
  async dispatchToQueue(command: object): Promise<void> {
    this.queued.push(command)
  }

  /**
   * Resolve and invoke the handler for `command`: a registered handler, else the command's own
   * `handle()` (the {@link SelfHandling} convention), else throw a clear error.
   */
  private callHandler(command: object): unknown {
    const handler = this.handlers.get(command.constructor as CommandClass)
    if (handler) return handler(command)

    const selfHandling = command as MaybeSelfHandling
    if (typeof selfHandling.handle === 'function') return selfHandling.handle()

    const name = command.constructor.name
    throw new Error(`No handler registered for [${name}], and it is not self-handling.`)
  }

  /** Unwrap a value that must be synchronous, throwing if a step returned a promise. */
  private assertSync(value: unknown): unknown {
    if (value instanceof Promise) {
      throw new TypeError(
        'dispatchSync requires synchronous handlers and middleware; got a Promise.',
      )
    }
    return value
  }
}
