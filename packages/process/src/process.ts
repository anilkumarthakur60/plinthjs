/**
 * `@plinthjs/process` core — the Laravel `Illuminate\Process` equivalent, built on Node's
 * `child_process` with zero runtime dependencies.
 *
 * A {@link PendingProcess} is a fluent builder describing how to spawn an OS process (command, cwd,
 * env, timeout, stdin, options). Calling {@link PendingProcess.run} spawns the process and resolves
 * a {@link ProcessResult} once it closes; {@link PendingProcess.start} spawns without awaiting and
 * returns an {@link InvokedProcess} that can be observed, signalled, and waited on. The {@link Process}
 * factory mirrors the Laravel `Process` facade, including {@link Process.pool} for running several
 * processes concurrently. Output collection, exit handling, and timeouts all mirror Laravel's
 * `ProcessResult` / `InvokedProcess` semantics.
 */

import { spawn } from 'node:child_process'
import nodeProcess from 'node:process'

import type { SpawnOptions } from 'node:child_process'

/** A readable stream as {@link InvokedProcess} consumes it — emits `data` chunks. */
export interface ReadableLike {
  /** Subscribe to the stream's events; only `data` (chunk) is used. */
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown
}

/** A writable stream as {@link InvokedProcess} consumes it — used to feed and close stdin. */
export interface WritableLike {
  /** Write `input` then close the stream. */
  end(input?: string): unknown
}

/**
 * The minimal child-process surface {@link InvokedProcess} depends on — satisfied by Node's
 * `ChildProcess` and by the fake child in `fake.ts`, so neither side needs an unsafe cast.
 */
export interface ChildLike {
  /** The OS process id, or `undefined` if it never started. */
  readonly pid?: number | undefined
  /** Standard output stream, when piped. */
  readonly stdout: ReadableLike | null
  /** Standard error stream, when piped. */
  readonly stderr: ReadableLike | null
  /** Standard input stream, when piped. */
  readonly stdin: WritableLike | null
  /** Subscribe to lifecycle events — `error` (Error) and `close` (exit code or null). */
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'close', listener: (code: number | null) => void): unknown
  /** Send a signal to the process; returns whether it was delivered. */
  kill(signal?: NodeJS.Signals | number): boolean
}

/**
 * The two output streams of a process — `stdout` for standard output, `stderr` for standard error.
 * Passed to {@link OutputHandler} so a streaming consumer can tell the channels apart (the Laravel
 * `$type` of `'out'` / `'err'`).
 */
export type OutputType = 'stdout' | 'stderr'

/**
 * A streaming output callback — invoked with the stream {@link OutputType} and the latest chunk of
 * text as the process produces it. The Laravel `start($output)` / `run($output)` closure equivalent.
 */
export type OutputHandler = (type: OutputType, chunk: string) => void

/**
 * A process command — either a single string run through a shell, or an argv array run directly
 * without a shell. Mirrors Laravel accepting a string or array command.
 */
export type ProcessCommand = string | string[]

/**
 * The runner seam that actually spawns a process — swapped by {@link fake} for a recording stub so
 * tests never touch the OS. Receives the fully-resolved {@link PendingProcess} configuration and the
 * optional streaming {@link OutputHandler}, and returns the running {@link InvokedProcess}.
 */
export type ProcessRunner = (process: PendingProcess, onOutput?: OutputHandler) => InvokedProcess

/** Render a {@link ProcessCommand} as a readable string for messages and result `command()`. */
export function describeCommand(command: ProcessCommand): string {
  return Array.isArray(command) ? command.join(' ') : command
}

/**
 * The error thrown by {@link ProcessResult.throw} / {@link ProcessResult.throwIf} when a process
 * failed — the Laravel `Illuminate\Process\Exceptions\ProcessFailedException` equivalent. Carries the
 * full {@link ProcessResult} so callers can inspect the exit code and captured output.
 */
export class ProcessFailedError extends Error {
  /** The failed result, exposing `exitCode()`, `output()`, and `errorOutput()`. */
  readonly result: ProcessResult

