/**
 * The command base — the Laravel `Illuminate\Console\Command` equivalent. A concrete command
 * declares a static {@link Command.signature} and {@link Command.description}, implements
 * {@link Command.handle}, and reads its bound input via {@link Command.argument}/{@link Command.option}
 * while writing through the injected {@link Output}.
 */

import { Input } from './input'
import { BufferedOutput, Output } from './output'
import { alert as promptAlert } from './prompts'

import type { ProgressBar } from './output'
import type { BoundInput } from './signature'

/** The constructor shape every concrete command class satisfies — used by the {@link Kernel}. */
export type CommandClass = (new () => Command) & {
  signature: string
  description: string
}

/**
 * How a {@link Command} runs another registered command — the slice of {@link Kernel.call} it needs.
 * The {@link Kernel} injects one via {@link Command.setRunner} when it dispatches a command, so
 * {@link Command.call}/{@link Command.callSilently} can re-enter the kernel without importing it.
 */
export type CommandRunner = (
  name: string,
  argv: string[],
  output: Output,
  input: Input,
) => Promise<number>

/**
 * `Command` — the abstract base every Plinth console command extends. Subclasses set the static
 * `signature` (parsed for arguments/options) and `description`, then implement {@link Command.handle}.
 * The {@link Kernel} binds parsed input and an {@link Output} before invoking the handler.
 */
export abstract class Command {
  /** The signature string parsed into the command name plus its arguments/options. */
  static signature = ''

  /** A one-line description shown by the built-in `list` command. */
  static description = ''

  /** The argv bound to this command's declared arguments/options; set by the {@link Kernel}. */
  private boundInput: BoundInput = { arguments: {}, options: {} }

  /** The output channel this command writes through; set by the {@link Kernel}. */
  private output: Output = new Output()

  /** The interactive input prompts read their answers from; set by the {@link Kernel}. */
  private interactiveInput: Input = new Input()

  /**
   * Runs another registered command; injected by the {@link Kernel} via {@link Command.setRunner}.
   * Defaults to a stub that throws, so calling {@link Command.call} on a command that was never
   * dispatched through a kernel fails loudly rather than silently doing nothing.
   */
  private runner: CommandRunner = (name: string): Promise<number> =>
    Promise.reject(
      new Error(
        `Cannot call command "${name}" — this command is not attached to a Kernel. ` +
          'Commands gain call()/callSilently() only when dispatched through Kernel.call().',
      ),
    )

  /**
   * Inject the bound argv, output, and interactive input before {@link Command.handle} runs. Called
   * by the {@link Kernel}; not part of the public command-authoring surface. The interactive input
   * is optional and defaults to an always-exhausted {@link Input} so a non-interactive command needs
   * no input wired.
   */
  bind(input: BoundInput, output: Output, interactiveInput: Input = new Input()): this {
    this.boundInput = input
    this.output = output
    this.interactiveInput = interactiveInput
    return this
  }

  /**
   * Attach the {@link CommandRunner} used by {@link Command.call}/{@link Command.callSilently} to
   * re-enter the kernel. Called by the {@link Kernel} when it dispatches the command; additive and
   * not part of the command-authoring surface.
   */
  setRunner(runner: CommandRunner): this {
    this.runner = runner
    return this
  }

  /**
   * Run another registered command by `name` with the argv tokens `args`, returning its exit code.
   * The Laravel `$this->call($command, $arguments)` equivalent — the called command shares this
   * command's output and interactive input, so its lines appear inline.
   *
   * @throws if this command was not dispatched through a {@link Kernel} (no runner attached), or the
   *         named command is unknown.
   */
  call(name: string, args: string[] = []): Promise<number> {
    return this.runner(name, args, this.output, this.interactiveInput)
  }

  /**
   * Run another registered command by `name` while discarding its output. The Laravel
   * `$this->callSilently($command, $arguments)` equivalent — the called command writes into a
   * throwaway {@link BufferedOutput}, so nothing reaches this command's output. Its interactive input
   * is still shared, and its exit code is returned.
   *
   * @throws if this command was not dispatched through a {@link Kernel} (no runner attached), or the
   *         named command is unknown.
   */
  callSilently(name: string, args: string[] = []): Promise<number> {
    return this.runner(name, args, new BufferedOutput(), this.interactiveInput)
  }

