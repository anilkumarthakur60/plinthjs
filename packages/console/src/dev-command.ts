/** `app dev`: start everything you need while you develop, in one terminal. */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'

import { Command } from './command'

import type { CommandClass } from './command'
import type { ChildProcess } from 'node:child_process'

/** What to run, by name: a shell command, or `null` to leave it out. */
export type DevProcesses = Readonly<Record<string, string | null | undefined>>

/** Options for {@link devCommand}. */
export interface DevCommandOptions {
  /** Where the output goes. Default `process.stdout.write`. */
  write?: (text: string) => void
  /** Stops everything when aborted, as Ctrl+C does. */
  signal?: AbortSignal
}

/** How long a process may take to stop before it is killed. */
const STOP_MS = 5000
const COLORS = [36, 35, 33, 32, 34] as const
const WINDOWS = process.platform === 'win32'

/** `app dev`. `processes` is read when the command runs. */
export function devCommand(
  processes: () => DevProcesses,
  options: DevCommandOptions = {},
): CommandClass {
  return class extends Command {
    static override signature =
      'app dev {--only= : Start only these, separated by commas} {--without= : Leave these out}'
    static override description = 'Start the server, and what it needs, while you develop'

    override async handle(): Promise<number> {
      const all = Object.entries(processes()).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
      )
      const only = names(this.option('only'))
      const without = names(this.option('without'))
      const known = new Set(Object.keys(processes()))
      const unknown = [...only, ...without].find((name) => !known.has(name))
      if (unknown !== undefined) {
        this.error(`There is no process [${unknown}]. Choose from ${[...known].join(', ')}.`)
        return 1
      }
      const chosen = all.filter(
        ([name]) => (only.length === 0 || only.includes(name)) && !without.includes(name),
      )
      if (chosen.length === 0) {
        this.error('There is nothing to start.')
        return 1
      }
      return runTogether(chosen, options)
    }
  }
}

function names(option: string | boolean | undefined): string[] {
  if (typeof option !== 'string') return []
  return option
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '')
}

/** Run the commands side by side until one ends or the developer stops them. Resolves to an exit code. */
async function runTogether(
  commands: readonly (readonly [string, string])[],
  { write = (text) => void process.stdout.write(text), signal }: DevCommandOptions,
): Promise<number> {
  const color = !process.env['NO_COLOR'] && process.stdout.isTTY
  const width = Math.max(...commands.map(([name]) => name.length))
  const env = {
    ...process.env,
    // Programs installed in the app, such as tsx and vite.
    PATH: [path.resolve('node_modules/.bin'), process.env['PATH']].join(path.delimiter),
    // Their output is read by this command, so they cannot see that it ends up in a terminal.
    ...(color ? { FORCE_COLOR: '1' } : {}),
  }

  const running = new Set<ChildProcess>()
  let stopping = false
  const stopAll = (): void => {
    if (stopping) return
    stopping = true
    for (const child of running) stop(child, 'SIGTERM')
    setTimeout(() => {
      for (const child of running) stop(child, 'SIGKILL')
    }, STOP_MS).unref()
  }

  process.on('SIGINT', stopAll)
  process.on('SIGTERM', stopAll)
  signal?.addEventListener('abort', stopAll)
  try {
    const codes = await Promise.all(
      commands.map(async ([name, command], index) => {
        const paint = COLORS[index % COLORS.length]!
        const label = `${name.padEnd(width)} |`
        const prefix = `${color ? `\u001B[${String(paint)}m${label}\u001B[0m` : label} `
        const code = await run(command, env, running, (line) => {
          // One process needs no label.
          write(commands.length === 1 ? `${line}\n` : `${prefix}${line}\n`)
        })
        if (stopping) return 0
        write(`${prefix}stopped (exit code ${String(code)})\n`)
        stopAll()
        return code
      }),
    )
    return Math.max(...codes)
  } finally {
    process.off('SIGINT', stopAll)
    process.off('SIGTERM', stopAll)
    signal?.removeEventListener('abort', stopAll)
  }
}

/** Run one command, passing on each line it prints. Resolves to its exit code. */
function run(
  command: string,
  env: NodeJS.ProcessEnv,
  running: Set<ChildProcess>,
  print: (line: string) => void,
): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      shell: true,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own group, so that stopping it also stops what the shell started.
      detached: !WINDOWS,
    })
    running.add(child)
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on('line', print)
    }
    child.once('error', (error) => {
      running.delete(child)
      print(error.message)
      resolve(1)
    })
    child.once('close', (code) => {
      running.delete(child)
      resolve(code ?? 1)
    })
  })
}

function stop(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  if (WINDOWS) {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch {
    // It has just ended by itself.
  }
}
