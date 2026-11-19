import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ArrayInput,
  BufferedOutput,
  Command,
  InMemoryFilesystem,
  Input,
  parseInput,
  parseSignature,
} from '@plinthjs/console'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  guessTable,
  MakeMigrationCommand,
  MigrateCommand,
  MigrateFreshCommand,
  MigrateRefreshCommand,
  MigrateResetCommand,
  MigrateRollbackCommand,
  MigrateStatusCommand,
} from './commands'
import { loadMigrations, Migration, Migrator } from './migrations'
import { Schema } from './schema'

import { sqliteConnection } from '.'

import type { Connection } from './connection'
import type { MigrationEntry } from './migrations'
import type { CommandClass } from '@plinthjs/console'

class CreateUsers extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('users', (table) => {
      table.id()
      table.string('name')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('users')
  }
}

class CreatePosts extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('posts', (table) => {
      table.id()
      table.string('title')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('posts')
  }
}

class CreateComments extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('comments', (table) => {
      table.id()
      table.string('body')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('comments')
  }
}

// A deliberate foreign-key cycle: `a` references `b` and `b` references `a`. Neither can be
// created after the other in a "parents first" order - proving `fresh()` really does need the
// foreign-key-checks-disabled wrapping `dropAllTables` gives it, not just a lucky drop order.
class CreateA extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('a', (table) => {
      table.id()
      table.unsignedBigInteger('b_id').nullable()
      table.foreign('b_id').references('id').on('b')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('a')
  }
}
class CreateB extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('b', (table) => {
      table.id()
      table.unsignedBigInteger('a_id').nullable()
      table.foreign('a_id').references('id').on('a')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('b')
  }
}

const users: MigrationEntry = { name: 'create_users', migration: new CreateUsers() }
const posts: MigrationEntry = { name: 'create_posts', migration: new CreatePosts() }
const comments: MigrationEntry = { name: 'create_comments', migration: new CreateComments() }

