import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  detectPackageManager,
  nextSteps,
  packageManagerFor,
  parseArgs,
  resolveAnswers,
  run,
  scaffold,
  VERSION,
} from '.'

import type {
  Answers,
  PackageManagerName,
  ParsedArgs,
  Prompter,
  ScaffoldOptions,
  SelectOptions,
} from '.'

/** The first option's value, or the declared default. */
function defaultChoice<T extends string>(options: SelectOptions<T>): T {
  const value = options.default ?? options.options[0]?.value
  if (value === undefined) throw new Error('No options to choose from.')
  return value
}

/** A prompter that answers from a script, in order, and records every question it was asked. */
function scripted(answers: readonly unknown[]): { prompter: Prompter; asked: string[] } {
  const queue = [...answers]
  const asked: string[] = []
  const take = (label: string): unknown => {
    asked.push(label)
    if (queue.length === 0) throw new Error(`Unexpected question: ${label}`)
    return queue.shift()
  }
  const prompter: Prompter = {
    interactive: true,
    text: (options) => Promise.resolve(take(options.label) as string),
    select: (options) => Promise.resolve(take(options.label) as never),
    confirm: (options) => Promise.resolve(take(options.label) as boolean),
    spinner: async (_label, task) => await task(),
    info: vi.fn(),
  }
  return { prompter, asked }
}

/** A prompter for a terminal that is not interactive: every question gets its default. */
function nonInteractive(): { prompter: Prompter; asked: string[]; lines: string[] } {
  const asked: string[] = []
  const lines: string[] = []
  const prompter: Prompter = {
    interactive: false,
    text: (options) => {
      asked.push(options.label)
      return Promise.resolve(options.default ?? '')
    },
    select: (options) => {
      asked.push(options.label)
      return Promise.resolve(defaultChoice(options))
    },
    confirm: (options) => {
      asked.push(options.label)
      return Promise.resolve(options.default ?? true)
    },
    spinner: async (label, task) => {
      lines.push(`spin: ${label}`)
      return await task()
    },
    info: (message) => {
      lines.push(message)
    },
  }
  return { prompter, asked, lines }
}

const environment = (available: PackageManagerName[] = ['npm', 'pnpm'], userAgent = 'pnpm/10') => ({
  userAgent,
  available: () => available,
})

const args = (...flags: string[]): ParsedArgs => parseArgs(flags)

describe('parseArgs: the wizard flags', () => {
  it('parses the database in every spelling', () => {
    expect(args('--database=mysql').database).toBe('mysql')
    expect(args('--db=mariadb').database).toBe('mariadb')
    expect(args('--sqlite').database).toBe('sqlite')
    expect(args('--mysql').database).toBe('mysql')
    expect(args('--mariadb').database).toBe('mariadb')
    expect(args('--database=oracle').database).toBeUndefined()
    expect(args().database).toBeUndefined()
  })

  it('parses the package manager', () => {
    expect(args('--pm=bun').packageManager).toBe('bun')
    expect(args('--package-manager=yarn').packageManager).toBe('yarn')
    expect(args('--pm=cargo').packageManager).toBeUndefined()
  })

  it('records whether git and install were decided on the command line', () => {
    expect(args().gitSet).toBe(false)
    expect(args('--no-git').gitSet).toBe(true)
    expect(args('--git').git).toBe(true)
    expect(args('--git').gitSet).toBe(true)
    expect(args().installSet).toBe(false)
    expect(args('--no-install').install).toBe(false)
    expect(args('--install').installSet).toBe(true)
  })

  it('parses --migrate and --no-migrate, leaving it undefined otherwise', () => {
    expect(args().migrate).toBeUndefined()
    expect(args('--migrate').migrate).toBe(true)
    expect(args('--no-migrate').migrate).toBe(false)
  })

  it('detects bun from the user agent', () => {
    expect(detectPackageManager('bun/1.2').name).toBe('bun')
  })
})

