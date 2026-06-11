/**
 * Testing helpers — a fake process runner that records spawned commands and returns stubbed results
 * instead of touching the OS, plus the assertions to verify what ran. The Laravel `Process::fake()` /
 * `Illuminate\Process\FakeProcessResult` + `FakeProcessSequence` equivalent.
 *
 * {@link installFake} swaps the active {@link ProcessRunner} for one that, on every `run`/`start`,
 * matches the command against the configured stubs, records the invocation, and returns an
 * {@link InvokedProcess} resolving the stubbed {@link ProcessResult} — no process is spawned. Inspect
 * what ran with {@link ProcessFake.assertRan}, {@link ProcessFake.assertRanTimes},
 * {@link ProcessFake.assertNotRan}, and {@link ProcessFake.assertNothingRan}.
 */

import { InvokedProcess, resetProcessRunner, setProcessRunner } from './process'

import type {
  ChildLike,
  OutputHandler,
  PendingProcess,
  ProcessCommand,
  ReadableLike,
  WritableLike,
} from './process'

/**
 * A stubbed process outcome — the captured output and exit code a fake returns for a matched command.
 * All fields are optional and default to empty output / exit code `0` (success). The Laravel
 * `Process::result(...)` / `FakeProcessResult` equivalent.
 */
export interface FakeProcessResult {
  /** The standard output the stubbed result reports. Defaults to `''`. */
  output?: string
  /** The standard error the stubbed result reports. Defaults to `''`. */
  errorOutput?: string
  /** The exit code the stubbed result reports. Defaults to `0`. */
  exitCode?: number
}

/** Build a {@link FakeProcessResult} from partial fields — the `Process::result(...)` helper equivalent. */
export function fakeResult(result?: FakeProcessResult): FakeProcessResult {
  return {
    output: result?.output ?? '',
    errorOutput: result?.errorOutput ?? '',
    exitCode: result?.exitCode ?? 0,
  }
}

/**
 * A stub value mapped from a command pattern — either a {@link FakeProcessResult} or a factory that
 * receives the resolved command line and returns one (the Laravel result closure).
 */
export type FakeStub = FakeProcessResult | ((command: string) => FakeProcessResult)

/**
 * The stub map passed to {@link Process.fake} — keys are command patterns (a `*` wildcard matches any
 * run, or an exact string), values are the {@link FakeStub} to return when a command matches.
 */
export type FakeStubs = Record<string, FakeStub>

/** A predicate over a recorded command line, accepted by the `assert*` methods alongside a pattern. */
export type CommandPredicate = (command: string) => boolean

/** A single recorded invocation — the command line that ran. Stored in order by the fake. */
export interface RecordedProcess {
  /** The rendered command line that was run. */
  command: string
  /** The original {@link ProcessCommand} as given (string or argv array). */
  raw: ProcessCommand
}

/** Escape a string so it can be embedded literally inside a `RegExp`. */
function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

/** Whether `command` matches `pattern`, where `*` in the pattern is a wildcard (else exact match). */
function matchesPattern(pattern: string, command: string): boolean {
  if (!pattern.includes('*')) {
    return pattern === command
  }
  const source =
    '^' +
    pattern
      .split('*')
      .map((part) => escapeRegExp(part))
      .join('.*') +
    '$'
  return new RegExp(source, 's').test(command)
}

/** Resolve a {@link FakeStub} (value or factory) into a concrete {@link FakeProcessResult}. */
function resolveStub(stub: FakeStub, command: string): FakeProcessResult {
  return typeof stub === 'function' ? stub(command) : stub
}

/**
 * `ProcessFake` — the recording, stubbing process runner installed by {@link Process.fake}, the
 * Laravel `Illuminate\Process\Factory` in fake mode. It records every command run through it and
 * returns the stubbed {@link ProcessResult} for the first matching pattern (or an empty success when
 * nothing matches), spawning nothing. Use the `assert*` methods to express test expectations.
 */
export class ProcessFake {
  /** Every command run through the fake, in order — the recorded-invocations log. */
  readonly recorded: RecordedProcess[] = []
  private readonly stubs: FakeStubs

  /** Whether a command matching no stub throws instead of getting an empty success. */
  private strayPrevention = false

  /**
   * @param stubs Map of command pattern → {@link FakeStub}; unmatched commands get an empty success.
   */
  constructor(stubs?: FakeStubs) {
    this.stubs = stubs ?? {}
  }

  /**
   * Forbid stray processes: while this fake is installed, running a command that matches none of the
   * configured stub patterns throws instead of silently returning an empty success — the Laravel
   * `Process::preventStrayProcesses()`. Returns `this` so it chains off `Process.fake(...)`.
   */
  preventStrayProcesses(): this {
    this.strayPrevention = true
    return this
  }

  /**
   * The {@link ProcessRunner} this fake installs — records the command, resolves the matching stub
   * (or empty success), and returns an already-finished {@link InvokedProcess}. No OS process spawns.
   * When {@link ProcessFake.preventStrayProcesses} is active, an un-stubbed command throws (and is
   * not recorded) instead of receiving the empty-success fallback.
   */
  run(pending: PendingProcess, onOutput?: OutputHandler): InvokedProcess {
    const config = pending.resolve()

    let stub: FakeProcessResult | undefined
    for (const [pattern, value] of Object.entries(this.stubs)) {
      if (matchesPattern(pattern, config.commandLine)) {
        stub = resolveStub(value, config.commandLine)
        break
      }
    }
    if (stub === undefined && this.strayPrevention) {
      throw new Error(
        `Attempted process [${config.commandLine}] without a matching fake (preventStrayProcesses is active).`,
      )
    }

    this.recorded.push({ command: config.commandLine, raw: config.command })

    return makeFakeInvoked(
      config.commandLine,
      stub ?? fakeResult(),
      config.input,
      config.quiet ? undefined : onOutput,
    )
  }

