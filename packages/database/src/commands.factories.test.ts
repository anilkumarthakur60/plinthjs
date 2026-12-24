/* eslint-disable unicorn/no-await-expression-member -- tests read one property off a awaited result */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  BufferedOutput,
  InMemoryFilesystem,
  Kernel,
  parseInput,
  parseSignature,
} from '@plinthjs/console'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  databaseCommands,
  DbSeedCommand,
  MakeSeederCommand,
  MigrateCommand,
  migrateCommands,
  seedCommands,
} from './commands'
import { Migration } from './migrations'
import { Schema } from './schema'
import { Seeder } from './seeder'

import { sqliteConnection } from '.'

import type { Connection } from './connection'
import type { MigrationEntry } from './migrations'
import type { Command, CommandClass } from '@plinthjs/console'

class CreateWidgets extends Migration {
  async up(schema: Schema): Promise<void> {
    await schema.create('widgets', (table) => {
      table.id()
      table.string('name')
    })
  }
  async down(schema: Schema): Promise<void> {
    await schema.dropIfExists('widgets')
  }
}
const widgets: MigrationEntry = {
  name: '2024_01_01_000000_create_widgets',
  migration: new CreateWidgets(),
}

async function run(
  commands: CommandClass[],
  argv: string[],
): Promise<{ code: number; out: string }> {
  const kernel = new Kernel()
  for (const command of commands) kernel.register(command)
  const output = new BufferedOutput()
  const code = await kernel.run(argv, output)
  return { code, out: output.toString() }
}

