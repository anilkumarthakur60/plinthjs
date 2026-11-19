/**
 * The console kernel - the console application. Commands are registered by class, resolved
 * by name, then parsed and dispatched. A built-in `list` command prints the registered commands.
 */

import { Command } from './command'
import { GeneratorCommand } from './generator-command'
import { Input } from './input'
import { Output } from './output'
import { parseInput, parseSignature } from './signature'

import type { CommandClass } from './command'
import type { Filesystem } from './filesystem'
import type { ParsedSignature } from './signature'

/** A registered command: its class plus the once-parsed signature, cached for fast dispatch. */
interface Registration {
  commandClass: CommandClass
  parsed: ParsedSignature
}

/**
 * `Kernel` - registers and dispatches console commands. Output is injectable per call so the kernel never touches `process` on its own.
 */
export interface KernelOptions {
  /** Filesystem handed to every {@link GeneratorCommand} the kernel runs (default: each uses its own). */
  files?: Filesystem
}

export class Kernel {
  private readonly registry = new Map<string, Registration>()
  private readonly files: Filesystem | undefined

  constructor(options: KernelOptions = {}) {
    this.files = options.files
    // The framework ships a `list` command that introspects the kernel - registered eagerly so it
    // is always available, following the usual default `list` command.
    this.register(makeListCommand(this))
  }

  /**
   * Register a command class. The
   * signature is parsed once here and cached for dispatch.
   */
  register(commandClass: CommandClass): this {
    const parsed = parseSignature(commandClass.signature)
    this.registry.set(parsed.name, { commandClass, parsed })
    return this
  }

  /** Whether a command is registered under `name`. */
  has(name: string): boolean {
    return this.registry.has(name)
  }

  /** The registered command names, in registration order. */
  names(): string[] {
    return [...this.registry.keys()]
  }

  /**
   * Resolve, parse, and run the command named `name` with the given argv `argv` (defaulting to no
   * tokens). Resolves to the command's exit
   * code (`0` when `handle` returns `void`).
   *
   * @throws if no command is registered under `name`, or input binding fails.
   */
  async call(
    name: string,
    argv: string[] = [],
    output: Output = new Output(),
    input: Input = new Input(),
  ): Promise<number> {
    const registration = this.registry.get(name)
    if (!registration) {
      throw new Error(`Command "${name}" is not defined. ${this.didYouMean()}`)
    }

    const bound = parseInput(argv, registration.parsed)
    const command = new registration.commandClass()
    if (this.files !== undefined && command instanceof GeneratorCommand) {
      command.usingFilesystem(this.files)
    }
    command.bind(bound, output, input)
    // Let the command re-enter the kernel via this.call()/callSilently() - the runner mirrors
    // Attach the console application to the dispatched command.
    command.setRunner((subName, subArgv, subOutput, subInput) =>
      this.call(subName, subArgv, subOutput, subInput),
    )

    const result = await command.handle()
    return typeof result === 'number' ? result : 0
  }

  /**
   * Run the kernel from a full argv list: the first token is the command name and the rest are its
   * arguments/options. With no tokens
   * the built-in `list` command runs.
   *
   * @throws if the named command is unknown.
   */
  async run(
    argv: string[],
    output: Output = new Output(),
    input: Input = new Input(),
  ): Promise<number> {
    const [name, ...rest] = argv
    if (name === undefined) {
      return this.call('list', [], output, input)
    }
    return this.call(name, rest, output, input)
  }

  /** The parsed signatures of every registered command - used by the `list` command. */
  registrations(): { name: string; description: string }[] {
    return [...this.registry.values()].map((r) => ({
      name: r.parsed.name,
      description: r.commandClass.description,
    }))
  }

  /** Hint listing known commands, appended to "not defined" errors. */
  private didYouMean(): string {
    const names = this.names()
    return names.length > 0 ? `Available commands: ${names.join(', ')}.` : 'No commands registered.'
  }
}

/**
 * Build the built-in `list` command bound to a specific kernel. The conventional
 * the conventional API default `list` command equivalent - it prints each registered
 * command's name and description.
 */
function makeListCommand(kernel: Kernel): CommandClass {
  class ListCommand extends Command {
    static override signature = 'list'
    static override description = 'List the registered commands'

    override handle(): number {
      this.line('Available commands:')
      const rows = kernel.registrations()
      const width = rows.reduce((max, row) => Math.max(max, row.name.length), 0)
      for (const row of rows) {
        const padded = row.name.padEnd(width)
        this.line(row.description === '' ? `  ${padded}` : `  ${padded}  ${row.description}`)
      }
      return 0
    }
  }
  return ListCommand
}

/**
 * Convenience factory for a fresh {@link Kernel}, optionally pre-registering a batch of command
 * classes.
 */
export function createKernel(commands: CommandClass[] = [], options: KernelOptions = {}): Kernel {
  const kernel = new Kernel(options)
  for (const commandClass of commands) {
    kernel.register(commandClass)
  }
  return kernel
}
