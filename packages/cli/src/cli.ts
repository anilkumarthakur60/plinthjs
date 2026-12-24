import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

import { declaredPlinthPackages, findProject, readJson } from './project.js'
import { chooseRunner, hasTsx } from './runner.js'

/** Injected from package.json by the build (tsup `define`); undefined when run from source. */
declare const __CLI_VERSION__: string | undefined

/** The CLI's own version: the package version at build time, `0.0.0-dev` when run from source. */
export const CLI_VERSION: string =
  typeof __CLI_VERSION__ === 'string' ? __CLI_VERSION__ : '0.0.0-dev'

/** Where the CLI writes text. Injected so the whole thing is testable. */
export interface Io {
  out(line: string): void
  err(line: string): void
}

/** Process launching, injected so tests can observe it without spawning anything. */
export interface Spawner {
  /** Run `command` with `args`, inherit stdio, and resolve with its exit code. */
  run(command: string, args: readonly string[], cwd: string): Promise<number>
}

/** Everything the CLI needs from its environment. */
export interface CliContext {
  readonly cwd: string
  readonly io: Io
  readonly spawner: Spawner
  readonly nodeVersion: string
  readonly nodePath: string
  /** Override how "is tsx installed in this project" is decided (defaults to resolving it). */
  readonly hasTsx?: (root: string) => boolean
}

/** How a command is started on a given platform. */
export interface Launch {
  readonly command: string
  readonly shell: boolean
}

/**
 * On Windows `npm` is a `.cmd` shim, which Node can only start through a shell; everything else
 * (notably `node`) starts directly.
 */
export function resolveLaunch(command: string, platform: string = process.platform): Launch {
  if (platform === 'win32' && command === 'npm') return { command: 'npm.cmd', shell: true }
  return { command, shell: false }
}

/** The default spawner: real child processes with inherited stdio and forwarded signals. */
export const processSpawner: Spawner = {
  run(command, args, cwd) {
    return new Promise((resolveExit) => {
      const launch = resolveLaunch(command)
      const child = spawn(launch.command, [...args], { cwd, stdio: 'inherit', shell: launch.shell })
      const forward = (signal: NodeJS.Signals): void => {
        child.kill(signal)
      }
      process.on('SIGINT', forward)
      process.on('SIGTERM', forward)
      child.on('error', (error) => {
        process.stderr.write(`plinth: could not start ${command}: ${error.message}\n`)
        resolveExit(1)
      })
      child.on('close', (code, signal) => {
        process.off('SIGINT', forward)
        process.off('SIGTERM', forward)
        resolveExit(code ?? (signal === null ? 1 : 130))
      })
    })
  },
}

const HELP = `Plinth command line tool

Usage:
  plinth <command> [arguments] [options]

Built-in commands:
  new [name] [options]   Create a new application; asks what it needs to know
  dev                    Start the app, restarting on changes (and Vite, if it has a frontend)
  start                  Start the built app; run build first
  build                  Build the app (and its frontend)
  test [options]         Run the tests
  check                  Check the types
  about                  Show the project, Node and package details
  help [command]         Show this help, or how to use one of the app's commands

Options:
  -v, --version          Print the CLI version
  -h, --help             Print this help

Every other command comes from the application: "plinth list" shows them all, and
"plinth <command> --help" explains one.`

/** Run the CLI and resolve with the process exit code. */
export async function runCli(argv: readonly string[], context: CliContext): Promise<number> {
  const [first, ...rest] = argv
  const { io } = context

  if (first === '--version' || first === '-v') {
    io.out(`plinth ${CLI_VERSION}`)
    return 0
  }
  if (first === undefined || first === 'help' || first === '--help' || first === '-h') {
    if (findProject(context.cwd) !== null) {
      if (rest.length > 0) return runApplication(['help', ...rest], context)
      if (first === undefined) {
        io.out(HELP)
        io.out('')
        return runApplication(['list'], context)
      }
    }
    io.out(HELP)
    return 0
  }
  if (first === 'new') {
    return context.spawner.run(
      'npm',
      ['exec', '--yes', '--', 'create-plinthjs-app@latest', ...rest],
      context.cwd,
    )
  }
  if (first === 'about') return about(context)
  if (Object.hasOwn(SCRIPTS, first)) return runScripts(first, rest, context)
  return runApplication(argv, context)
}

