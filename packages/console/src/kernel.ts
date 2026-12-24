/**
 * The console kernel - the console application. Commands are registered by class, resolved
 * by name, then parsed and dispatched. The built-in `list` and `help` commands describe them.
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
    // Both introspect the kernel, so they are always available.
    this.register(makeListCommand(this))
    this.register(makeHelpCommand(this))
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
   * Run the kernel from a full argv list: the command's name, which may be several words, then its
   * arguments and options. With no tokens the built-in `list` command runs. `help <command>`,
   * `<command> --help` and `<command> -h` describe a command instead of running it.
   *
   * A failure is printed as one line and resolves to exit code `1`; add `--verbose` for the stack.
   * Use {@link Kernel.call} to get the error itself.
   */
  async run(
    argv: string[],
    output: Output = new Output(),
    input: Input = new Input(),
  ): Promise<number> {
    if (argv.length === 0) return this.call('list', [], output, input)

    const [name, rest] = this.resolve(argv)
    const registration = this.registry.get(name)
    if (registration === undefined) {
      const flag = argv.findIndex((token) => token.startsWith('-'))
      const words = argv.slice(0, flag === -1 ? undefined : flag)
      // A topic on its own, as in `plinth db`, lists its commands.
      if (words.length === 1 && this.names().some((each) => each.startsWith(`${words[0]!} `))) {
        return this.call('list', words, output)
      }
      const wanted = words.slice(0, 2).join(' ') || argv[0]!
      output.error(`There is no command named "${wanted}".`)
      let close = closest(wanted, this.names())
      if (close.length === 0 && words.length > 0) close = closest(words[0]!, this.names())
      if (close.length > 0) output.line(`Did you mean ${close.join(' or ')}?`)
      output.line('Run "plinth list" to see every command.')
      return 1
    }
    if (rest.includes('--help') || rest.includes('-h'))
      return this.call('help', name.split(' '), output)

    const declared = registration.parsed.options.some((option) => option.name === 'verbose')
    const verbose = !declared && rest.includes('--verbose')
    try {
      return await this.call(
        name,
        verbose ? rest.filter((token) => token !== '--verbose') : rest,
        output,
        input,
      )
    } catch (error) {
      const detail = error instanceof Error ? error : new Error(String(error))
      output.error(detail.message === '' ? detail.name : detail.message)
      output.line(
        verbose
          ? (detail.stack ?? '')
          : `Run "plinth ${name} --help" for usage, or add --verbose for the full error.`,
      )
      return 1
    }
  }

  /**
   * Split argv into a command name and its input. Names may have several words (`db migrate`), so
   * the longest one that matches wins.
   */
  resolve(argv: readonly string[]): [name: string, rest: string[]] {
    for (let length = Math.min(argv.length, 3); length > 0; length -= 1) {
      const name = argv.slice(0, length).join(' ')
      if (this.registry.has(name)) return [name, argv.slice(length)]
    }
    return [argv[0] ?? '', argv.slice(1)]
  }

  /** Register several command classes, in order. */
  registerAll(commands: Iterable<CommandClass>): this {
    for (const command of commands) this.register(command)
    return this
  }

  /** The name, description and parsed signature of every registered command. */
  registrations(): { name: string; description: string; signature: ParsedSignature }[] {
    return [...this.registry.values()].map((r) => ({
      name: r.parsed.name,
      description: r.commandClass.description,
      signature: r.parsed,
    }))
  }

  /** Hint listing known commands, appended to "not defined" errors. */
  private didYouMean(): string {
    const names = this.names()
    return names.length > 0 ? `Available commands: ${names.join(', ')}.` : 'No commands registered.'
  }
}

/** Up to three names that look like `wanted`: the same start, the same last part, or a typo away. */
function closest(wanted: string, names: readonly string[]): string[] {
  const scored = names
    .map((name) => {
      const partial = wanted.length > 2 && (name.startsWith(wanted) || name.endsWith(` ${wanted}`))
      return { name, score: partial ? 0 : distance(wanted, name) }
    })
    .filter(({ name, score }) => score <= Math.max(1, Math.floor(name.length / 4)))
  scored.sort((a, b) => a.score - b.score)
  return scored.slice(0, 3).map(({ name }) => name)
}