describe('Migrator - rollback batch/step targeting', () => {
  let db: Connection
  let schema: Schema
  let migrator: Migrator

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
    migrator = new Migrator(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('rollback() with no options rolls back the whole last batch, not a single migration', async () => {
    await migrator.run([users]) // batch 1
    await migrator.run([users, posts, comments]) // batch 2: posts and comments
    const rolledBack = await migrator.rollback([users, posts, comments])
    expect(rolledBack).toHaveLength(2)
    expect(rolledBack).toEqual(expect.arrayContaining(['create_comments', 'create_posts']))
  })

  it('rollback({ batch }) rolls back one specific batch, regardless of recency', async () => {
    await migrator.run([users]) // batch 1
    await migrator.run([users, posts]) // batch 2
    await migrator.run([users, posts, comments]) // batch 3

    expect(await migrator.rollback([users, posts, comments], { batch: 1 })).toEqual([
      'create_users',
    ])
    expect(await schema.hasTable('users')).toBe(false)
    expect(await schema.hasTable('posts')).toBe(true)
    expect(await schema.hasTable('comments')).toBe(true)
  })

  it('rollback({ step }) counts individual migrations back, crossing batch boundaries', async () => {
    await migrator.run([users]) // batch 1
    await migrator.run([users, posts]) // batch 2
    await migrator.run([users, posts, comments]) // batch 3

    expect(await migrator.rollback([users, posts, comments], { step: 2 })).toEqual([
      'create_comments',
      'create_posts',
    ])
    expect(await schema.hasTable('users')).toBe(true)
    expect(await schema.hasTable('posts')).toBe(false)
    expect(await schema.hasTable('comments')).toBe(false)
  })

  it('a bare number still means "this many individual migrations" (backward-compatible shape)', async () => {
    await migrator.run([users])
    await migrator.run([users, posts])
    expect(await migrator.rollback([users, posts], 1)).toEqual(['create_posts'])
  })
})

describe('Migrator - status', () => {
  let db: Connection
  let migrator: Migrator

  beforeEach(() => {
    db = sqliteConnection()
    migrator = new Migrator(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('reports each migration with its batch, or pending when it has not run', async () => {
    await migrator.run([users])
    expect(await migrator.status([users, posts])).toEqual([
      { name: 'create_users', batch: 1, ran: true },
      { name: 'create_posts', batch: null, ran: false },
    ])
  })
})

describe('Migrator - refresh', () => {
  let db: Connection
  let schema: Schema
  let migrator: Migrator

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
    migrator = new Migrator(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('with no step, resets and re-runs every migration (data does not survive)', async () => {
    await migrator.run([users, posts])
    await db.table('users').insert({ name: 'Ada' })

    expect(await migrator.refresh([users, posts])).toEqual(['create_users', 'create_posts'])
    expect(await schema.hasTable('users')).toBe(true)
    expect(await db.table('users').get()).toEqual([])
  })

  it('with a step, only rolls back and re-runs that many recent migrations', async () => {
    await migrator.run([users]) // batch 1
    await migrator.run([users, posts]) // batch 2

    expect(await migrator.refresh([users, posts], { step: 1 })).toEqual(['create_posts'])
    expect(await migrator.ran()).toEqual(['create_users', 'create_posts'])
  })
})

describe('Migrator - fresh', () => {
  let db: Connection
  let schema: Schema
  let migrator: Migrator

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
    migrator = new Migrator(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('drops every table (including the ledger) then re-migrates from scratch', async () => {
    await migrator.run([users, posts])
    await db.table('users').insert({ name: 'Ada' })

    expect(await migrator.fresh([users, posts])).toEqual(['create_users', 'create_posts'])
    expect(await db.table('users').get()).toEqual([]) // recreated empty, old row gone
    expect(await migrator.status([users, posts])).toEqual([
      { name: 'create_users', batch: 1, ran: true },
      { name: 'create_posts', batch: 1, ran: true },
    ])
  })

  it('handles a genuine foreign-key cycle between two tables', async () => {
    // Enforcement off by default on a fresh connection (matching every other test in this
    // package) - turn it on so the cycle can actually fail without the disable/enable wrapping.
    await db.statement('PRAGMA foreign_keys = ON')
    const a: MigrationEntry = { name: 'create_a', migration: new CreateA() }
    const b: MigrationEntry = { name: 'create_b', migration: new CreateB() }

    await migrator.run([a, b])
    await expect(migrator.fresh([a, b])).resolves.toEqual(['create_a', 'create_b'])
    expect(await schema.hasTable('a')).toBe(true)
    expect(await schema.hasTable('b')).toBe(true)
  })

  it('pretend leaves every table (including the ledger) untouched, but reports the drop SQL', async () => {
    await migrator.run([users])
    const printed: string[] = []
    db.listen((event) => printed.push(event.sql))

    await migrator.fresh([users], { pretend: true })

    expect(await schema.hasTable('users')).toBe(true)
    expect(await schema.hasTable('migrations')).toBe(true)
    expect(printed.some((sql) => sql.toUpperCase().includes('DROP TABLE'))).toBe(true)
  })
})

describe('Migrator - pretend (run/rollback)', () => {
  let db: Connection
  let schema: Schema
  let migrator: Migrator

  beforeEach(() => {
    db = sqliteConnection()
    schema = new Schema(db)
    migrator = new Migrator(db)
  })
  afterEach(async () => {
    await db.close()
  })

  it('run({ pretend: true }) captures the CREATE TABLE without creating anything', async () => {
    const printed: string[] = []
    db.listen((event) => printed.push(event.sql))

    expect(await migrator.run([users], { pretend: true })).toEqual(['create_users'])
    expect(await schema.hasTable('users')).toBe(false)
    expect(printed.some((sql) => sql.includes('CREATE TABLE') && sql.includes('users'))).toBe(true)
  })

  it('rollback({ pretend: true }) leaves the table and the ledger row in place', async () => {
    await migrator.run([users])
    expect(await migrator.rollback([users], { pretend: true })).toEqual(['create_users'])
    expect(await schema.hasTable('users')).toBe(true)
    expect(await migrator.ran()).toEqual(['create_users'])
  })
})

describe('loadMigrations', () => {
  const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '.migrations-fixture')

  beforeEach(async () => {
    await mkdir(fixtureDir, { recursive: true })
  })
  afterEach(async () => {
    await rm(fixtureDir, { recursive: true, force: true })
  })

  it('loads every file, sorted by filename, instantiating each default export', async () => {
    await writeFile(
      path.join(fixtureDir, '2024_01_01_000000_create_widgets.ts'),
      `import { Migration } from '../migrations'\n\n` +
        `export default class extends Migration {\n` +
        `  async up(schema) {\n` +
        `    await schema.create('widgets', (table) => table.id())\n` +
        `  }\n` +
        `  async down(schema) {\n` +
        `    await schema.dropIfExists('widgets')\n` +
        `  }\n` +
        `}\n`,
    )
    await writeFile(
      path.join(fixtureDir, '2024_01_02_000000_create_gadgets.ts'),
      `import { Migration } from '../migrations'\n\n` +
        `export default class extends Migration {\n` +
        `  async up(schema) {\n` +
        `    await schema.create('gadgets', (table) => table.id())\n` +
        `  }\n` +
        `  async down(schema) {\n` +
        `    await schema.dropIfExists('gadgets')\n` +
        `  }\n` +
        `}\n`,
    )

    const entries = await loadMigrations(fixtureDir)
    expect(entries.map((e) => e.name)).toEqual([
      '2024_01_01_000000_create_widgets',
      '2024_01_02_000000_create_gadgets',
    ])
    for (const entry of entries) expect(entry.migration).toBeInstanceOf(Migration)
  })

  it('a missing directory yields an empty list rather than throwing', async () => {
    expect(await loadMigrations(path.join(fixtureDir, 'does-not-exist'))).toEqual([])
  })
})

describe('make:migration - table guessing', () => {
  it('create_<table>_table implies a create stub for <table>', () => {
    expect(guessTable('create_users_table')).toEqual({ table: 'users', create: true })
  })
  it('add_x_to_<table>_table implies an update stub for <table>', () => {
    expect(guessTable('add_email_to_users_table')).toEqual({ table: 'users', create: false })
  })
  it('a name matching neither pattern guesses nothing', () => {
    expect(guessTable('seed_default_roles')).toEqual({ table: undefined, create: false })
  })
})

/** Bind a fresh command over `argv`, wired to an in-memory filesystem and a fixed clock. */
function makeCommand(
  argv: string[],
  clock: Date,
): { command: MakeMigrationCommand; files: InMemoryFilesystem } {
  const parsed = parseInput(argv, parseSignature(MakeMigrationCommand.signature))
  const files = new InMemoryFilesystem()
  const command = new MakeMigrationCommand()
  command.bind(parsed, new BufferedOutput())
  command.usingFilesystem(files).usingClock(() => clock)
  return { command, files }
}

describe('make:migration - file generation', () => {
  it('create_<table>_table writes a timestamped file from the create stub', () => {
    const { command, files } = makeCommand(['create_widgets_table'], new Date(2024, 0, 5, 9, 3, 7))
    expect(command.handle()).toBe(0)

    const filePath = 'database/migrations/2024_01_05_090307_create_widgets_table.ts'
    expect(files.paths()).toEqual([filePath])
    const contents = files.get(filePath)
    expect(contents).toContain("schema.create('widgets'")
    expect(contents).toContain('extends Migration')
  })

  it('add_x_to_<table>_table writes the update stub, targeting the guessed table', () => {
    const { command, files } = makeCommand(
      ['add_email_to_users_table'],
      new Date(2024, 5, 1, 0, 0, 0),
    )
    expect(command.handle()).toBe(0)

    const filePath = 'database/migrations/2024_06_01_000000_add_email_to_users_table.ts'
    const contents = files.get(filePath)
    expect(contents).toContain("schema.table('users'")
    expect(contents).not.toContain('schema.create(')
  })

  it('--table overrides the guess and forces the update stub even for a "create_" name', () => {
    const { command, files } = makeCommand(
      ['create_widgets_table', '--table=gadgets'],
      new Date(2024, 0, 1),
    )
    expect(command.handle()).toBe(0)

    const contents = files.get('database/migrations/2024_01_01_000000_create_widgets_table.ts')
    expect(contents).toContain("schema.table('gadgets'")
  })

  it('a plain, tableless name writes the bare stub untouched', () => {
    const { command, files } = makeCommand(['seed_default_roles'], new Date(2024, 0, 1))
    expect(command.handle()).toBe(0)

    const contents = files.get('database/migrations/2024_01_01_000000_seed_default_roles.ts')
    expect(contents).not.toContain('{{ table }}')
    expect(contents).not.toContain('schema.create(')
    expect(contents).not.toContain('schema.table(')
  })
})

describe('command signatures', () => {
  const commands: CommandClass[] = [
    MakeMigrationCommand,
    MigrateCommand,
    MigrateRollbackCommand,
    MigrateRefreshCommand,
    MigrateFreshCommand,
    MigrateResetCommand,
    MigrateStatusCommand,
  ]

  it('every command parses to a well-formed signature', () => {
    for (const commandClass of commands) {
      expect(() => parseSignature(commandClass.signature)).not.toThrow()
    }
  })

  it('make:migration takes a required name plus the conventional options', () => {
    const parsed = parseSignature(MakeMigrationCommand.signature)
    expect(parsed.name).toBe('make:migration')
    expect(parsed.arguments).toEqual([
      { name: 'name', required: true, isArray: false, default: undefined },
    ])
    expect(parsed.options.map((o) => o.name)).toEqual(['create', 'table', 'path', 'force'])
  })

  it('destructive commands (fresh/reset/refresh) declare --force; migrate/rollback/status do not', () => {
    const destructive = [MigrateFreshCommand, MigrateResetCommand, MigrateRefreshCommand]
    for (const commandClass of destructive) {
      expect(parseSignature(commandClass.signature).options.map((o) => o.name)).toContain('force')
    }
    const nonDestructive = [MigrateCommand, MigrateRollbackCommand, MigrateStatusCommand]
    for (const commandClass of nonDestructive) {
      expect(parseSignature(commandClass.signature).options.map((o) => o.name)).not.toContain(
        'force',
      )
    }
  })
})

function bind<T extends Command>(
  commandClass: (new () => T) & CommandClass,
  argv: string[],
  input = new Input(),
): { command: T; output: BufferedOutput } {
  const parsed = parseInput(argv, parseSignature(commandClass.signature))
  const output = new BufferedOutput()
  const command = new commandClass()
  command.bind(parsed, output, input)
  return { command, output }
}

describe('destructive commands refuse without confirmation', () => {
  const originalNodeEnv = process.env['NODE_ENV']

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env['NODE_ENV']
    else process.env['NODE_ENV'] = originalNodeEnv
  })

  it('migrate:fresh cancels on a declined confirmation and never touches the migrator', async () => {
    const { command, output } = bind(MigrateFreshCommand, [])
    expect(await command.handle()).toBe(1)
    expect(output.toString()).toContain('Command cancelled.')
  })

  it('migrate:reset cancels on a declined confirmation', async () => {
    const { command, output } = bind(MigrateResetCommand, [])
    expect(await command.handle()).toBe(1)
    expect(output.toString()).toContain('Command cancelled.')
  })

  it('migrate:refresh cancels on a declined confirmation', async () => {
    const { command, output } = bind(MigrateRefreshCommand, [])
    expect(await command.handle()).toBe(1)
    expect(output.toString()).toContain('Command cancelled.')
  })

  it('an explicit "yes" lets it through to the (unset) connection check', async () => {
    const { command, output } = bind(MigrateFreshCommand, [], new ArrayInput(['yes']))
    expect(await command.handle()).toBe(1)
    expect(output.toString()).toContain('No database connection is configured')
  })

  it('refuses outright in production, without ever prompting, unless --force is given', async () => {
    process.env['NODE_ENV'] = 'production'
    const { command, output } = bind(MigrateFreshCommand, [])
    expect(await command.handle()).toBe(1)
    expect(output.toString()).toContain(
      'Refusing to run a destructive migration command in production',
    )
  })

  it('--force skips both the production refusal and the prompt', async () => {
    process.env['NODE_ENV'] = 'production'
    const db = sqliteConnection()
    const parsed = parseInput(['--force'], parseSignature(MigrateFreshCommand.signature))
    const command = new MigrateFreshCommand()
    command.bind(parsed, new BufferedOutput())
    command.usingConnection(db).usingMigrations([])
    expect(await command.handle()).toBe(0)
    await db.close()
  })
})