/** The `package.json` scripts behind each project command; missing ones are skipped. */
const SCRIPTS: Readonly<Record<string, readonly string[]>> = {
  dev: ['dev', 'frontend:dev'],
  start: ['start'],
  build: ['build', 'frontend:build'],
  test: ['test'],
  check: ['typecheck'],
}

async function runScripts(
  command: string,
  args: readonly string[],
  context: CliContext,
): Promise<number> {
  const project = findProject(context.cwd)
  if (project === null) return noProject(context)
  const declared = readJson(path.join(project.root, 'package.json'))?.['scripts']
  const scripts = (SCRIPTS[command] ?? []).filter(
    (name) => typeof (declared as Record<string, unknown> | undefined)?.[name] === 'string',
  )
  if (scripts.length === 0) {
    context.io.err(`plinth: package.json has no "${command}" script.`)
    return 1
  }
  // Say what is missing instead of letting Node fail to find the file.
  if (command === 'start') {
    const bundle = /\bdist\/[\w.-]+/.exec(
      String((declared as Record<string, unknown>)['start']),
    )?.[0]
    if (bundle !== undefined && !existsSync(path.join(project.root, bundle))) {
      context.io.err(`plinth: ${bundle} does not exist yet. Run "plinth build" first.`)
      return 1
    }
  }
  const run = (name: string): Promise<number> =>
    context.spawner.run(
      'npm',
      ['run', '--silent', name, ...(args.length > 0 ? ['--', ...args] : [])],
      project.root,
    )
  // The dev servers run side by side; the rest run in order and stop at the first failure.
  if (command === 'dev') return Math.max(...(await Promise.all(scripts.map((name) => run(name)))))
  for (const name of scripts) {
    const code = await run(name)
    if (code !== 0) return code
  }
  return 0
}

function noProject({ io, cwd }: CliContext): number {
  io.err(`plinth: no Plinth project found from ${cwd}.`)
  io.err('Run this inside an application (it has src/console.ts), or create one with: plinth new')
  return 1
}

async function runApplication(args: readonly string[], context: CliContext): Promise<number> {
  const { io } = context
  const project = findProject(context.cwd)
  if (project === null) return noProject(context)
  const runner = chooseRunner(project.root, project.entry, (context.hasTsx ?? hasTsx)(project.root))
  if (runner.kind === 'missing-tsx') {
    io.err(
      `plinth: ${path.basename(project.entry)} is TypeScript and "tsx" is not installed in ${project.root}.`,
    )
    io.err('Install it with: npm install --save-dev tsx')
    return 1
  }
  return context.spawner.run(context.nodePath, [...runner.args, ...args], project.root)
}

function about(context: CliContext): number {
  const { io } = context
  const project = findProject(context.cwd)
  io.out(`Plinth CLI   ${CLI_VERSION}`)
  io.out(`Node         ${context.nodeVersion}`)
  if (project === null) {
    io.out('Project      none found from the current folder')
    return 0
  }
  const pkg = readJson(path.join(project.root, 'package.json'))
  const name = pkg?.['name']
  io.out(`Project      ${typeof name === 'string' ? name : path.basename(project.root)}`)
  io.out(`Root         ${project.root}`)
  io.out(`Console      ${project.entry}`)
  io.out(`tsx          ${(context.hasTsx ?? hasTsx)(project.root) ? 'installed' : 'not installed'}`)
  const packages = [...Object.entries(declaredPlinthPackages(project.root))]
  if (packages.length > 0) {
    io.out('Packages')
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted is not in the ES2022 lib target; `packages` is a fresh copy
    for (const [pkgName, range] of packages.sort(([a], [b]) => a.localeCompare(b))) {
      io.out(`  ${pkgName}  ${range}`)
    }
  }
  return 0
}