  /**
   * @param result The failed {@link ProcessResult}; its command and output shape the message.
   */
  constructor(result: ProcessResult) {
    const exit = result.exitCode()
    super(
      `The command "${result.command()}" failed.\n\nExit Code: ${exit === null ? 'null' : String(exit)}\n\nOutput:\n${result.output()}\n\nError Output:\n${result.errorOutput()}`,
    )
    this.name = 'ProcessFailedError'
    this.result = result
    // Restore the prototype chain when targeting ES2022 down-levels.
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * `ProcessResult` — the outcome of a finished process, the Laravel `Illuminate\Contracts\Process\ProcessResult`
 * equivalent. Immutable: it captures the command, exit code, and the full stdout/stderr text, and
 * offers conveniences to inspect success/failure and search the output.
 */
export class ProcessResult {
  private readonly commandLine: string
  private readonly code: number | null
  private readonly out: string
  private readonly err: string

  /**
   * @param command The command line that produced this result.
   * @param exitCode The process exit code, or `null` if it was killed by a signal/timeout.
   * @param output The captured standard output.
   * @param errorOutput The captured standard error.
   */
  constructor(command: string, exitCode: number | null, output: string, errorOutput: string) {
    this.commandLine = command
    this.code = exitCode
    this.out = output
    this.err = errorOutput
  }

  /** The command line that produced this result — the Laravel `command()`. */
  command(): string {
    return this.commandLine
  }

  /** Whether the process exited with code `0` — the Laravel `successful()`. */
  successful(): boolean {
    return this.code === 0
  }

  /** Whether the process did not exit cleanly (non-zero or killed) — the Laravel `failed()`. */
  failed(): boolean {
    return !this.successful()
  }

  /** The exit code, or `null` when the process was killed by a signal/timeout — the Laravel `exitCode()`. */
  exitCode(): number | null {
    return this.code
  }

  /** The full captured standard output — the Laravel `output()`. */
  output(): string {
    return this.out
  }

  /** The full captured standard error — the Laravel `errorOutput()`. */
  errorOutput(): string {
    return this.err
  }

  /** Whether `needle` appears anywhere in the standard output — the Laravel `seeInOutput()`. */
  seeInOutput(needle: string): boolean {
    return this.out.includes(needle)
  }

  /** Whether `needle` appears anywhere in the standard error — the Laravel `seeInErrorOutput()`. */
  seeInErrorOutput(needle: string): boolean {
    return this.err.includes(needle)
  }

  /**
   * Throw a {@link ProcessFailedError} carrying this result when the process {@link failed}; otherwise
   * return `this` for chaining — the Laravel `throw()`.
   */
  throw(): this {
    if (this.failed()) {
      throw new ProcessFailedError(this)
    }
    return this
  }

  /**
   * Throw a {@link ProcessFailedError} when `condition` is truthy *and* the process {@link failed};
   * otherwise return `this` for chaining — the Laravel `throwIf()`.
   */
  throwIf(condition: boolean): this {
    if (condition) {
      return this.throw()
    }
    return this
  }
}

/**
 * `InvokedProcess` — a process that has been started but may still be running, the Laravel
 * `Illuminate\Process\InvokedProcess` equivalent. Wraps a Node {@link ChildProcess}, accumulates its
 * output, and resolves a {@link ProcessResult} once it closes. Obtain one from
 * {@link PendingProcess.start} or {@link Process.start}.
 */
export class InvokedProcess {
  private readonly child: ChildLike
  private readonly commandLine: string
  private out = ''
  private err = ''
  private settledResult: ProcessResult | undefined
  private readonly completion: Promise<ProcessResult>

  /**
   * @param child The spawned Node child process.
   * @param command The command line used to spawn it.
   * @param input Optional stdin to write, then close.
   * @param onOutput Optional streaming callback for live output.
   * @param timeoutMs Optional timeout in milliseconds; the process is killed when it elapses.
   * @param idleTimeoutMs Optional idle timeout in milliseconds; the process is killed when no
   *                      stdout/stderr chunk arrives within the window (the timer restarts on every
   *                      chunk) — the Laravel `idleTimeout()` semantics.
   */
  constructor(
    child: ChildLike,
    command: string,
    input?: string,
    onOutput?: OutputHandler,
    timeoutMs?: number,
    idleTimeoutMs?: number,
  ) {
    this.child = child
    this.commandLine = command

    // The idle watchdog: armed at start and re-armed on every output chunk, so only a silent
    // process trips it. Cleared (and never re-armed) once the process settles.
    let idleTimer: NodeJS.Timeout | undefined
    const restartIdleTimer =
      idleTimeoutMs === undefined
        ? undefined
        : (): void => {
            if (this.settledResult !== undefined) {
              return
            }
            if (idleTimer) {
              clearTimeout(idleTimer)
            }
            idleTimer = setTimeout(() => {
              this.err += `\nThe process "${command}" exceeded the idle timeout of ${String(idleTimeoutMs / 1000)} seconds.`
              child.kill('SIGKILL')
            }, idleTimeoutMs)
            idleTimer.unref()
          }

    child.stdout?.on('data', (chunk: Buffer | string) => {
      restartIdleTimer?.()
      const text = chunk.toString()
      this.out += text
      onOutput?.('stdout', text)
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      restartIdleTimer?.()
      const text = chunk.toString()
      this.err += text
      onOutput?.('stderr', text)
    })

    if (input !== undefined) {
      child.stdin?.end(input)
    }

    this.completion = new Promise<ProcessResult>((resolve) => {
      let timer: NodeJS.Timeout | undefined
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          this.err += `\nThe process "${command}" exceeded the timeout of ${String(timeoutMs / 1000)} seconds.`
          child.kill('SIGKILL')
        }, timeoutMs)
        timer.unref()
      }
      restartIdleTimer?.()

      const finish = (code: number | null): void => {
        if (timer) {
          clearTimeout(timer)
        }
        if (idleTimer) {
          clearTimeout(idleTimer)
        }
        const result = new ProcessResult(command, code, this.out, this.err)
        this.settledResult = result
        resolve(result)
      }

      child.on('error', (error: Error) => {
        this.err += (this.err ? '\n' : '') + error.message
        finish(null)
      })
      child.on('close', (code) => {
        finish(code)
      })
    })
  }

  /** The OS process id, or `undefined` if it never started — the Laravel `id()`. */
  pid(): number | undefined {
    return this.child.pid
  }

  /** Whether the process is still running (not yet settled) — the Laravel `running()`. */
  running(): boolean {
    return this.settledResult === undefined
  }

  /** Wait for the process to finish and resolve its {@link ProcessResult} — the Laravel `wait()`. */
  wait(): Promise<ProcessResult> {
    return this.completion
  }

  /** Send `signal` (default `SIGTERM`) to the process — the Laravel `signal()`. */
  signal(signal?: NodeJS.Signals | number): boolean {
    return this.child.kill(signal ?? 'SIGTERM')
  }

  /**
   * Terminate the process (best-effort `SIGTERM`) and wait for it to finish, resolving the
   * {@link ProcessResult} — the Laravel `stop()`.
   */
  async stop(signal?: NodeJS.Signals | number): Promise<ProcessResult> {
    if (this.running()) {
      this.child.kill(signal ?? 'SIGTERM')
    }
    return this.completion
  }

  /** The standard output accumulated so far — the Laravel `latestOutput()`. */
  latestOutput(): string {
    return this.out
  }

  /** The standard error accumulated so far — the Laravel `latestErrorOutput()`. */
  latestErrorOutput(): string {
    return this.err
  }
}

