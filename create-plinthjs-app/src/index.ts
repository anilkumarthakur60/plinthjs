/**
 * `create-plinthjs-app` - the Plinth application scaffolder, run as `npm create plinthjs-app <name>`,
 * `npx create-plinthjs-app <name>` or `plinth new <name>`.
 *
 * Flow: parse `process.argv` (a project name plus flags), interview the user for anything missing
 * (arrow-key prompts when attached to a terminal, defaults otherwise so scripts and CI never hang),
 * generate the project via the pure {@link scaffold}, then run the optional steps (git, install,
 * migrate) each behind a spinner. A failing optional step degrades to a printed hint instead of
 * aborting.
 *
 * The CLI is only executed when this module is the process entry point (see the bottom guard), so
 * importing it from tests exercises {@link parseArgs} / {@link scaffold} without running anything.
 *
 * Note: the generated app's `@plinthjs/*` dependencies default to the published range. Pass `--link`
 * to emit `workspace:*` ranges for in-monorepo dogfooding instead.
 */
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { createPrompter, PromptCancelled } from './prompts.js'
import { assertValidName, scaffold, ScaffoldError } from './scaffold.js'

import type { Prompter } from './prompts.js'
import type { FsSeam } from './scaffold.js'
import type { Database, Frontend, Stack } from './templates.js'

export { scaffold, ScaffoldError } from './scaffold.js'
export type { FsSeam, ScaffoldOptions } from './scaffold.js'
export type { Database, Frontend, Stack, TemplateFile } from './templates.js'
export { createPrompter, PromptCancelled } from './prompts.js'
export type {
  ConfirmOptions,
  Prompter,
  PromptInput,
  PromptOutput,
  SelectOption,
  SelectOptions,
  TextOptions,
} from './prompts.js'

