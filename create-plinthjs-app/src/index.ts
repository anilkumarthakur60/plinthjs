/**
 * `create-plinthjs-app` — the Plinth application scaffolder (the `laravel new` equivalent), run as
 * `npm create plinthjs-app <name>` / `npx create-plinthjs-app <name>`.
 *
 * Flow: parse `process.argv` (a project name plus flags), prompt for anything missing through the
 * dogfooded `@plinthjs/console` prompts (falling back to defaults when not attached to a TTY), generate
 * the project via the pure {@link scaffold}, then best-effort `git init` and a package-manager
 * install. Each side effect is guarded so a failure (no git, offline install) degrades to a printed
 * hint rather than aborting.
 *
 * The CLI is only executed when this module is the process entry point (see the bottom guard), so
 * importing it from tests exercises {@link parseArgs} / {@link scaffold} without running anything.
 *
 * Note: the generated app's `@plinthjs/*` dependencies default to `^0.1.0` and require those packages to
 * be published. Pass `--link` to emit `workspace:*` ranges for in-monorepo dogfooding instead.
 */
import { execFileSync } from 'node:child_process'
import { readSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import {
  intro,
  noteWith,
  outro,
  promptConfirm,
  select,
  text,
  Input,
  Output,
} from '@plinthjs/console'

import { assertValidName, scaffold, ScaffoldError } from './scaffold.js'

import type { FsSeam } from './scaffold.js'
import type { Frontend, Stack } from './templates.js'

export { scaffold, ScaffoldError } from './scaffold.js'
export type { FsSeam, ScaffoldOptions } from './scaffold.js'
export type { Frontend, Stack, TemplateFile } from './templates.js'

/** The package version, surfaced by `--version`. Kept in sync with `package.json` at release. */
export const VERSION = '0.1.0'

/** The fully-resolved CLI invocation after parsing argv. */
export interface ParsedArgs {
  /** The project name positional, or `undefined` when omitted (prompted for interactively). */
  readonly name: string | undefined
  /** The chosen stack, or `undefined` when not specified via flag (prompted for interactively). */
  readonly stack: Stack | undefined
  /** The chosen web frontend, or `undefined` when not specified via flag (prompted interactively). */
  readonly frontend: Frontend | undefined
  /** Whether to run `git init` after scaffolding. */
  readonly git: boolean
  /** Whether to install dependencies after scaffolding. */
  readonly install: boolean
  /** Whether to emit `workspace:*` ranges for `@plinthjs/*` (in-monorepo dogfooding). */
  readonly link: boolean
  /** Whether `--dry-run` was requested: print the file plan without writing anything. */
  readonly dryRun: boolean
  /** Whether `--help`/`-h` was requested. */
  readonly help: boolean
  /** Whether `--version`/`-v` was requested. */
  readonly version: boolean
}

/** The detected package manager and the command used to install + run scripts. */
export interface PackageManager {
  /** The executable name (`pnpm` / `yarn` / `npm`). */
  readonly name: string
  /** The argument that installs dependencies (`install`). */
  readonly install: string
}

/** Coerce a `--stack=` value to a {@link Stack}, or `undefined` when unrecognised. */
function toStack(value: string): Stack | undefined {
  if (value === 'web' || value === 'api') return value
  return undefined
}

/** Coerce a `--frontend=` value to a {@link Frontend}, or `undefined` when unrecognised. */
function toFrontend(value: string): Frontend | undefined {
  if (value === 'plinth' || value === 'vue' || value === 'react') return value
  return undefined
}

/**
 * Parse a raw argv tail (everything after `node script.js`) into {@link ParsedArgs}. Recognises the
 * first non-flag token as the project name; `--stack=web|api` (or the `--web`/`--api` shorthands);
 * the `--no-git` / `--no-install` opt-outs; `--link`; and `--help`/`-h`, `--version`/`-v`. Unknown
 * flags are ignored so the parser stays forgiving. Pure — no I/O.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  let name: string | undefined
  let stack: Stack | undefined
  let frontend: Frontend | undefined
  let git = true
  let install = true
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
      case '--no-git': {
        git = false
        break
      }
      case '--no-install': {
        install = false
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
      case '--plinth': {
        frontend = 'plinth'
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
      default: {
        // Unknown flags are ignored so the parser stays forgiving.
        break
      }
    }
  }

  return { name, stack, frontend, git, install, link, dryRun, help, version }
}

/** Detect the package manager from the `npm_config_user_agent` env var, defaulting to npm. */
export function detectPackageManager(userAgent?: string): PackageManager {
  if (userAgent?.startsWith('pnpm') === true) {
    return { name: 'pnpm', install: 'install' }
  }
  if (userAgent?.startsWith('yarn') === true) {
    return { name: 'yarn', install: 'install' }
  }
  return { name: 'npm', install: 'install' }
}

/** The `--help` text. */
export function helpText(): string {
  return [
    'create-plinthjs-app — scaffold a new Plinth application',
    '',
    'Usage:',
    '  npm create plinthjs-app <name> [options]',
    '  npx create-plinthjs-app <name> [options]',
    '',
    'Options:',
    '  --stack=<web|api>   Which starter to generate (or use --web / --api)',
    '  --web               Shorthand for --stack=web',
    '  --api               Shorthand for --stack=api',
    '  --frontend=<plinth|vue|react>  Web frontend (or use --plinth / --vue / --react)',
    '  --plinth             Web stack with server-rendered .plinth templates (default)',
    '  --vue               Web stack with a Vite + Vue SPA',
    '  --react             Web stack with a Vite + React SPA',
    '  --no-git            Skip initialising a git repository',
    '  --no-install        Skip installing dependencies',
    '  --dry-run           Print the files that would be created, without writing anything',
    '  --link              Use workspace:* for @plinthjs/* deps (in-monorepo dogfooding)',
    '  -h, --help          Show this help',
    '  -v, --version       Show the version',
    '',
    'Examples:',
    '  npm create plinthjs-app blog              # interactive, web + .plinth auth starter',
    '  npx create-plinthjs-app blog --react      # web stack with a Vite + React SPA',
    '  npx create-plinthjs-app api --api         # lean JSON API stack',
    '  npx create-plinthjs-app blog --dry-run    # preview the generated file tree',
  ].join('\n')
}

/**
 * A synchronous stdin line reader for interactive prompts. The `@plinthjs/console` prompts are
 * line-based and synchronous, so this reads bytes from fd 0 up to the next newline. Returns the line
 * (without the trailing newline) or `undefined` at EOF, which the prompts treat as "use the default".
 */
function makeStdinInput(): Input {
  const buffer = Buffer.alloc(1)
  const readLine = (): string | undefined => {
    let line = ''
    for (;;) {
      let bytes: number
      try {
        bytes = readSync(0, buffer, 0, 1, null)
      } catch {
        // EAGAIN or a closed stream: treat as end of input.
        return line.length > 0 ? line : undefined
      }
      if (bytes === 0) return line.length > 0 ? line : undefined
      const char = buffer.toString('utf8', 0, 1)
      if (char === '\n') return line
      if (char !== '\r') line += char
    }
  }
  return new Input({ source: readLine })
}

/** A stdout-backed {@link Output} for prompts (writes each line followed by a newline). */
function makeStdoutOutput(): Output {
  return new Output({
    sink: (line: string) => {
      process.stdout.write(`${line}\n`)
    },
  })
}

/** The resolved answers needed to scaffold, after merging flags + prompts + defaults. */
interface Answers {
  readonly name: string
  readonly stack: Stack
  readonly frontend: Frontend
  readonly git: boolean
  readonly install: boolean
}

/** The default project name used when none is supplied and prompting is unavailable. */
const DEFAULT_NAME = 'my-plinthjs-app'

/**
 * Resolve the final {@link Answers} from parsed args: when attached to a TTY, prompt for any missing
 * value through `@plinthjs/console`; otherwise fall back to defaults and note that it did so. The
 * `input`/`output` seams are injected so this is unit-testable, though the CLI itself wires stdin.
 */
function resolveAnswers(
  args: ParsedArgs,
  input: Input,
  output: Output,
  interactive: boolean,
): Answers {
  if (!interactive) {
    const name = args.name ?? DEFAULT_NAME
    const stack = args.stack ?? 'web'
    const frontend = stack === 'web' ? (args.frontend ?? 'plinth') : 'plinth'
    if (args.name === undefined || (args.stack === undefined && args.frontend === undefined)) {
      const suffix = stack === 'web' ? ` with the "${frontend}" frontend` : ''
      noteWith(output, `Non-interactive: defaulting to "${name}", the "${stack}" stack${suffix}.`)
    }
    return { name, stack, frontend, git: args.git, install: args.install }
  }

  const name =
    args.name ??
    text({
      label: 'What is your project named?',
      placeholder: DEFAULT_NAME,
      default: DEFAULT_NAME,
      validate: validateName,
      input,
      output,
    })

  // A frontend flag (e.g. --vue) implies the web stack, so only prompt for the stack when neither
  // a stack nor a frontend was given.
  const stack =
    args.stack ??
    (args.frontend === undefined
      ? toStack(
          select({
            label: 'Which starter would you like?',
            options: { web: 'web — browser app (views or a Vite SPA)', api: 'api — JSON API' },
            default: 'web',
            input,
            output,
          }),
        )
      : 'web') ??
    'web'

  let frontend: Frontend = 'plinth'
  if (stack === 'web') {
    frontend =
      args.frontend ??
      toFrontend(
        select({
          label: 'Which frontend would you like?',
          options: {
            plinth: 'plinth — server-rendered .plinth templates',
            vue: 'vue — Vite + Vue SPA',
            react: 'react — Vite + React SPA',
          },
          default: 'plinth',
          input,
          output,
        }),
      ) ??
      'plinth'
  }

  const git =
    args.git &&
    promptConfirm({ label: 'Initialise a git repository?', default: true, input, output })
  const install =
    args.install &&
    promptConfirm({ label: 'Install dependencies now?', default: true, input, output })

  return { name, stack, frontend, git, install }
}

/** Run `command` with `args` in `cwd`, swallowing its stdio; returns whether it succeeded. */
function tryRun(command: string, args: readonly string[], cwd: string): boolean {
  try {
    execFileSync(command, [...args], { cwd, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** Initialise a git repository in `dir`, best-effort. Returns whether it succeeded. */
function initGit(dir: string): boolean {
  if (!tryRun('git', ['init', '--quiet'], dir)) return false
  tryRun('git', ['add', '-A'], dir)
  return true
}

/**
 * Validate a typed project name for the interactive prompt — returns an error message to re-prompt,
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

/** The post-scaffold next steps, tailored to the chosen stack/frontend. */
function nextSteps(answers: Answers, pm: PackageManager): string[] {
  const isPlinth = answers.stack === 'web' && answers.frontend === 'plinth'
  const isSpa = answers.stack === 'web' && answers.frontend !== 'plinth'
  return [
    `cd ${answers.name}`,
    ...(answers.install ? [] : [`${pm.name} ${pm.install}`]),
    // .env (with a fresh APP_KEY) is generated at scaffold time — no cp/key:generate needed.
    'npx tsx artisan migrate',
    ...(isPlinth ? ['npx tsx artisan db:seed'] : []),
    ...(isSpa ? [`${pm.name} run frontend:dev   # in a second terminal`] : []),
    `${pm.name} run dev`,
  ]
}

/** A {@link FsSeam} that records intended writes without touching disk — backs `--dry-run`. */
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
 * The CLI body. Parses `argv`, handles `--help`/`--version`, resolves answers, scaffolds, then runs
 * the best-effort git + install steps and prints next steps. Sets `process.exitCode` (rather than
 * calling `process.exit`) on a known {@link ScaffoldError}. Returns nothing; all output goes through
 * `output`.
 */
export function run(argv?: readonly string[]): void {
  const output = makeStdoutOutput()
  const args = parseArgs(argv ?? process.argv.slice(2))

  if (args.help) {
    output.line(helpText())
    return
  }
  if (args.version) {
    output.line(VERSION)
    return
  }

  intro('create-plinthjs-app', output)

  const interactive = process.stdin.isTTY
  const input = makeStdinInput()
  let answers: Answers
  try {
    answers = resolveAnswers(args, input, output, interactive)
  } catch (error) {
    output.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }

  // Summarise the choice before doing anything (and flag a dry run).
  const frontendNote = answers.stack === 'web' ? `, frontend: ${answers.frontend}` : ''
  const dryNote = args.dryRun ? ' (dry run — nothing will be written)' : ''
  noteWith(
    output,
    `Scaffolding "${answers.name}" — stack: ${answers.stack}${frontendNote}${dryNote}.`,
  )

  const targetDir = path.resolve(process.cwd(), answers.name)
  const planFs = args.dryRun ? new PlanFilesystem() : undefined

  let written: string[]
  try {
    written = scaffold({
      name: answers.name,
      stack: answers.stack,
      frontend: answers.frontend,
      targetDir,
      link: args.link,
      ...(planFs ? { fs: planFs } : {}),
    })
  } catch (error) {
    if (error instanceof ScaffoldError) {
      output.error(error.message)
      process.exitCode = 1
      return
    }
    throw error
  }

  // Dry run: print the file plan and stop before any side effects.
  if (args.dryRun) {
    output.line('')
    output.line(`Would create ${String(written.length)} files in ${answers.name}/:`)
    for (const file of written) output.line(`  ${file}`)
    outro('Dry run complete — nothing was written.', output)
    return
  }

  noteWith(output, `Created ${String(written.length)} files in ${answers.name}/`)

  if (answers.git) {
    noteWith(
      output,
      initGit(targetDir) ? 'Initialised a git repository.' : 'Skipped git (git not available).',
    )
  }

  const pm = detectPackageManager(process.env['npm_config_user_agent'])
  if (answers.install) {
    noteWith(output, `Installing dependencies with ${pm.name}...`)
    if (!tryRun(pm.name, [pm.install], targetDir)) {
      noteWith(output, `Could not install automatically — run "${pm.name} ${pm.install}" yourself.`)
    }
  }

  output.line('')
  output.line('Next steps:')
  for (const step of nextSteps(answers, pm)) output.line(`  ${step}`)
  if (answers.stack === 'web' && answers.frontend === 'plinth') {
    output.line('')
    output.line('Then open http://localhost:3000 and sign in with the demo account:')
    output.line('  test@example.com / password')
  }
  outro('Happy building!', output)
}

/**
 * Whether this module is the process entry point. Resolves both this module's path and
 * `process.argv[1]` through {@link realpathSync} before comparing, so a symlinked `bin` — how a global
 * install, `npm link`, and `npx` all invoke the CLI — still matches. Importing it (in tests) does not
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
  run()
}