describe('resolveAnswers: when every option is given', () => {
  it('asks nothing', async () => {
    const { prompter, asked } = scripted([])
    const answers = await resolveAnswers(
      args('blog', '--web', '--react', '--mysql', '--no-git', '--no-install', '--pm=npm'),
      prompter,
      environment(),
    )
    expect(asked).toEqual([])
    expect(answers).toMatchObject({
      name: 'blog',
      stack: 'web',
      frontend: 'react',
      database: 'mysql',
      git: false,
      install: false,
      migrate: false,
    })
    expect(answers.packageManager.name).toBe('npm')
  })
})

describe('resolveAnswers: the interview', () => {
  it('asks every question in order and uses the answers', async () => {
    const { prompter, asked } = scripted([
      'blog', // name
      'web', // starter
      'vue', // frontend
      'sqlite', // database
      true, // git
      true, // install
      'pnpm', // package manager
      true, // migrate
    ])
    const answers = await resolveAnswers(args(), prompter, environment(['npm', 'pnpm']))
    expect(asked).toEqual([
      'What is your project named?',
      'Which starter would you like?',
      'Which frontend would you like?',
      'Which database will you use?',
      'Initialise a git repository?',
      'Install dependencies now?',
      'Which package manager should install them?',
      'Run the database migrations now?',
    ])
    expect(answers).toMatchObject({
      name: 'blog',
      stack: 'web',
      frontend: 'vue',
      database: 'sqlite',
      git: true,
      install: true,
      migrate: true,
    })
    expect(answers.packageManager.name).toBe('pnpm')
  })

  it('offers to create the demo account for the HTML templates starter', async () => {
    const { prompter, asked } = scripted(['blog', 'web', 'html', 'sqlite', true, true, true])
    await resolveAnswers(args(), prompter, environment(['pnpm']))
    expect(asked.at(-1)).toBe('Run the migrations and create the demo account now?')
  })

  it('skips the frontend question for the api starter', async () => {
    const { prompter, asked } = scripted(['api-app', 'api', 'sqlite', false, false])
    const answers = await resolveAnswers(args(), prompter, environment())
    expect(asked).not.toContain('Which frontend would you like?')
    expect(answers.stack).toBe('api')
    expect(answers.frontend).toBe('html')
  })

  it('treats a frontend flag as the web starter without asking for the starter', async () => {
    const { prompter, asked } = scripted(['blog', 'sqlite', false, false])
    const answers = await resolveAnswers(args('--vue'), prompter, environment())
    expect(asked).not.toContain('Which starter would you like?')
    expect(answers.stack).toBe('web')
    expect(answers.frontend).toBe('vue')
  })

  it('does not ask about migrations or a package manager when dependencies are not installed', async () => {
    const { prompter, asked } = scripted(['blog', 'web', 'html', 'sqlite', true, false])
    const answers = await resolveAnswers(args(), prompter, environment(['npm', 'pnpm']))
    expect(asked).not.toContain('Which package manager should install them?')
    expect(asked.some((label) => label.includes('migrations'))).toBe(false)
    expect(answers.migrate).toBe(false)
  })

  it('does not offer to migrate a database that needs setup', async () => {
    const { prompter, asked } = scripted(['blog', 'api', 'mysql', true, true])
    const answers = await resolveAnswers(args('--pm=npm'), prompter, environment())
    expect(asked.some((label) => label.includes('migrations'))).toBe(false)
    expect(answers.migrate).toBe(false)
  })

  it('does not ask for a package manager when only one is installed', async () => {
    const { prompter, asked } = scripted(['blog', 'api', 'sqlite', true, true, false])
    const answers = await resolveAnswers(args(), prompter, environment(['npm'], 'npm/10'))
    expect(asked).not.toContain('Which package manager should install them?')
    expect(answers.packageManager.name).toBe('npm')
  })

  it('honours --migrate without asking', async () => {
    const { prompter, asked } = scripted(['blog', 'api', 'sqlite', true, true])
    const answers = await resolveAnswers(args('--migrate', '--pm=npm'), prompter, environment())
    expect(answers.migrate).toBe(true)
    expect(asked.some((label) => label.includes('migrations'))).toBe(false)
  })

  it('honours --no-migrate without asking', async () => {
    const { prompter, asked } = scripted(['blog', 'api', 'sqlite', true, true])
    const answers = await resolveAnswers(args('--no-migrate', '--pm=npm'), prompter, environment())
    expect(answers.migrate).toBe(false)
    expect(asked.some((label) => label.includes('migrations'))).toBe(false)
  })
})