/** The fully-resolved spawn configuration a {@link ProcessRunner} needs — exposed for the fake. */
export interface ResolvedProcess {
  /** The command to run, as given (string for shell, array for argv). */
  command: ProcessCommand
  /** The rendered command line, for messages and `ProcessResult.command()`. */
  commandLine: string
  /** The working directory, when set. */
  cwd: string | undefined
  /** Extra environment variables merged over the parent env, when set. */
  env: Record<string, string> | undefined
  /** Standard input to write then close, when set. */
  input: string | undefined
  /** Timeout in milliseconds, or `undefined` for no timeout. */
  timeoutMs: number | undefined
  /** Idle timeout in milliseconds (no-output window), or `undefined` for no idle timeout. */
  idleTimeoutMs: number | undefined
  /** Whether live output is suppressed (`quietly`). */
  quiet: boolean
  /** Extra raw `SpawnOptions` merged last. */
  extraOptions: SpawnOptions
}

/**
 * Spawn a real OS process for `pending` and wrap it in an {@link InvokedProcess}. The default
 * {@link ProcessRunner}; {@link fake} replaces it. A string command runs through a shell
 * (`shell: true`); an array command is passed as argv with no shell.
 */
export function spawnProcess(pending: PendingProcess, onOutput?: OutputHandler): InvokedProcess {
  const config = pending.resolve()
  const argv = Array.isArray(config.command) ? config.command : [config.command]
  const useShell = !Array.isArray(config.command)
  const file = argv[0]!
  const args = argv.slice(1)

  const options: SpawnOptions = {
    shell: useShell,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...config.extraOptions,
  }
  if (config.cwd !== undefined) {
    options.cwd = config.cwd
  }
  if (config.env !== undefined) {
    options.env = { ...nodeProcess.env, ...config.env }
  }

  const child = spawn(file, args, options)

  return new InvokedProcess(
    child,
    config.commandLine,
    config.input,
    config.quiet ? undefined : onOutput,
    config.timeoutMs,
    config.idleTimeoutMs,
  )
}

