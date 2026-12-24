/**
 * `MakeSeederCommand`. Writes a `Seeder` subclass stub into the
 * seeders directory (`database/seeders` by default).
 */
import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const SEEDER_STUB = `import { Seeder } from '@plinthjs/database'

import type { Connection } from '@plinthjs/database'

export class {{ class }} extends Seeder {
  async run(connection: Connection): Promise<void> {
    // await connection.table('users').insert({ name: 'Ada' })
  }
}
`

export class MakeSeederCommand extends GeneratorCommand {
  static override signature =
    'make:seeder {name : Its name} {--path= : Folder to use instead of the default} {--force : Overwrite the file if it exists}'
  static override description = 'Create a new seeder class'

  private defaultPath: string | undefined

  /** Set the seeders directory used when `--path` is not given. */
  usingPath(directory: string): this {
    this.defaultPath = directory
    return this
  }

  protected override stub(): string {
    return SEEDER_STUB
  }

  protected override getPath(name: string): string {
    const custom = this.option('path')
    const directory =
      typeof custom === 'string' && custom !== ''
        ? custom
        : (this.defaultPath ?? 'database/seeders')
    return `${directory}/${Str.kebab(Str.studly(name))}.ts`
  }

  protected override replacements(name: string): Record<string, string> {
    return { class: Str.studly(name) }
  }

  protected override type(): string {
    return 'Seeder'
  }
}