  /**
   * Get a single bound argument by name. The Laravel `$this->argument($name)` equivalent. Returns
   * `undefined` when the argument was omitted and has no default.
   */
  argument(name: string): string | string[] | undefined {
    return this.boundInput.arguments[name]
  }

  /** Get every bound argument keyed by name. The `$this->arguments()` equivalent. */
  arguments(): Record<string, string | string[]> {
    return this.boundInput.arguments
  }

  /**
   * Whether `name` is present among the bound arguments. The Laravel `$this->hasArgument($name)`
   * equivalent — true for any argument resolved onto the command (including signature defaults),
   * false for an optional argument that was omitted with no default.
   */
  hasArgument(name: string): boolean {
    return name in this.boundInput.arguments
  }

  /**
   * Get a single bound option by name. The Laravel `$this->option($name)` equivalent. Flags read
   * back as `boolean`, value options as `string`; `undefined` when absent with no default.
   */
  option(name: string): string | boolean | undefined {
    return this.boundInput.options[name]
  }

  /** Get every bound option keyed by name. The `$this->options()` equivalent. */
  options(): Record<string, string | boolean> {
    return this.boundInput.options
  }

  /**
   * Whether `name` is present among the bound options. The Laravel `$this->hasOption($name)`
   * equivalent — true for any option resolved onto the command (including flags defaulted to
   * `false`), false for a value option that was omitted with no default.
   */
  hasOption(name: string): boolean {
    return name in this.boundInput.options
  }

  /** Write a plain line. The `$this->line()` equivalent. */
  line(message = ''): void {
    this.output.line(message)
  }

  /** Write `count` blank lines (default one). The `$this->newLine()` equivalent. */
  newLine(count = 1): void {
    this.output.newLine(count)
  }

  /** Write an informational line. The `$this->info()` equivalent. */
  info(message: string): void {
    this.output.info(message)
  }

  /** Write a commented (de-emphasised) line. The `$this->comment()` equivalent. */
  comment(message: string): void {
    this.output.comment(message)
  }

  /** Write a warning line. The `$this->warn()` equivalent. */
  warn(message: string): void {
    this.output.warn(message)
  }

  /** Write an error line. The `$this->error()` equivalent. */
  error(message: string): void {
    this.output.error(message)
  }

  /**
   * Write a question-styled line. The Laravel `$this->question()` equivalent — an emphasised line
   * alias routed through the output's info channel (Plinth's line-based {@link Output} carries no
   * dedicated question style, just as {@link Command.info} and friends share its plain rendering).
   */
  question(message: string): void {
    this.output.info(message)
  }

  /**
   * Write a prominent alert banner. The Laravel `$this->alert()` equivalent — reuses the prompt
   * suite's `alert()` (`*** message ***` through the warn channel) so both surfaces render alerts
   * identically.
   */
  alert(message: string): void {
    promptAlert(message, this.output)
  }

  /** Render an ASCII table of `headers` over `rows`. The `$this->table()` equivalent. */
  table(headers: string[], rows: string[][]): void {
    this.output.table(headers, rows)
  }

  /**
   * Create a {@link ProgressBar} over the command's output with `total` steps, driven manually. The
   * Laravel `$this->getOutput()->createProgressBar($total)` equivalent.
   */
  createProgressBar(total: number): ProgressBar {
    return this.output.createProgressBar(total)
  }

  /**
   * Iterate `items`, running `callback` for each while a progress bar advances, returning the
   * produced values. The Laravel `$this->withProgressBar($items, $callback)` equivalent.
   */
  withProgressBar<TItem, TResult>(
    items: readonly TItem[],
    callback: (item: TItem) => TResult,
  ): TResult[] {
    return this.output.withProgressBar(items, callback)
  }

