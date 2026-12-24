/**
 * `DbSeedCommand`. Runs `DatabaseSeeder` (or the seeder named by
 * `--class`) loaded from the seeders directory, against the bound connection.
 */
import { access } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { Str } from '@plinthjs/support'

import { runSeeder, Seeder } from '../seeder'

import { DatabaseCommand, inProduction } from './database-command'

import type { SeederRef } from '../seeder'

export class DbSeedCommand extends DatabaseCommand {
  static override signature =
    'db:seed {--class= : The seeder to run instead of DatabaseSeeder} {--path= : Folder to use instead of the default} {--force : Allow it in production}'
  static override description = 'Seed the database with records'

  private seederRef: SeederRef | undefined
  private defaultPath: string | undefined

  /** Supply the seeder directly instead of loading it from disk (the test seam). */
  usingSeeder(seeder: SeederRef): this {
    this.seederRef = seeder
    return this
  }

  /** Set the seeders directory used when `--path` is not given. */
  usingPath(directory: string): this {
    this.defaultPath = directory
    return this
  }

  override async handle(): Promise<number> {
    // Seeding production data by accident is as bad as dropping it, so it needs an explicit --force.
    if (inProduction() && this.option('force') !== true) {
      this.error('Refusing to seed in production without --force.')
      return 1
    }
    const connection = await this.requireConnection()
    if (!connection) return 1

    const seeder = await this.resolveSeeder()
    if (seeder === undefined) return 1
    await runSeeder(connection, seeder)
    this.info('Database seeding completed successfully.')
    return 0
  }

  /** The injected seeder, else the `--class` (default `DatabaseSeeder`) file in the seeders directory. */
  private async resolveSeeder(): Promise<SeederRef | undefined> {
    if (this.seederRef) return this.seederRef
    const option = this.option('class')
    const name = typeof option === 'string' && option !== '' ? option : 'DatabaseSeeder'
    const custom = this.option('path')
    const directory =
      typeof custom === 'string' && custom !== ''
        ? custom
        : (this.defaultPath ?? 'database/seeders')

    const names = [Str.kebab(name), name]
    for (const fileName of names.flatMap((base) => [`${base}.ts`, `${base}.js`])) {
      const file = path.resolve(directory, fileName)
      if (!(await exists(file))) continue
      const loaded = (await import(pathToFileURL(file).href)) as Record<string, unknown>
      const candidate = loaded[name] ?? loaded['default']
      if (typeof candidate === 'function' && candidate.prototype instanceof Seeder) {
        return candidate as new () => Seeder
      }
      this.error(`${file} must export a Seeder subclass named ${name} (or as its default export).`)
      return undefined
    }
    this.error(`Seeder [${name}] was not found in ${directory}.`)
    return undefined
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}