describe('migrateCommands / seedCommands - no subclassing needed', () => {
  let db: Connection
  let dir: string
  beforeEach(async () => {
    db = sqliteConnection()
    dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '.commands-fixture')
    await mkdir(dir, { recursive: true })
  })
  afterEach(async () => {
    await db.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('a Kernel-built migrate command works with the connection bound by the factory', async () => {
    const migrations = path.join(dir, 'migrations')
    await mkdir(migrations)
    await writeFile(
      path.join(migrations, '2024_01_01_000000_create_widgets.ts'),
      `import { Migration } from '../../migrations'\nexport default class extends Migration {\n async up(s) { await s.create('widgets', (t) => t.id()) }\n async down(s) { await s.dropIfExists('widgets') }\n}\n`,
    )
    const commands = migrateCommands(db, { migrationsPath: migrations })
    const { code, out } = await run(commands, ['db', 'migrate'])
    expect(out).not.toContain('No database connection')
    expect(code).toBe(0)
    expect(await new Schema(db).hasTable('widgets')).toBe(true)
  })

  it('accepts a lazy connection function and registers every migrate verb', async () => {
    const commands = migrateCommands(() => db)
    const kernel = new Kernel()
    for (const command of commands) kernel.register(command)
    expect(kernel.names()).toEqual(
      expect.arrayContaining([
        'db migrate',
        'db undo',
        'db reset',
        'db redo',
        'db rebuild',
        'db status',
        'add migration',
      ]),
    )
    const { code, out } = await run(commands, ['db status', '--path=' + path.join(dir, 'none')])
    expect(code).toBe(0)
    expect(out).toContain('No migrations found.')
  })

  it('a bare command without a connection still fails cleanly', async () => {
    const output = new BufferedOutput()
    const command = new MigrateCommand()
    command.bind(parseInput([], parseSignature(MigrateCommand.signature)), output)
    expect(await command.handle()).toBe(1)
    expect(output.toString()).toContain('databaseCommands(connection)')
  })

  it('migrate --pretend lists only the migration SQL, not the ledger bookkeeping', async () => {
    const output = new BufferedOutput()
    const command = new MigrateCommand().usingConnection(db).usingMigrations([widgets])
    command.bind(parseInput(['--pretend'], parseSignature(MigrateCommand.signature)), output)
    expect(await command.handle()).toBe(0)
    const text = output.toString()
    expect(text).toContain('CREATE TABLE "widgets"')
    expect(text).not.toContain('migrations')
    expect(await new Schema(db).hasTable('widgets')).toBe(false)
  })

  it('records migrations in the table named by migrationsTable', async () => {
    const migrations = path.join(dir, 'migrations')
    await mkdir(migrations)
    await writeFile(
      path.join(migrations, '2024_01_01_000000_create_widgets.ts'),
      `import { Migration } from '../../migrations'\nexport default class extends Migration {\n async up(s) { await s.create('widgets', (t) => t.id()) }\n async down(s) { await s.dropIfExists('widgets') }\n}\n`,
    )
    // Another tool already owns a `migrations` table in this database.
    await db.statement(
      'create table migrations (id integer primary key, migration text, batch integer)',
    )
    const commands = migrateCommands(db, {
      migrationsPath: migrations,
      migrationsTable: 'plinth_migrations',
    })
    const { code } = await run(commands, ['db', 'migrate'])
    expect(code).toBe(0)
    expect(await new Schema(db).hasTable('widgets')).toBe(true)
    expect(await db.table('plinth_migrations').pluck('name')).toEqual([
      '2024_01_01_000000_create_widgets',
    ])
    expect(await db.table('migrations').get()).toEqual([])
  })

  it('db seed runs DatabaseSeeder from the seeders directory and --class picks another', async () => {
    const seeders = path.join(dir, 'seeders')
    await mkdir(seeders)
    const write = (name: string, label: string): Promise<void> =>
      writeFile(
        path.join(seeders, `${name}.ts`),
        `import { Seeder } from '../../seeder'\nexport class ${name} extends Seeder {\n async run(c) { await c.table('seen').insert({ label: '${label}' }) }\n}\n`,
      )
    await write('DatabaseSeeder', 'default')
    await write('ExtraSeeder', 'extra')
    await db.statement('create table seen (label text)')

    const commands = seedCommands(db, { seedersPath: seeders })
    expect((await run(commands, ['db', 'seed'])).code).toBe(0)
    expect((await run(commands, ['db', 'seed', '--class=ExtraSeeder'])).code).toBe(0)
    expect((await db.table('seen').orderBy('label').get()).map((r) => r['label'])).toEqual([
      'default',
      'extra',
    ])
    const missing = await run(commands, ['db', 'seed', '--class=Nope'])
    expect(missing.code).toBe(1)
    expect(missing.out).toContain('was not found')
  })

  it('db seed accepts an injected seeder and refuses production without --force', async () => {
    class Inline extends Seeder {
      async run(connection: Connection): Promise<void> {
        await connection.statement('create table inline_seen (id integer)')
      }
    }
    const output = new BufferedOutput()
    const command = new DbSeedCommand().usingConnection(db).usingSeeder(Inline)
    command.bind(parseInput([], parseSignature(DbSeedCommand.signature)), output)
    const original = process.env['NODE_ENV']
    process.env['NODE_ENV'] = 'production'
    try {
      expect(await command.handle()).toBe(1)
      expect(output.toString()).toContain('--force')
    } finally {
      if (original === undefined) delete process.env['NODE_ENV']
      else process.env['NODE_ENV'] = original
    }
    expect(await command.handle()).toBe(0)
    expect(await new Schema(db).hasTable('inline_seen')).toBe(true)
  })

  it('add seeder writes a Seeder stub; databaseCommands bundles every command', () => {
    const files = new InMemoryFilesystem()
    const command: Command = new MakeSeederCommand().usingFilesystem(files)
    command.bind(
      parseInput(['user', '--path=seeds'], parseSignature(MakeSeederCommand.signature)),
      new BufferedOutput(),
    )
    expect(command.handle()).toBe(0)
    expect(files.get('seeds/user.ts')).toContain('export class User extends Seeder')
    expect(databaseCommands(db)).toHaveLength(13)
  })

  it('db query prints rows, and asks before a change', async () => {
    const commands = databaseCommands(db)
    await run(commands, ['db query', 'create table notes (id integer, body text)', '--force'])
    const refused = await run(commands, ['db query', "insert into notes values (1, 'hi')"])
    expect(refused.code).toBe(1)
    const changed = await run(commands, [
      'db query',
      "insert into notes values (1, 'hi')",
      '--force',
    ])
    expect(changed.out).toContain('Rows changed: 1')
    const read = await run(commands, ['db query', 'select * from notes'])
    expect(read.out).toContain('hi')
  })
})