/** The package version, read from this package's `package.json` so it can never drift. */
function readVersion(): string {
  try {
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version?: string }
    return manifest.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/** The package version, surfaced by `--version`. */
export const VERSION: string = readVersion()

/** The package managers the scaffolder can install with and run scripts through. */
export type PackageManagerName = 'npm' | 'pnpm' | 'yarn' | 'bun'

/** The fully-resolved CLI invocation after parsing argv. */
export interface ParsedArgs {
  /** The project name positional, or `undefined` when omitted (prompted for interactively). */
  readonly name: string | undefined
  /** The chosen stack, or `undefined` when not specified via flag (prompted for interactively). */
  readonly stack: Stack | undefined
  /** The chosen web frontend, or `undefined` when not specified via flag (prompted interactively). */
  readonly frontend: Frontend | undefined
  /** The chosen database, or `undefined` when not specified via flag (prompted interactively). */
  readonly database: Database | undefined
  /** The chosen package manager, or `undefined` to detect it (and ask when several are installed). */
  readonly packageManager: PackageManagerName | undefined
  /** Whether to run `git init` after scaffolding (default `true`). */
  readonly git: boolean
  /** Whether `--git` or `--no-git` was given, so the question is not asked. */
  readonly gitSet: boolean
  /** Whether to install dependencies after scaffolding (default `true`). */
  readonly install: boolean
  /** Whether `--install` or `--no-install` was given, so the question is not asked. */
  readonly installSet: boolean
  /** Whether to run the migrations (and seed) after installing; `undefined` means ask. */
  readonly migrate: boolean | undefined
  /** Whether to emit `workspace:*` ranges for `@plinthjs/*` (in-monorepo dogfooding). */
  readonly link: boolean
  /** Whether `--dry-run` was requested: print the file plan without writing anything. */
  readonly dryRun: boolean
  /** Whether `--help`/`-h` was requested. */
  readonly help: boolean
  /** Whether `--version`/`-v` was requested. */
  readonly version: boolean
}

/** A package manager and how to run things through it. */
export interface PackageManager {
  /** The executable name. */
  readonly name: PackageManagerName
  /** The argument that installs dependencies (`install`). */
  readonly install: string
  /** The command prefix that runs a locally installed binary, for example `['pnpm', 'exec']`. */
  readonly exec: readonly string[]
}

const PACKAGE_MANAGERS: Record<PackageManagerName, PackageManager> = {
  npm: { name: 'npm', install: 'install', exec: ['npx'] },
  pnpm: { name: 'pnpm', install: 'install', exec: ['pnpm', 'exec'] },
  yarn: { name: 'yarn', install: 'install', exec: ['yarn', 'run'] },
  bun: { name: 'bun', install: 'install', exec: ['bunx'] },
}

/** Coerce a `--stack=` value to a {@link Stack}, or `undefined` when unrecognised. */
function toStack(value: string): Stack | undefined {
  if (value === 'web' || value === 'api') return value
  return undefined
}

/** Coerce a `--frontend=` value to a {@link Frontend}, or `undefined` when unrecognised. */
function toFrontend(value: string): Frontend | undefined {
  if (value === 'html' || value === 'plinth') return 'html'
  if (value === 'vue' || value === 'react') return value
  return undefined
}

/** Coerce a `--database=` value to a {@link Database}, or `undefined` when unrecognised. */
function toDatabase(value: string): Database | undefined {
  if (value === 'sqlite' || value === 'mysql' || value === 'mariadb') return value
  return undefined
}

/** Coerce a `--pm=` value to a {@link PackageManagerName}, or `undefined` when unrecognised. */
function toPackageManagerName(value: string): PackageManagerName | undefined {
  if (value === 'npm' || value === 'pnpm' || value === 'yarn' || value === 'bun') return value
  return undefined
}

/**
 * Parse a raw argv tail (everything after `node script.js`) into {@link ParsedArgs}. Recognises the
 * first non-flag token as the project name; `--stack=web|api` (or `--web`/`--api`); the frontend
 * (`--frontend=` or `--html`/`--vue`/`--react`); the database (`--database=` or
 * `--sqlite`/`--mysql`/`--mariadb`); `--pm=npm|pnpm|yarn|bun`; `--git`/`--no-git`,
 * `--install`/`--no-install` and `--migrate`/`--no-migrate`; `--link`; and `--help`/`-h`,
 * `--version`/`-v`. Unknown flags are ignored so the parser stays forgiving. Pure - no I/O.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  let name: string | undefined
  let stack: Stack | undefined
  let frontend: Frontend | undefined
  let database: Database | undefined
  let packageManager: PackageManagerName | undefined
  let git = true
  let gitSet = false
  let install = true
  let installSet = false
  let migrate: boolean | undefined
  let link = false
  let dryRun = false
  let help = false
  let version = false

  for (const arg of argv) {
    if (arg.startsWith('--stack=')) {
      stack = toStack(arg.slice('--stack='.length)) ?? stack
      continue
    }
    if (arg.startsWith('--frontend=')) {
      frontend = toFrontend(arg.slice('--frontend='.length)) ?? frontend
      continue
    }
    if (arg.startsWith('--database=') || arg.startsWith('--db=')) {
      database = toDatabase(arg.slice(arg.indexOf('=') + 1)) ?? database
      continue
    }
    if (arg.startsWith('--pm=') || arg.startsWith('--package-manager=')) {
      packageManager = toPackageManagerName(arg.slice(arg.indexOf('=') + 1)) ?? packageManager
      continue
    }
    if (!arg.startsWith('-')) {
      name ??= arg
      continue
    }
    switch (arg) {
      case '--help':
      case '-h': {
        help = true
        break
      }
      case '--version':
      case '-v': {
        version = true
        break
      }
      case '--git': {
        git = true
        gitSet = true
        break
      }
      case '--no-git': {
        git = false
        gitSet = true
        break
      }
      case '--install': {
        install = true
        installSet = true
        break
      }
      case '--no-install': {
        install = false
        installSet = true
        break
      }
      case '--migrate': {
        migrate = true
        break
      }
      case '--no-migrate': {
        migrate = false
        break
      }
      case '--link': {
        link = true
        break
      }
      case '--dry-run': {
        dryRun = true
        break
      }
      case '--web': {
        stack = 'web'
        break
      }
      case '--api': {
        stack = 'api'
        break
      }
      case '--html':
      case '--plinth': {
        frontend = 'html'
        break
      }
      case '--vue': {
        frontend = 'vue'
        break
      }
      case '--react': {
        frontend = 'react'
        break
      }
      case '--sqlite': {
        database = 'sqlite'
        break
      }
      case '--mysql': {
        database = 'mysql'
        break
      }
      case '--mariadb': {
        database = 'mariadb'
        break
      }
      default: {
        // Unknown flags are ignored so the parser stays forgiving.
        break
      }
    }
  }

  return {
    name,
    stack,
    frontend,
    database,
    packageManager,
    git,
    gitSet,
    install,
    installSet,
    migrate,
    link,
    dryRun,
    help,
    version,
  }
}

/** The {@link PackageManager} named `name`. */
export function packageManagerFor(name: PackageManagerName): PackageManager {
  return PACKAGE_MANAGERS[name]
}

/** Detect the package manager from the `npm_config_user_agent` env var, defaulting to npm. */
export function detectPackageManager(userAgent?: string): PackageManager {
  if (userAgent?.startsWith('pnpm') === true) return PACKAGE_MANAGERS.pnpm
  if (userAgent?.startsWith('yarn') === true) return PACKAGE_MANAGERS.yarn
  if (userAgent?.startsWith('bun') === true) return PACKAGE_MANAGERS.bun
  return PACKAGE_MANAGERS.npm
}

/** Which of npm, pnpm, yarn and bun are installed on this machine. */
export function availablePackageManagers(): PackageManagerName[] {
  const names: PackageManagerName[] = ['npm', 'pnpm', 'yarn', 'bun']
  return names.filter((name) => {
    const result = spawnSync(name, ['--version'], {
      stdio: 'ignore',
      timeout: 5000,
      shell: process.platform === 'win32',
    })
    return result.status === 0
  })
}

/** The `--help` text. */
export function helpText(): string {
  return [
    'create-plinthjs-app - scaffold a new Plinth application',
    '',
    'Usage:',
    '  plinth new [name] [options]',
    '  npm create plinthjs-app [name] [options]',
    '  npx create-plinthjs-app [name] [options]',
    '',
    'Run it in a terminal without options and it asks for everything it needs.',
    'Any option you pass skips the matching question.',
    '',
    'Options:',
    '  --stack=<web|api>   Which starter to generate (or use --web / --api)',
    '  --web               Shorthand for --stack=web',
    '  --api               Shorthand for --stack=api',
    '  --frontend=<html|vue|react>  Web frontend (or use --html / --vue / --react)',
    '  --html              Web stack with server-rendered .html templates (default)',
    '  --vue               Web stack with a Vite + Vue SPA',
    '  --react             Web stack with a Vite + React SPA',
    '  --database=<sqlite|mysql|mariadb>  Database (or --sqlite / --mysql / --mariadb)',
    '  --pm=<npm|pnpm|yarn|bun>  Package manager to install with (default: the one running this)',
    '  --git, --no-git     Initialise a git repository (default: yes)',
    '  --install, --no-install  Install dependencies (default: yes)',
    '  --migrate, --no-migrate  Run the migrations and seed the demo account after installing',
    '  --dry-run           Print the files that would be created, without writing anything',
    '  --link              Use workspace:* for @plinthjs/* deps (in-monorepo dogfooding)',
    '  -h, --help          Show this help',
    '  -v, --version       Show the version',
    '',
    'Examples:',
    '  plinth new blog                    # asks the rest',
    '  plinth new blog --react --mysql    # web stack with a Vite + React SPA on MySQL',
    '  plinth new api --api --no-git      # lean JSON API stack, no git repository',
    '  plinth new blog --dry-run          # preview the generated file tree',
  ].join('\n')
}

/** The resolved answers needed to scaffold, after merging flags, questions and defaults. */
export interface Answers {
  readonly name: string
  readonly stack: Stack
  readonly frontend: Frontend
  readonly database: Database
  readonly packageManager: PackageManager
  readonly git: boolean
  readonly install: boolean
  /** Run the migrations (and seed the demo account for the web starter) after installing. */
  readonly migrate: boolean
}

/** The default project name used when none is supplied and prompting is unavailable. */
const DEFAULT_NAME = 'my-plinthjs-app'

/**
 * Validate a typed project name for the interactive prompt - returns an error message to re-prompt,
 * or `undefined` when valid. A blank answer is accepted (the default name is applied).
 */
function validateName(value: string): string | undefined {
  if (value.trim() === '') return undefined
  try {
    assertValidName(value.trim())
    return undefined
  } catch (error) {
    return error instanceof Error ? error.message : 'Invalid project name.'
  }
}

/** The environment the questions depend on, injectable for tests. */
export interface ResolveEnvironment {
  /** The `npm_config_user_agent` value, used to default the package manager. */
  readonly userAgent?: string | undefined
  /** The package managers installed on this machine. */
  readonly available: () => readonly PackageManagerName[]
}

/**
 * Resolve the final {@link Answers}. Every option given as a flag is taken as is; the rest are
 * asked through `prompter` when it is interactive and defaulted otherwise. Questions run in the
 * order a person would expect: name, starter, frontend, database, git, install, package manager,
 * migrations.
 */
export async function resolveAnswers(
  args: ParsedArgs,
  prompter: Prompter,
  environment: ResolveEnvironment,
): Promise<Answers> {
  const detected = detectPackageManager(environment.userAgent)

  const name = (
    args.name ??
    (await prompter.text({
      label: 'What is your project named?',
      placeholder: DEFAULT_NAME,
      default: DEFAULT_NAME,
      validate: validateName,
    }))
  ).trim()

  // A frontend flag (for example --vue) implies the web stack, so only ask for the stack when
  // neither a stack nor a frontend was given.
  const stack: Stack =
    args.stack ??
    (args.frontend === undefined
      ? await prompter.select<Stack>({
          label: 'Which starter would you like?',
          options: [
            { value: 'web', label: 'Web application', hint: 'pages, forms, sessions and sign-in' },
            { value: 'api', label: 'JSON API', hint: 'validation, tokens and JSON responses' },
          ],
          default: 'web',
        })
      : 'web')

  const frontend: Frontend =
    stack === 'web'
      ? (args.frontend ??
        (await prompter.select<Frontend>({
          label: 'Which frontend would you like?',
          options: [
            {
              value: 'html',
              label: 'HTML templates',
              hint: 'server-rendered, with auth pages',
            },
            { value: 'vue', label: 'Vue', hint: 'Vite single page app' },
            { value: 'react', label: 'React', hint: 'Vite single page app' },
          ],
          default: 'html',
        })))
      : 'html'

  const database: Database =
    args.database ??
    (await prompter.select<Database>({
      label: 'Which database will you use?',
      options: [
        { value: 'sqlite', label: 'SQLite', hint: 'no setup, a file in storage/' },
        { value: 'mysql', label: 'MySQL', hint: 'you fill in the connection details' },
        { value: 'mariadb', label: 'MariaDB', hint: 'you fill in the connection details' },
      ],
      default: 'sqlite',
    }))

  const git = args.gitSet
    ? args.git
    : await prompter.confirm({ label: 'Initialise a git repository?', default: true })

  const install = args.installSet
    ? args.install
    : await prompter.confirm({ label: 'Install dependencies now?', default: true })

  let packageManager: PackageManager = args.packageManager
    ? PACKAGE_MANAGERS[args.packageManager]
    : detected
  if (install && args.packageManager === undefined && prompter.interactive) {
    const installed = environment.available()
    if (installed.length > 1) {
      const chosen = await prompter.select<PackageManagerName>({
        label: 'Which package manager should install them?',
        options: installed.map((candidate) => ({
          value: candidate,
          label: candidate,
          ...(candidate === detected.name ? { hint: 'the one running this' } : {}),
        })),
        default: installed.includes(detected.name)
          ? detected.name
          : (installed[0] ?? detected.name),
      })
      packageManager = PACKAGE_MANAGERS[chosen]
    }
  }

  // Migrations need the installed packages and a database that needs no setup.
  let migrate = false
  if (install && database === 'sqlite') {
    migrate =
      args.migrate ??
      (await prompter.confirm({
        label:
          stack === 'web' && frontend === 'html'
            ? 'Run the migrations and create the demo account now?'
            : 'Run the database migrations now?',
        default: true,
      }))
  }

  return { name, stack, frontend, database, packageManager, git, install, migrate }
}

/** Run `command` with `args` in `cwd` without a terminal; resolves with whether it succeeded. */
function runQuietly(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<{ readonly ok: boolean; readonly output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.on('error', (error) => {
      resolve({ ok: false, output: error.message })
    })
    child.on('close', (code) => {
      resolve({ ok: code === 0, output })
    })
  })
}