  /**
   * Ask the user a free-text `question`, returning their answer. The Laravel `$this->ask()`
   * equivalent. Writes the prompt to the output, then reads one line from the injected input;
   * an empty answer (or exhausted input) falls back to `defaultAnswer` when one is given.
   */
  ask(question: string, defaultAnswer?: string): string | undefined {
    this.output.line(this.formatQuestion(question, defaultAnswer))
    const answer = this.interactiveInput.readLine()
    if (answer === undefined || answer === '') {
      return defaultAnswer
    }
    return answer
  }

  /**
   * Ask the user for a hidden value (e.g. a password). The Laravel `$this->secret()` equivalent.
   * Without a real TTY the value cannot actually be masked on screen, so this shares {@link ask}'s
   * read path while keeping the distinct method name and semantics; an empty/exhausted answer reads
   * back as `undefined`.
   */
  secret(question: string): string | undefined {
    this.output.line(this.formatQuestion(question))
    const answer = this.interactiveInput.readLine()
    return answer === undefined || answer === '' ? undefined : answer
  }

  /**
   * Ask the user a yes/no `question`, returning a boolean. The Laravel `$this->confirm()`
   * equivalent. Accepts `y`/`yes`/`1`/`true` (case-insensitively) as true and `n`/`no`/`0`/`false`
   * as false; a blank or unrecognised answer (or exhausted input) yields `defaultAnswer`.
   */
  confirm(question: string, defaultAnswer = false): boolean {
    this.output.line(`${question} (yes/no) [${defaultAnswer ? 'yes' : 'no'}]`)
    const answer = this.interactiveInput.readLine()
    if (answer === undefined) {
      return defaultAnswer
    }
    const normalised = answer.trim().toLowerCase()
    if (normalised === '') {
      return defaultAnswer
    }
    if (['y', 'yes', '1', 'true'].includes(normalised)) {
      return true
    }
    if (['n', 'no', '0', 'false'].includes(normalised)) {
      return false
    }
    return defaultAnswer
  }

  /**
   * Ask the user to pick from `choices`, returning the chosen value. The Laravel `$this->choice()`
   * equivalent. The answer may be the option's text or its zero-based index; an unrecognised, blank,
   * or exhausted answer falls back to `defaultChoice` when given, otherwise the first option.
   */
  choice(question: string, choices: string[], defaultChoice?: string): string | undefined {
    this.output.line(question)
    for (const [index, choice] of choices.entries()) {
      this.output.line(`  [${String(index)}] ${choice}`)
    }

    const answer = this.interactiveInput.readLine()
    const fallback = defaultChoice ?? choices[0]
    if (answer === undefined) {
      return fallback
    }

    const trimmed = answer.trim()
    if (trimmed === '') {
      return fallback
    }
    if (choices.includes(trimmed)) {
      return trimmed
    }
    // Allow selecting by zero-based index, e.g. answering "1" picks choices[1].
    if (/^\d+$/.test(trimmed)) {
      const byIndex = choices[Number(trimmed)]
      if (byIndex !== undefined) {
        return byIndex
      }
    }
    return fallback
  }

  /**
   * Ask a free-text `question` while offering `choices` as non-binding suggestions. The Laravel
   * `$this->anticipate()` equivalent — unlike {@link choice}, any answer is accepted (the suggestions
   * are a hint only). The suggestion list is shown after the prompt; a blank or exhausted answer
   * falls back to `defaultAnswer` when given, otherwise `undefined`.
   */
  anticipate(question: string, choices: string[], defaultAnswer?: string): string | undefined {
    this.output.line(this.formatQuestion(question, defaultAnswer))
    if (choices.length > 0) {
      this.output.line(`  (suggestions: ${choices.join(', ')})`)
    }
    const answer = this.interactiveInput.readLine()
    if (answer === undefined || answer === '') {
      return defaultAnswer
    }
    return answer
  }

  /** Render a question prompt, appending a `[default]` hint when a default answer is supplied. */
  private formatQuestion(question: string, defaultAnswer?: string): string {
    return defaultAnswer === undefined ? question : `${question} [${defaultAnswer}]`
  }

  /**
   * Run the command. The Laravel `handle()` equivalent. The return value is the process exit code;
   * `void`/`undefined` is treated as `0` (success) by the {@link Kernel}.
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- void in union is required so subclasses may implement handle() without returning a value
  abstract handle(): number | void | Promise<number | void>
}