/** The active runner — swappable so {@link fake} can intercept all spawns. */
let activeRunner: ProcessRunner = spawnProcess

/** Replace the active {@link ProcessRunner} used by every {@link PendingProcess}. Used by the fake. */
export function setProcessRunner(runner: ProcessRunner): void {
  activeRunner = runner
}

/** Restore the default real-spawning {@link ProcessRunner}. */
export function resetProcessRunner(): void {
  activeRunner = spawnProcess
}

/** The default timeout applied to a {@link PendingProcess} unless changed — the Laravel `60` seconds. */
const DEFAULT_TIMEOUT_SECONDS = 60

/**
 * `PendingProcess` — a fluent builder describing an OS process before it runs, the Laravel
 * `Illuminate\Process\PendingProcess` equivalent. Configure it with {@link command}, {@link path},
 * {@link env}, {@link timeout}/{@link forever}, {@link input}, {@link quietly}, and {@link options},
 * then {@link run} it (await a {@link ProcessResult}) or {@link start} it (get an {@link InvokedProcess}).
 *
 * Every setter returns `this`, so calls chain. The builder is mutable and reusable.
 */
export class PendingProcess {
  private commandValue: ProcessCommand | undefined
  private cwd: string | undefined
  private envVars: Record<string, string> | undefined
  private timeoutSeconds: number | undefined = DEFAULT_TIMEOUT_SECONDS
  private idleTimeoutSeconds: number | undefined
  private stdin: string | undefined
  private quiet = false
  private extra: SpawnOptions = {}

  /** Set the command to run — a string (shell) or argv array (no shell). The Laravel `command()`. */
  command(command: ProcessCommand): this {
    this.commandValue = command
    return this
  }

  /** Set the working directory the process runs in — the Laravel `path()`. */
  path(cwd: string): this {
    this.cwd = cwd
    return this
  }

  /** Merge environment variables over the parent environment — the Laravel `env()`. */
  env(vars: Record<string, string>): this {
    this.envVars = { ...this.envVars, ...vars }
    return this
  }

  /** Set the timeout in seconds; the process is killed if it runs longer — the Laravel `timeout()`. */
  timeout(seconds: number): this {
    this.timeoutSeconds = seconds
    return this
  }

  /** Disable the timeout so the process may run indefinitely — the Laravel `forever()`. */
  forever(): this {
    this.timeoutSeconds = undefined
    return this
  }

  /**
   * Set the idle timeout in seconds: the process is killed if no stdout/stderr chunk arrives within
   * the window (the timer restarts on every chunk, so a steadily chatty process never trips it) —
   * the Laravel `idleTimeout()`.
   */
  idleTimeout(seconds: number): this {
    this.idleTimeoutSeconds = seconds
    return this
  }

  /** Provide standard input written to the process then closed — the Laravel `input()`. */
  input(stdin: string): this {
    this.stdin = stdin
    return this
  }