/** Run a step behind a spinner; a failure becomes a hint rather than an exception. */
async function runStep(
  prompter: Prompter,
  label: string,
  command: readonly string[],
  cwd: string,
  hint: string,
): Promise<boolean> {
  const [program, ...rest] = command
  if (program === undefined) return false
  const result = await prompter
    .spinner(label, async () => {
      const outcome = await runQuietly(program, rest, cwd)
      if (!outcome.ok) throw new Error(outcome.output.trim().split('\n').slice(-3).join('\n'))
      return outcome
    })
    .then(
      () => true,
      (error: unknown) => {
        const detail = error instanceof Error && error.message !== '' ? `\n${error.message}` : ''
        prompter.info(`Could not finish: ${label}. ${hint}${detail}`)
        return false
      },
    )
  return result
}

/** The post-scaffold next steps, tailored to the answers and what has already been done. */
export function nextSteps(
  answers: Answers,
  options: { readonly installed: boolean; readonly migrated: boolean },
): string[] {
  const pm = answers.packageManager
  const plinth = (command: string): string => `${pm.exec.join(' ')} plinth ${command}`
  const isPlinth = answers.stack === 'web' && answers.frontend === 'html'
  const isSpa = answers.stack === 'web' && answers.frontend !== 'html'
  const database =
    answers.database === 'sqlite'
      ? []
      : [`edit .env: set the DB_HOST, DB_USERNAME and DB_PASSWORD for ${answers.database}`]
  return [
    `cd ${answers.name}`,
    ...(options.installed ? [] : [`${pm.name} ${pm.install}`]),
    ...database,
    // .env (with a fresh APP_KEY) is generated at scaffold time - no cp/key:generate needed.
    ...(options.migrated ? [] : [plinth('migrate')]),
    ...(isPlinth && !options.migrated ? [plinth('db:seed')] : []),
    ...(isSpa ? [`${pm.name} run frontend:dev   # in a second terminal`] : []),
    `${pm.name} run dev`,
  ]
}

