/**
 * The `Process` factory. A single object exposing the
 * fluent entry points (`command`/`path`/`env`/`timeout`/`input`/`quietly`, each starting a fresh
 * {@link PendingProcess}), the `run`/`start` shortcuts, concurrent `pool`, and the `fake`/`fakeResult`
 * testing seam. Wires the core (`process.ts`) and fake (`fake.ts`) together so `index.ts` can re-export.
 */

import { fakeResult, installFake } from './fake'
import { PendingProcess, ProcessPool, ProcessPoolResults } from './process'

import type { FakeProcessResult, FakeStubs, ProcessFake } from './fake'
import type { InvokedProcess, OutputHandler, ProcessCommand, ProcessResult } from './process'
import type { SpawnOptions } from 'node:child_process'

/** A {@link Process.pool} callback - receives the {@link ProcessPool} builder to add processes to. */
export type PoolCallback = (pool: ProcessPool) => void

/**
 * The `Process` facade - every method that configures a process returns a fresh {@link PendingProcess},
 * so each call starts clean.
 */
export const Process: {
  /** Start a {@link PendingProcess} with `command` set - the `Process::command()`. */
  command(command: ProcessCommand): PendingProcess
  /** Start a {@link PendingProcess} with the working directory set - the `Process::path()`. */
  path(cwd: string): PendingProcess
  /** Start a {@link PendingProcess} with environment variables set - the `Process::env()`. */
  env(vars: Record<string, string>): PendingProcess
  /** Start a {@link PendingProcess} with the timeout (seconds) set - the `Process::timeout()`. */
  timeout(seconds: number): PendingProcess
  /** Start a {@link PendingProcess} with no timeout at all - the `Process::forever()`. */
  forever(): PendingProcess
  /** Start a {@link PendingProcess} that fails after `seconds` without output - the `Process::idleTimeout()`. */
  idleTimeout(seconds: number): PendingProcess
  /** Start a {@link PendingProcess} with extra `node:child_process` spawn options - the `Process::options()`. */
  options(extra: SpawnOptions): PendingProcess
  /** Start a {@link PendingProcess} with stdin set - the `Process::input()`. */
  input(stdin: string): PendingProcess
  /** Start a {@link PendingProcess} with live output suppressed - the `Process::quietly()`. */
  quietly(): PendingProcess
  /** Spawn `command` and resolve its {@link ProcessResult} - the `Process::run()` shortcut. */
  run(command: ProcessCommand, onOutput?: OutputHandler): Promise<ProcessResult>
  /** Start `command` without awaiting, returning the {@link InvokedProcess} - the `Process::start()`. */
  start(command: ProcessCommand, onOutput?: OutputHandler): InvokedProcess
  /** Build several processes via `callback` and run them concurrently - the `Process::pool()`. */
  pool(callback: PoolCallback): Promise<ProcessPoolResults>
  /** Alias of {@link Process.pool} for readability - the `Process::concurrently()`. */
  concurrently(callback: PoolCallback): Promise<ProcessPoolResults>
  /**
   * Run `commands` sequentially, piping each step's stdout into the next step's stdin, resolving the
   * final {@link ProcessResult} - the `Process::pipe()`. A failing step short-circuits the
   * chain and its result is returned, mirroring the usual pipe bailing on the first failure.
   */
  pipe(commands: ProcessCommand[]): Promise<ProcessResult>
  /** Swap in a recording fake runner and return it for assertions - the `Process::fake()`. */
  fake(stubs?: FakeStubs): ProcessFake
  /** Build a {@link FakeProcessResult} from partial fields - the `Process::result()` helper. */
  fakeResult(result?: FakeProcessResult): FakeProcessResult
} = {
  command(command: ProcessCommand): PendingProcess {
    return new PendingProcess().command(command)
  },
  path(cwd: string): PendingProcess {
    return new PendingProcess().path(cwd)
  },
  env(vars: Record<string, string>): PendingProcess {
    return new PendingProcess().env(vars)
  },
  timeout(seconds: number): PendingProcess {
    return new PendingProcess().timeout(seconds)
  },
  forever(): PendingProcess {
    return new PendingProcess().forever()
  },
  idleTimeout(seconds: number): PendingProcess {
    return new PendingProcess().idleTimeout(seconds)
  },
  options(extra: SpawnOptions): PendingProcess {
    return new PendingProcess().options(extra)
  },
  input(stdin: string): PendingProcess {
    return new PendingProcess().input(stdin)
  },
  quietly(): PendingProcess {
    return new PendingProcess().quietly()
  },
  run(command: ProcessCommand, onOutput?: OutputHandler): Promise<ProcessResult> {
    return new PendingProcess().run(command, onOutput)
  },
  start(command: ProcessCommand, onOutput?: OutputHandler): InvokedProcess {
    return new PendingProcess().start(command, onOutput)
  },
  async pool(callback: PoolCallback): Promise<ProcessPoolResults> {
    const pool = new ProcessPool()
    callback(pool)
    const results = await Promise.all(pool.processes.map((pending) => pending.run()))
    return new ProcessPoolResults(results)
  },
  concurrently(callback: PoolCallback): Promise<ProcessPoolResults> {
    return Process.pool(callback)
  },
  async pipe(commands: ProcessCommand[]): Promise<ProcessResult> {
    if (commands.length === 0) {
      throw new Error('Process.pipe() requires at least one command.')
    }
    let result: ProcessResult | undefined
    for (const command of commands) {
      const pending = new PendingProcess().command(command)
      if (result !== undefined) {
        pending.input(result.output())
      }
      result = await pending.run()
      if (result.failed()) {
        return result
      }
    }
    return result!
  },
  fake(stubs?: FakeStubs): ProcessFake {
    return installFake(stubs)
  },
  fakeResult(result?: FakeProcessResult): FakeProcessResult {
    return fakeResult(result)
  },
}