describe('resolveAnswers: when the terminal is not interactive', () => {
  it('falls back to defaults and never migrates on its own', async () => {
    const { prompter, asked } = nonInteractive()
    const answers = await resolveAnswers(args(), prompter, environment(['npm', 'pnpm'], 'pnpm/10'))
    expect(answers).toMatchObject({
      name: 'my-plinthjs-app',
      stack: 'web',
      frontend: 'html',
      database: 'sqlite',
      git: true,
      install: true,
    })
    // The package manager is detected, not asked; migrations are only asked, never assumed.
    expect(answers.packageManager.name).toBe('pnpm')
    expect(asked).not.toContain('Which package manager should install them?')
  })
})

describe('nextSteps', () => {
  const base: Answers = {
    name: 'blog',
    stack: 'web',
    frontend: 'html',
    database: 'sqlite',
    packageManager: packageManagerFor('pnpm'),
    git: true,
    install: true,
    migrate: false,
  }

  it('lists install, migrate, seed and dev when nothing has run yet', () => {
    expect(nextSteps(base, { installed: false, migrated: false })).toEqual([
      'cd blog',
      'pnpm install',
      'pnpm exec plinth db migrate',
      'pnpm exec plinth db seed',
      'pnpm run dev',
    ])
  })

  it('drops the steps that already ran', () => {
    expect(nextSteps(base, { installed: true, migrated: true })).toEqual([
      'cd blog',
      'pnpm run dev',
    ])
  })

  it('uses npx for npm and tells MySQL users to edit .env', () => {
    const steps = nextSteps(
      { ...base, database: 'mysql', packageManager: packageManagerFor('npm') },
      { installed: true, migrated: false },
    )
    expect(steps[1]).toContain('DB_HOST')
    expect(steps).toContain('npx plinth db migrate')
  })

  it('adds the frontend dev server for a single page app', () => {
    const steps = nextSteps({ ...base, frontend: 'react' }, { installed: true, migrated: true })
    expect(steps.some((step) => step.startsWith('pnpm run frontend:dev'))).toBe(true)
    expect(steps).not.toContain('pnpm exec plinth db seed')
  })
})

/** Everything `scaffold` writes for `name`, keyed by path. */
function scaffolded(options: Partial<ScaffoldOptions>): Map<string, string> {
  const files = new Map<string, string>()
  scaffold({
    name: 'blog-app',
    stack: 'web',
    targetDir: '/out',
    fs: {
      mkdir: () => {},
      writeFile: (file, contents) => files.set(file, contents),
      isNonEmptyDir: () => false,
    },
    ...options,
  })
  return files
}

