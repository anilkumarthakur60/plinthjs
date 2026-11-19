/**
 * `MakeMigrationCommand` - the `make:migration` equivalent (the conventional
 * migration creator and table guesser). Writes a timestamped migration file from one of three
 * stubs, picking the stub - and the table it fills in - the same way conventional tooling guesses it: from an
 * explicit `--table`/`--create` option, or else from the migration name itself
 * (`create_users_table` → create `users`; `add_email_to_users_table` → alter `users`).
 */
import { GeneratorCommand } from '@plinthjs/console'
import { Str } from '@plinthjs/support'

const MIGRATION_STUB = `import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    //
  }

  async down(schema: Schema): Promise<void> {
    //
  }
}
`

const MIGRATION_CREATE_STUB = `import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('{{ table }}', (table) => {
      table.id()
      table.timestamps()
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('{{ table }}')
  }
}
`

const MIGRATION_UPDATE_STUB = `import { Migration } from '@plinthjs/database'

import type { Schema } from '@plinthjs/database'

export default class extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.table('{{ table }}', (table) => {
      //
    })
  }

  async down(schema: Schema): Promise<void> {
    await schema.table('{{ table }}', (table) => {
      //
    })
  }
}
`

/** A migration name matches `create_<table>[_table]` - the `TableGuesser::CREATE_PATTERNS` equivalent. */
const CREATE_PATTERNS = [/^create_(\w+)_table$/, /^create_(\w+)$/]
/** A migration name matches `..._{to,from,in}_<table>[_table]` - the `CHANGE_PATTERNS` equivalent. */
const CHANGE_PATTERNS = [/.+_(?:to|from|in)_(\w+)_table$/, /.+_(?:to|from|in)_(\w+)$/]

/**
 * Guess the table a migration targets, and whether it creates it, from its snake_case `name` - the
 * `TableGuesser::guess` equivalent. Returns `{ table: undefined, create: false }` when nothing
 * matches (a plain, tableless migration).
 */
export function guessTable(name: string): { table: string | undefined; create: boolean } {
  for (const pattern of CREATE_PATTERNS) {
    const match = pattern.exec(name)
    if (match?.[1]) return { table: match[1], create: true }
  }
  for (const pattern of CHANGE_PATTERNS) {
    const match = pattern.exec(name)
    if (match?.[1]) return { table: match[1], create: false }
  }
  return { table: undefined, create: false }
}

/** Zero-padded date-prefix components - split out so tests can assert on each field. */
function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

export class MakeMigrationCommand extends GeneratorCommand {
  static override signature = 'make:migration {name} {--create=} {--table=} {--path=} {--force}'
  static override description = 'Create a new migration file'

  /** Injectable clock - {@link Migrator}'s tests pin this instead of racing the real one. */
  private clock: () => Date = () => new Date()

  private defaultPath: string | undefined

  /** Set the migrations directory used when `--path` is not given. */
  usingPath(directory: string): this {
    this.defaultPath = directory
    return this
  }

  /** Swap the clock the generated filename's timestamp is read from, for deterministic tests. */
  usingClock(clock: () => Date): this {
    this.clock = clock
    return this
  }

  /** The migration name, snake_cased and trimmed - the conventional `Str::snake(trim($name))` step. */
  private resolvedName(): string {
    const raw = this.argument('name')
    return typeof raw === 'string' ? Str.snake(raw.trim()) : ''
  }

  /**
   * Resolve the target table and create/alter intent: an explicit `--table` wins, then `--create`
   * (which also implies `create`), then the guess from the name, in that order - the
   * `MigrateMakeCommand::handle` equivalent.
   */
  private resolveTable(): { table: string | undefined; create: boolean } {
    const tableOption = this.option('table')
    const createOption = this.option('create')

    if (typeof tableOption === 'string' && tableOption !== '') {
      return { table: tableOption, create: typeof createOption === 'string' && createOption !== '' }
    }
    if (typeof createOption === 'string' && createOption !== '') {
      return { table: createOption, create: true }
    }
    return guessTable(this.resolvedName())
  }

  protected override stub(): string {
    const { table, create } = this.resolveTable()
    if (table === undefined) return MIGRATION_STUB
    return create ? MIGRATION_CREATE_STUB : MIGRATION_UPDATE_STUB
  }

  /** `<directory>/<Y_MM_DD_HHmmss>_<name>.ts` - the `MigrationCreator::getPath` equivalent. */
  protected override getPath(): string {
    const directory = this.migrationsDirectory()
    return `${directory}/${this.datePrefix()}_${this.resolvedName()}.ts`
  }

  protected override replacements(): Record<string, string> {
    return { table: this.resolveTable().table ?? '' }
  }

  protected override type(): string {
    return 'Migration'
  }

  private migrationsDirectory(): string {
    const custom = this.option('path')
    return typeof custom === 'string' && custom !== ''
      ? custom
      : (this.defaultPath ?? 'database/migrations')
  }

  private datePrefix(): string {
    const now = this.clock()
    return (
      `${String(now.getFullYear())}_${pad(now.getMonth() + 1)}_${pad(now.getDate())}_` +
      `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
    )
  }
}
