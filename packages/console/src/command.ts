/**
 * The command base — the Laravel `Illuminate\Console\Command` equivalent. A concrete command
 * declares a static {@link Command.signature} and {@link Command.description}, implements
 * {@link Command.handle}, and reads its bound input via {@link Command.argument}/{@link Command.option}
 * while writing through the injected {@link Output}.
 */

import { Output } from './output'
import type { BoundInput } from './signature'

/** The constructor shape every concrete command class satisfies — used by the {@link Kernel}. */
export type CommandClass = (new () => Command) & {
  signature: string
  description: string
}

/**
 * `Command` — the abstract base every Mason console command extends. Subclasses set the static
 * `signature` (parsed for arguments/options) and `description`, then implement {@link Command.handle}.
 * The {@link Kernel} binds parsed input and an {@link Output} before invoking the handler.
 */
export abstract class Command {
  /** The signature string parsed into the command name plus its arguments/options. */
  static signature = ''

  /** A one-line description shown by the built-in `list` command. */
  static description = ''

  /** The argv bound to this command's declared arguments/options; set by the {@link Kernel}. */
  private input: BoundInput = { arguments: {}, options: {} }

  /** The output channel this command writes through; set by the {@link Kernel}. */
  private output: Output = new Output()

  /**
   * Inject the bound input and output before {@link Command.handle} runs. Called by the
   * {@link Kernel}; not part of the public command-authoring surface.
   */
  bind(input: BoundInput, output: Output): this {
    this.input = input
    this.output = output
    return this
  }

  /**
   * Get a single bound argument by name. The Laravel `$this->argument($name)` equivalent. Returns
   * `undefined` when the argument was omitted and has no default.
   */
  argument(name: string): string | string[] | undefined {
    return this.input.arguments[name]
  }

  /** Get every bound argument keyed by name. The `$this->arguments()` equivalent. */
  arguments(): Record<string, string | string[]> {
    return this.input.arguments
  }

  /**
   * Get a single bound option by name. The Laravel `$this->option($name)` equivalent. Flags read
   * back as `boolean`, value options as `string`; `undefined` when absent with no default.
   */
  option(name: string): string | boolean | undefined {
    return this.input.options[name]
  }

  /** Get every bound option keyed by name. The `$this->options()` equivalent. */
  options(): Record<string, string | boolean> {
    return this.input.options
  }

  /** Write a plain line. The `$this->line()` equivalent. */
  line(message = ''): void {
    this.output.line(message)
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
   * Run the command. The Laravel `handle()` equivalent. The return value is the process exit code;
   * `void`/`undefined` is treated as `0` (success) by the {@link Kernel}.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: a command's handle() may return an exit code or nothing; `void` lets subclasses implement it without returning a value.
  abstract handle(): number | void | Promise<number | void>
}