  /** Suppress live streaming output (the `onOutput` callback is ignored) — the Laravel `quietly()`. */
  quietly(): this {
    this.quiet = true
    return this
  }

  /** Merge extra raw Node {@link SpawnOptions}, applied last — the Laravel `options()`. */
  options(extra: SpawnOptions): this {
    this.extra = { ...this.extra, ...extra }
    return this
  }

  /** Resolve the builder into the concrete {@link ResolvedProcess} a runner consumes. */
  resolve(): ResolvedProcess {
    if (this.commandValue === undefined) {
      throw new Error('No command has been specified for this process.')
    }
    return {
      command: this.commandValue,
      commandLine: describeCommand(this.commandValue),
      cwd: this.cwd,
      env: this.envVars,
      input: this.stdin,
      timeoutMs: this.timeoutSeconds === undefined ? undefined : this.timeoutSeconds * 1000,
      idleTimeoutMs:
        this.idleTimeoutSeconds === undefined ? undefined : this.idleTimeoutSeconds * 1000,
      quiet: this.quiet,
      extraOptions: this.extra,
    }
  }

  /**
   * Start the process without awaiting it and return the running {@link InvokedProcess} — the Laravel
   * `start()`. Pass `command` to set it inline; provide `onOutput` to stream output live.
   */
  start(command?: ProcessCommand, onOutput?: OutputHandler): InvokedProcess {
    if (command !== undefined) {
      this.commandValue = command
    }
    return activeRunner(this, onOutput)
  }

  /**
   * Spawn the process and resolve its {@link ProcessResult} once it closes — the Laravel `run()`.
   * Pass `command` to set it inline; provide `onOutput` to stream output live while it runs.
   */
  run(command?: ProcessCommand, onOutput?: OutputHandler): Promise<ProcessResult> {
    return this.start(command, onOutput).wait()
  }
}

/**
 * `ProcessPoolResults` — the indexed results of a {@link Process.pool}, the Laravel
 * `Illuminate\Process\Pool` results equivalent. Behaves like a read-only array of {@link ProcessResult}
 * (indexed by the order processes were added) and adds {@link successful}/{@link failed} aggregates.
 */
export class ProcessPoolResults {
  /** Each process's {@link ProcessResult}, indexed by the order it was added to the pool. */
  readonly results: readonly ProcessResult[]

  /**
   * @param results The collected results, in pool order.
   */
  constructor(results: readonly ProcessResult[]) {
    this.results = results
  }

  /** The number of processes that ran in the pool. */
  get length(): number {
    return this.results.length
  }

  /** The {@link ProcessResult} at pool index `index`, or `undefined` if out of range. */
  get(index: number): ProcessResult | undefined {
    return this.results[index]
  }

  /** Whether *every* process in the pool succeeded — the Laravel pool `successful()`. */
  successful(): boolean {
    return this.results.every((result) => result.successful())
  }

  /** Whether *any* process in the pool failed — the Laravel pool `failed()`. */
  failed(): boolean {
    return !this.successful()
  }

  /** Iterate the results in pool order, so the pool can be spread/`for..of`-ed like an array. */
  [Symbol.iterator](): IterableIterator<ProcessResult> {
    return this.results[Symbol.iterator]()
  }
}

/**
 * `ProcessPool` — the builder handed to a {@link Process.pool} callback, the Laravel
 * `Illuminate\Process\Pool` equivalent. Call {@link command} or {@link as} (named, then configured)
 * to add a {@link PendingProcess}; the pool runs them all concurrently when the callback returns.
 */
export class ProcessPool {
  /** The processes queued to run, in the order they were added. */
  readonly processes: PendingProcess[] = []

  /** Add and return a fresh {@link PendingProcess} (optionally pre-set with `command`) to the pool. */
  command(command?: ProcessCommand): PendingProcess {
    const pending = new PendingProcess()
    if (command !== undefined) {
      pending.command(command)
    }
    this.processes.push(pending)
    return pending
  }

  /** Alias of {@link command} for readability when configuring a pooled process fluently. */
  add(command?: ProcessCommand): PendingProcess {
    return this.command(command)
  }
}
