/**
 * `GeneratorCommand`. A `make:*`
 * command renders a stub string by substituting `{{ placeholder }}` tokens, then writes the result
 * through the injectable {@link Filesystem} seam (default {@link NodeFilesystem}). Subclasses supply
 * the {@link GeneratorCommand.stub}, the target {@link GeneratorCommand.getPath}, and the
 * {@link GeneratorCommand.replacements}; the base orchestrates rendering, overwrite protection, and
 * the write - so generation is fully testable in memory.
 */

import { Command } from './command'
import { NodeFilesystem } from './filesystem'

import type { Filesystem } from './filesystem'

/**
 * Replace every `{{ key }}` token in `stub` with its value from `replacements`. The conventional
 * `GeneratorCommand` stub-replacement step equivalent - whitespace inside the braces is ignored, so
 * `{{ name }}` and `{{name}}` both match the `name` key. Unknown tokens are left untouched.
 */
export function renderStub(stub: string, replacements: Record<string, string>): string {
  return stub.replaceAll(/\{\{\s*(\w+)\s*\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(replacements, key) ? (replacements[key] ?? match) : match,
  )
}

/**
 * `GeneratorCommand` - the abstract base for `make:*` commands. Subclasses set the static
 * `signature`/`description` (the signature should declare a `{name}` argument and may add a
 * `{--force}` flag), then implement {@link GeneratorCommand.stub}, {@link GeneratorCommand.getPath},
 * and {@link GeneratorCommand.replacements}. The {@link GeneratorCommand.filesystem} seam defaults to
 * {@link NodeFilesystem} and can be swapped via {@link GeneratorCommand.usingFilesystem} in tests.
 */
export abstract class GeneratorCommand extends Command {
  /**
   * Filesystem every generator uses when none is injected. Leave unset for the real `node:fs`; set it
   * (or pass `files` to the {@link Kernel}) so generators run in memory without subclassing.
   */
  static defaultFilesystem: Filesystem | undefined

  /** The filesystem the generated file is written through; defaults to the real `node:fs`. */
  protected files: Filesystem = GeneratorCommand.defaultFilesystem ?? new NodeFilesystem()

  /**
   * Swap the {@link Filesystem} the generator writes through, returning `this` for chaining. The
   * injection seam tests use to capture generated files in memory instead of touching disk.
   */
  usingFilesystem(files: Filesystem): this {
    this.files = files
    return this
  }

  /** The raw stub template, containing `{{ placeholder }}` tokens. */
  protected abstract stub(): string

  /**
   * The destination path for the generated file, derived from the resolved `name`.
   */
  protected abstract getPath(name: string): string

  /**
   * The `{{ placeholder }}` → value map applied to the stub for the resolved `name`.g. `{ class: 'Foo', namespace: 'App' }`).
   */
  protected abstract replacements(name: string): Record<string, string>

  /**
   * Render the stub for the `name` argument and write it to {@link GeneratorCommand.getPath}. Refuses to overwrite an existing file unless a
   * `--force` option is present and set, reporting the outcome through the command output. Returns
   * `0` on success and `1` when the file already exists and was not forced.
   */
  override handle(): number | Promise<number> {
    return this.generate()
  }

  /** Write the file; see {@link GeneratorCommand.handle}. */
  protected generate(): number {
    const name = this.qualifyName()
    const path = this.getPath(name)

    if (this.files.exists(path) && this.option('force') !== true) {
      this.error(`${this.type()} [${path}] already exists.`)
      return 1
    }

    this.files.write(path, renderStub(this.stub(), this.replacements(name)))
    this.info(`${this.type()} [${path}] created successfully.`)
    return 0
  }

  /**
   * A human label for the thing being generated, used in output (e.g. `Class`). Defaults to the
   * command's constructor name with a trailing `Command` stripped; override for a nicer label.
   */
  protected type(): string {
    return this.constructor.name.replace(/Command$/, '')
  }

  /** Resolve the required `name` argument, the seed for the path and replacements. */
  private qualifyName(): string {
    const name = this.argument('name')
    if (typeof name !== 'string' || name === '') {
      throw new Error('A generator requires a non-empty "name" argument.')
    }
    return name
  }
}
