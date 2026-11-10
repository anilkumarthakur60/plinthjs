/**
 * `MakeClassCommand` — a concrete {@link GeneratorCommand}, the Laravel `make:class` equivalent.
 * It exists to prove the generator base end to end: given a name it renders a minimal class stub and
 * writes a `.ts` file under `src/`. The class name is normalised to StudlyCase via `@plinthjs/support`'s
 * {@link Str}.
 */

import { Str } from '@plinthjs/support'

import { GeneratorCommand } from './generator-command'

/** The stub rendered by {@link MakeClassCommand}; `{{ class }}` is substituted at generation time. */
const CLASS_STUB = `export class {{ class }} {
  //
}
`

/**
 * `MakeClassCommand` — generates an empty class. The signature declares the required `name` argument
 * and a `--force` flag to allow overwriting, mirroring Laravel's generator commands.
 */
export class MakeClassCommand extends GeneratorCommand {
  static override signature = 'make:class {name} {--force}'
  static override description = 'Create a new class'

  /** A minimal class definition with a single `{{ class }}` placeholder. */
  protected override stub(): string {
    return CLASS_STUB
  }

  /** Write to `src/<StudlyName>.ts`, the conventional location for a generated class. */
  protected override getPath(name: string): string {
    return `src/${Str.studly(name)}.ts`
  }

  /** Substitute the StudlyCase class name into the stub. */
  protected override replacements(name: string): Record<string, string> {
    return { class: Str.studly(name) }
  }

  /** Label used in the generator's success/exists output. */
  protected override type(): string {
    return 'Class'
  }
}