/** A {@link FsSeam} that records intended writes without touching disk - backs `--dry-run`. */
class PlanFilesystem implements FsSeam {
  /** Every path that would be written, in template order. */
  readonly planned: string[] = []

  mkdir(): void {
    // No directories are created in a dry run.
  }

  writeFile(filePath: string): void {
    this.planned.push(filePath)
  }

  isNonEmptyDir(): boolean {
    // A dry run never blocks on an existing directory; nothing is written anyway.
    return false
  }
}

/**
 * The CLI body. Parses `argv`, handles `--help`/`--version`, asks the questions, scaffolds, then runs
 * the optional git, install and migrate steps and prints next steps. Sets `process.exitCode` (rather
 * than calling `process.exit`) on a known {@link ScaffoldError} or when the user cancels.
 */
export async function run(
  argv?: readonly string[],
  prompter: Prompter = createPrompter(),
): Promise<void> {
  const args = parseArgs(argv ?? process.argv.slice(2))

  if (args.help) {
    prompter.info(helpText())
    return
  }
  if (args.version) {
    prompter.info(VERSION)
    return
  }

  prompter.info(`\nPlinth ${VERSION}`)

  let answers: Answers
  try {
    answers = await resolveAnswers(args, prompter, {
      userAgent: process.env['npm_config_user_agent'],
      available: availablePackageManagers,
    })
  } catch (error) {
    if (error instanceof PromptCancelled) {
      prompter.info('Cancelled.')
      process.exitCode = 130
      return
    }
    prompter.info(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }

  const targetDir = path.resolve(process.cwd(), answers.name)
  const planFs = args.dryRun ? new PlanFilesystem() : undefined

  let written: string[]
  try {
    written = await prompter.spinner(`Creating ${answers.name}`, () =>
      scaffold({
        name: answers.name,
        stack: answers.stack,
        frontend: answers.frontend,
        database: answers.database,
        targetDir,
        link: args.link,
        ...(planFs ? { fs: planFs } : {}),
      }),
    )
  } catch (error) {
    if (error instanceof ScaffoldError) {
      prompter.info(error.message)
      process.exitCode = 1
      return
    }
    throw error
  }

  // Dry run: print the file plan and stop before any side effects.
  if (args.dryRun) {
    prompter.info(`\nWould create ${String(written.length)} files in ${answers.name}/:`)
    for (const file of written) prompter.info(`  ${file}`)
    prompter.info('\nDry run complete: nothing was written.')
    return
  }

  prompter.info(`Created ${String(written.length)} files in ${answers.name}/`)

  const pm = answers.packageManager

  if (answers.git) {
    const ok =
      (await runStep(
        prompter,
        'Initialising a git repository',
        ['git', 'init', '--quiet'],
        targetDir,
        'Run "git init" yourself.',
      )) &&
      (await runStep(
        prompter,
        'Staging the first commit',
        ['git', 'add', '-A'],
        targetDir,
        'Run "git add -A" yourself.',
      ))
    if (!ok) prompter.info('Skipped git.')
  }

  let installed = false
  if (answers.install) {
    installed = await runStep(
      prompter,
      `Installing dependencies with ${pm.name}`,
      [pm.name, pm.install],
      targetDir,
      `Run "${pm.name} ${pm.install}" yourself.`,
    )
  }

  let migrated = false
  if (answers.migrate && installed) {
    migrated = await runStep(
      prompter,
      'Running the database migrations',
      [...pm.exec, 'plinth', 'migrate'],
      targetDir,
      `Run "${pm.exec.join(' ')} plinth migrate" yourself.`,
    )
    if (migrated && answers.stack === 'web' && answers.frontend === 'html') {
      await runStep(
        prompter,
        'Creating the demo account',
        [...pm.exec, 'plinth', 'db:seed'],
        targetDir,
        `Run "${pm.exec.join(' ')} plinth db:seed" yourself.`,
      )
    }
  }

  prompter.info('\nNext steps:')
  for (const step of nextSteps(answers, { installed, migrated })) prompter.info(`  ${step}`)
  if (answers.stack === 'web' && answers.frontend === 'html') {
    prompter.info('\nThen open http://localhost:3000 and sign in with the demo account:')
    prompter.info('  test@example.com / password')
  }
  prompter.info('\nHappy building!')
}

/**
 * Whether this module is the process entry point. Resolves both this module's path and
 * `process.argv[1]` through {@link realpathSync} before comparing, so a symlinked `bin` - how a global
 * install, `npm link`, and `npx` all invoke the CLI - still matches. Importing it (in tests) does not
 * run the CLI; executing `node dist/index.js`, `create-plinthjs-app`, or `npx create-plinthjs-app` does.
 */
function isEntryPoint(): boolean {
  const entry = process.argv[1]
  if (entry === undefined) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry)
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  try {
    await run()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
