/**
 * Console input - the conventional API question side / Symfony
 * `QuestionHelper` equivalent. An {@link Input} answers prompts by pulling a line from an injectable
 * `source`, so production reads from stdin while tests dequeue scripted answers without touching
 * `process`. {@link ArrayInput} is the in-memory queue used throughout the test suite, and
 * {@link Command.ask}/{@link Command.confirm}/{@link Command.choice}/{@link Command.secret} read
 * through it.
 */

/**
 * Where an {@link Input} pulls each answer from - the injection seam for I/O. Returns the next line
 * of input, or `undefined` once the source is exhausted (the end-of-input / EOF signal).
 */
export type InputSource = () => string | undefined

/** Options for constructing an {@link Input}. */
export interface InputOptions {
  /** Supplies each answer line. Defaults to a source that is always exhausted (returns `undefined`). */
  source?: InputSource
}

/**
 * `Input` - reads answer lines through an injected `source`. The default source is empty (every read is EOF); tests pass {@link ArrayInput} instead
 * so no read ever reaches real stdin.
 */
export class Input {
  protected readonly source: InputSource

  /**
   * @param options Injects the `source`; defaults to an always-exhausted source so a command that
   *                prompts without a wired input falls back to its defaults rather than hanging.
   */
  constructor(options: InputOptions = {}) {
    this.source = options.source ?? ((): undefined => undefined)
  }

  /**
   * Read the next line of input, or `undefined` when the source is exhausted. The Symfony
   * `QuestionHelper::ask` read step equivalent - the one place input reaches in from the outside.
   */
  readLine(): string | undefined {
    return this.source()
  }

  /**
   * Read a value that should not be shown while typed. The base implementation reads a normal line;
   * terminal-backed inputs override it to disable echo.
   */
  readSecret(): string | undefined {
    return this.readLine()
  }
}

/**
 * `ArrayInput` - answers prompts from a fixed queue of `answers` supplied up front, in order. The
 * Symfony `ArrayInput` / `QuestionHelper` test-double equivalent, used to drive interactive commands
 * deterministically in tests. Once the queue is drained every further read is EOF (`undefined`), so
 * the command falls back to prompt defaults.
 */
export class ArrayInput extends Input {
  /** The answers still queued, in the order they will be returned. */
  private readonly queue: string[]

  /**
   * @param answers The answer lines to return, one per {@link Input.readLine}, in order.
   */
  constructor(answers: string[] = []) {
    // Copy into a queue the source closes over, then expose nothing else. This avoids referencing
    // `this` in the `super(...)` argument (illegal before the super call returns), mirroring how
    // BufferedOutput captures its buffer.
    const queue = [...answers]
    super({ source: (): string | undefined => queue.shift() })
    this.queue = queue
  }

  /** The number of answers still queued - convenient for asserting a command consumed them all. */
  remaining(): number {
    return this.queue.length
  }
}