/** The number of single-character edits between two strings. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const change = previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      row.push(Math.min(change, previous[j]! + 1, row[j - 1]! + 1))
    }
    previous = row
  }
  return previous[b.length]!
}

/** The topic of a command: the first word of a name with several, as in `db migrate`. */
function topicOf(name: string): string {
  const space = name.search(/[ :]/)
  return space === -1 ? '' : name.slice(0, space)
}

/** Build the built-in `list` command: every command, grouped by topic. */
function makeListCommand(kernel: Kernel): CommandClass {
  class ListCommand extends Command {
    static override signature = 'list {topic? : Only this topic, such as add or db}'
    static override description = 'List the registered commands'

    override handle(): number {
      const only = this.argument('topic')
      const groups = new Map<string, { name: string; description: string }[]>()
      const all = kernel.registrations()
      for (const row of all) {
        const group = topicOf(row.name)
        if (typeof only === 'string' && group !== only) continue
        groups.set(group, [...(groups.get(group) ?? []), row])
      }
      if (groups.size === 0) {
        this.error(`There are no commands in the topic "${String(only)}".`)
        return 1
      }
      const width = Math.max(...[...groups.values()].flat().map((row) => row.name.length))
      const names = [...groups.keys()]
      names.sort((a, b) => a.localeCompare(b))
      this.line('Available commands:')
      for (const group of names) {
        if (group !== '') this.comment(` ${group}`)
        for (const row of groups.get(group)!) {
          this.line(`  ${row.name.padEnd(width)}  ${row.description}`.trimEnd())
        }
      }
      return 0
    }
  }
  return ListCommand
}

/** Build the built-in `help` command, which describes one command's arguments and options. */
function makeHelpCommand(kernel: Kernel): CommandClass {
  class HelpCommand extends Command {
    static override signature = 'help {command?* : The command to describe}'
    static override description = 'Show how to use a command'

    override async handle(): Promise<number> {
      const words = this.argument('command') as string[]
      if (words.length === 0) return this.call('list')
      const wanted = words.join(' ')
      if (words.length === 1 && kernel.names().some((name) => name.startsWith(`${wanted} `))) {
        return this.call('list', words)
      }
      const found = kernel.registrations().find((row) => row.name === wanted)
      if (found === undefined) {
        this.error(`There is no command named "${wanted}".`)
        return 1
      }
      const { arguments: args, options } = found.signature
      if (found.description !== '') {
        this.line(found.description)
        this.newLine()
      }
      const usage = args.map((arg) => {
        const label = arg.isArray ? `${arg.name}...` : arg.name
        return arg.required ? `<${label}>` : `[${label}]`
      })
      this.comment('Usage:')
      this.line(
        `  ${['plinth', wanted, ...usage, ...(options.length > 0 ? ['[options]'] : [])].join(' ')}`,
      )
      this.section(
        'Arguments:',
        args.map((arg) => [arg.name, describe(arg.description, arg.default)]),
      )
      this.section('Options:', [
        ...options.map((option): [string, string] => [
          option.takesValue ? `--${option.name}=<value>` : `--${option.name}`,
          describe(option.description, option.default),
        ]),
        ['--help', 'Show this help'],
      ])
      return 0
    }

    private section(title: string, rows: [string, string][]): void {
      if (rows.length === 0) return
      const width = Math.max(...rows.map(([name]) => name.length))
      this.newLine()
      this.comment(title)
      for (const [name, text] of rows) this.line(`  ${name.padEnd(width)}  ${text}`.trimEnd())
    }
  }
  return HelpCommand
}

/** An argument or option's description, followed by its default when it has one worth showing. */
function describe(text = '', fallback?: string | string[] | boolean): string {
  return typeof fallback === 'string' ? `${text} [default: ${fallback}]`.trim() : text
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