  /** All recorded commands matching `matcher` (a `*`-pattern string, or a predicate). */
  private matching(matcher: string | CommandPredicate): RecordedProcess[] {
    const predicate: CommandPredicate =
      typeof matcher === 'function' ? matcher : (command) => matchesPattern(matcher, command)
    return this.recorded.filter((record) => predicate(record.command))
  }

  /** Describe a matcher for assertion messages. */
  private static describe(matcher: string | CommandPredicate): string {
    return typeof matcher === 'function' ? 'matching the given predicate' : `[${matcher}]`
  }

  /**
   * Assert at least one command matching `matcher` was run — the Laravel `Process::assertRan`. Throws
   * when none matched. `matcher` is a `*`-wildcard pattern (or exact string), or a predicate.
   */
  assertRan(matcher: string | CommandPredicate): void {
    if (this.matching(matcher).length === 0) {
      throw new Error(
        `Expected a process ${ProcessFake.describe(matcher)} to have been run, but it was not.`,
      )
    }
  }

  /**
   * Assert exactly `times` commands matching `matcher` were run — the Laravel `Process::assertRanTimes`.
   * Throws when the count differs.
   */
  assertRanTimes(matcher: string | CommandPredicate, times: number): void {
    const count = this.matching(matcher).length
    if (count !== times) {
      throw new Error(
        `Expected a process ${ProcessFake.describe(matcher)} to have been run ${String(times)} time(s), but it ran ${String(count)} time(s).`,
      )
    }
  }

  /**
   * Assert no command matching `matcher` was run — the Laravel `Process::assertNotRan`. Throws when
   * one or more matched.
   */
  assertNotRan(matcher: string | CommandPredicate): void {
    const count = this.matching(matcher).length
    if (count > 0) {
      throw new Error(
        `Expected a process ${ProcessFake.describe(matcher)} not to have been run, but it ran ${String(count)} time(s).`,
      )
    }
  }

  /** Assert no process at all was run — the Laravel `Process::assertNothingRan`. Throws otherwise. */
  assertNothingRan(): void {
    if (this.recorded.length > 0) {
      const names = this.recorded.map((record) => record.command).join(', ')
      throw new Error(
        `Expected no processes to have been run, but ${String(this.recorded.length)} ran: [${names}].`,
      )
    }
  }
}

/** Build an already-finished {@link InvokedProcess} backed by a fake child for a stubbed result. */
function makeFakeInvoked(
  command: string,
  stub: FakeProcessResult,
  input: string | undefined,
  onOutput: OutputHandler | undefined,
): InvokedProcess {
  return new InvokedProcess(new FakeChildProcess(fakeResult(stub)), command, input, onOutput)
}

/**
 * A minimal stand-in for a Node `ChildProcess` (satisfying {@link ChildLike}) that emits the stubbed
 * output then closes on the next microtask — enough for {@link InvokedProcess} without spawning.
 */
class FakeChildProcess implements ChildLike {
  readonly pid: number | undefined = undefined
  readonly stdout: ReadableLike
  readonly stderr: ReadableLike
  readonly stdin: WritableLike = new FakeWritable()
  private closeHandler: ((code: number | null) => void) | undefined

  constructor(result: FakeProcessResult) {
    const out = new FakeStream(result.output ?? '')
    const err = new FakeStream(result.errorOutput ?? '')
    this.stdout = out
    this.stderr = err
    queueMicrotask(() => {
      out.flush()
      err.flush()
      this.closeHandler?.(result.exitCode ?? 0)
    })
  }

  on(event: 'error' | 'close', listener: (arg: never) => void): this {
    if (event === 'close') {
      this.closeHandler = listener as (code: number | null) => void
    }
    return this
  }

  kill(_signal?: NodeJS.Signals | number): boolean {
    return true
  }
}

/** A readable-stream stand-in that delivers a single buffered chunk to its `data` listener. */
class FakeStream implements ReadableLike {
  private readonly chunk: string
  private handler: ((chunk: string) => void) | undefined

  constructor(chunk: string) {
    this.chunk = chunk
  }

  on(_event: 'data', listener: (chunk: Buffer | string) => void): this {
    this.handler = listener
    return this
  }

  flush(): void {
    if (this.chunk.length > 0) {
      this.handler?.(this.chunk)
    }
  }
}

/** A writable-stream stand-in for stdin — swallows whatever the process writes. */
class FakeWritable implements WritableLike {
  end(_input?: string): void {
    // No-op: a faked process consumes no real stdin.
  }
}

/** The currently installed {@link ProcessFake}, if {@link Process.fake} is active. */
let currentFake: ProcessFake | undefined

/**
 * Install a {@link ProcessFake} as the active runner so `run`/`start` return stubbed results instead
 * of spawning — the Laravel `Process::fake()`. Returns the fake for assertions. Call {@link clearFake}
 * (or `Process.fake` again) to reinstall/replace.
 */
export function installFake(stubs?: FakeStubs): ProcessFake {
  const fake = new ProcessFake(stubs)
  currentFake = fake
  setProcessRunner((pending, onOutput) => fake.run(pending, onOutput))
  return fake
}

/** The active {@link ProcessFake}, or `undefined` when not faking. */
export function activeFake(): ProcessFake | undefined {
  return currentFake
}

/** Uninstall any active fake and restore the real spawning runner — the Laravel test teardown. */
export function clearFake(): void {
  currentFake = undefined
  resetProcessRunner()
}