describe('scaffold: the database option', () => {
  it('fills in the usual PostgreSQL port and user', () => {
    for (const file of ['/out/.env', '/out/.env.example']) {
      const env = scaffolded({ database: 'pgsql' }).get(file) ?? ''
      expect(env).toContain('DB_CONNECTION=pgsql\n')
      expect(env).toContain('DB_DATABASE=blog_app\n')
      expect(env).toContain('DB_PORT=5432\n')
      expect(env).toContain('DB_USERNAME=postgres\n')
    }
  })

  it('takes PostgreSQL by any of its names', () => {
    for (const flag of ['--postgres', '--pgsql', '--database=postgres', '--database=postgresql'])
      expect(parseArgs(['blog', flag]).database).toBe('pgsql')
  })

  it('leaves SQLite as the default connection', () => {
    const env = scaffolded({}).get('/out/.env') ?? ''
    expect(env).toContain('DB_CONNECTION=sqlite')
    expect(env).toContain('DB_DATABASE=storage/database.sqlite')
  })

  it('configures MySQL in .env and .env.example with a database named after the project', () => {
    const files = scaffolded({ database: 'mysql' })
    for (const file of ['/out/.env', '/out/.env.example']) {
      const env = files.get(file) ?? ''
      expect(env).toContain('DB_CONNECTION=mysql')
      expect(env).toContain('DB_DATABASE=blog_app')
      expect(env).not.toContain('DB_CONNECTION=sqlite')
    }
  })

  it('configures MariaDB', () => {
    expect(scaffolded({ database: 'mariadb' }).get('/out/.env')).toContain('DB_CONNECTION=mariadb')
  })

  it('still generates a fresh APP_KEY', () => {
    expect(scaffolded({ database: 'mysql' }).get('/out/.env')).toMatch(/^APP_KEY=base64:/m)
  })
})

/** Run `work` with a fresh temporary folder as the working directory, restoring everything after. */
async function inTemporaryFolder(work: (folder: string) => Promise<void>): Promise<void> {
  const folder = mkdtempSync(path.join(tmpdir(), 'plinth-new-'))
  const previous = process.cwd()
  process.chdir(folder)
  try {
    await work(folder)
  } finally {
    process.chdir(previous)
    process.exitCode = 0
    rmSync(folder, { recursive: true, force: true })
  }
}

describe('run: the whole flow in a temporary folder', () => {
  it('creates the project and prints the next steps', async () => {
    await inTemporaryFolder(async (folder) => {
      const { prompter, lines } = nonInteractive()
      await run(['shop', '--api', '--mysql', '--no-git', '--no-install', '--pm=npm'], prompter)
      expect(existsSync(path.join(folder, 'shop', 'package.json'))).toBe(true)
      expect(readFileSync(path.join(folder, 'shop', '.env'), 'utf8')).toContain(
        'DB_CONNECTION=mysql',
      )
      const output = lines.join('\n')
      expect(output).toContain('spin: Creating shop')
      expect(output).toContain('Next steps:')
      expect(output).toContain('cd shop')
      expect(output).toContain('npm install')
      expect(output).toContain('Happy building!')
      expect(output).not.toContain('Installing dependencies')
    })
  })

  it('writes nothing on a dry run', async () => {
    await inTemporaryFolder(async (folder) => {
      const { prompter, lines } = nonInteractive()
      await run(['shop', '--api', '--no-git', '--no-install', '--dry-run'], prompter)
      expect(existsSync(path.join(folder, 'shop'))).toBe(false)
      expect(lines.join('\n')).toContain('Dry run complete')
    })
  })

  it('refuses to scaffold into a folder that already has files', async () => {
    await inTemporaryFolder(async (folder) => {
      mkdirSync(path.join(folder, 'shop'))
      writeFileSync(path.join(folder, 'shop', 'keep.txt'), 'mine')
      const { prompter, lines } = nonInteractive()
      await run(['shop', '--api', '--no-git', '--no-install'], prompter)
      expect(process.exitCode).toBe(1)
      expect(lines.join('\n')).toContain('already exists')
    })
  })

  it('reports the version and the help without asking anything', async () => {
    const version = nonInteractive()
    await run(['--version'], version.prompter)
    expect(version.lines).toEqual([VERSION])
    expect(version.asked).toEqual([])

    const help = nonInteractive()
    await run(['--help'], help.prompter)
    expect(help.lines.join('\n')).toContain('--database=<sqlite|mysql|mariadb|postgres>')
  })
})
