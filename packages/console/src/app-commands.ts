/** Commands about the application itself: its key and its configuration. */
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { Command } from './command'

import type { CommandClass } from './command'

/** The part of the application's configuration these commands read. */
export interface ReadableConfig {
  all(): Record<string, unknown>
  get(key: string): unknown
}

/** Values under a key like one of these are never printed. */
const SECRET = /pass(word|phrase)?$|secret|token$|(^|_|api|previous)keys?$|credential|private/i

/** Options for {@link appCommands}. */
export interface AppCommandsOptions {
  /** The folder `app logs` reads. Defaults to `storage/logs`. */
  logs?: string
  /** What `app clean` deletes: a name for each kind of leftover, and how to delete it. */
  clean?: Readonly<Record<string, () => unknown>>
}

/** `app key`, `app config`, `app logs` and `app clean`. `config` is read when `app config` runs. */
export function appCommands(
  config: () => ReadableConfig,
  options: AppCommandsOptions = {},
): CommandClass[] {
  return [
    logsCommand(options.logs ?? 'storage/logs'),
    cleanCommand(options.clean ?? {}),
    KeyGenerateCommand,
    class extends Command {
      static override signature =
        'app config {key? : A file or value, such as database or mail.default}'
      static override description = 'Show the configuration, with secrets hidden'

      override handle(): number {
        const key = this.argument('key')
        const value = typeof key === 'string' ? config().get(key) : config().all()
        if (value === undefined || value === null) {
          this.error(`There is no configuration value [${String(key)}].`)
          return 1
        }
        const rows = flatten(value, typeof key === 'string' ? key : '')
        const width = Math.max(0, ...rows.map(([name]) => name.length))
        for (const [name, text] of rows) this.line(`${name.padEnd(width)}  ${text}`)
        return 0
      }
    },
  ]
}

function cleanCommand(tasks: Readonly<Record<string, () => unknown>>): CommandClass {
  return class extends Command {
    static override signature = 'app clean'
    static override description = 'Delete expired leftovers, such as old sessions'

    override async handle(): Promise<number> {
      for (const [name, clean] of Object.entries(tasks)) {
        await clean()
        this.info(`Cleaned ${name}.`)
      }
      if (Object.keys(tasks).length === 0) this.info('There is nothing to clean.')
      return 0
    }
  }
}

function logsCommand(folder: string): CommandClass {
  return class extends Command {
    static override signature =
      'app logs {--lines=30 : How many lines to show} {--find= : Only lines containing this text} {--follow : Keep printing new lines}'
    static override description = 'Show the latest log lines'

    override async handle(): Promise<number> {
      const count = Number(this.option('lines'))
      if (!Number.isInteger(count) || count < 1) throw new Error('--lines must be a whole number.')
      const find = this.option('find')
      const wanted = (line: string): boolean =>
        line !== '' && (typeof find !== 'string' || line.toLowerCase().includes(find.toLowerCase()))

      const file = newestLog(folder)
      if (file === undefined) {
        this.info(`There are no log files in ${folder} yet.`)
        return 0
      }
      const text = readFileSync(file, 'utf8')
      for (const line of text
        .split('\n')
        .filter((line) => wanted(line))
        .slice(-count))
        this.line(line)
      if (this.option('follow') === true) await this.follow(file, Buffer.byteLength(text), wanted)
      return 0
    }

    /** Print what is added to the file, twice a second, until Ctrl+C. */
    private async follow(
      file: string,
      from: number,
      wanted: (line: string) => boolean,
    ): Promise<void> {
      let position = from
      let rest = ''
      const decoder = new TextDecoder()
      for (;;) {
        await sleep(500)
        const { size } = statSync(file)
        if (size < position) position = 0 // The file was emptied.
        if (size === position) continue
        const handle = await open(file)
        try {
          const { buffer, bytesRead } = await handle.read({
            buffer: Buffer.alloc(size - position),
            position,
          })
          position += bytesRead
          const lines = (
            rest + decoder.decode(buffer.subarray(0, bytesRead), { stream: true })
          ).split('\n')
          rest = lines.pop() ?? ''
          for (const line of lines.filter((line) => wanted(line))) this.line(line)
        } finally {
          await handle.close()
        }
      }
    }
  }
}

/** The most recently written `.log` file in `folder`. */
function newestLog(folder: string): string | undefined {
  if (!existsSync(folder)) return undefined
  const files = readdirSync(folder)
    .filter((name) => name.endsWith('.log'))
    .map((name) => path.join(folder, name))
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return files[0]
}

/** `app key` - set a fresh random APP_KEY in the .env file. */
export class KeyGenerateCommand extends Command {
  static override signature =
    'app key {--show : Print a key instead of saving it} {--force : Replace the key in production}'
  static override description = 'Set the application key in the .env file'

  override handle(): number {
    const key = `base64:${randomBytes(32).toString('base64')}`
    if (this.option('show') === true) {
      this.line(key)
      return 0
    }
    if (!existsSync('.env')) {
      this.error('No .env file found. Copy .env.example to .env first.')
      return 1
    }
    const contents = readFileSync('.env', 'utf8')
    // A new key signs everyone out and makes encrypted data unreadable.
    const replaces = /^APP_KEY=\S+/m.test(contents)
    if (replaces && process.env['APP_ENV'] === 'production' && this.option('force') !== true) {
      this.error('This app already has a key. Add --force to replace it in production.')
      return 1
    }
    writeFileSync(
      '.env',
      /^APP_KEY=.*$/m.test(contents)
        ? contents.replace(/^APP_KEY=.*$/m, `APP_KEY=${key}`)
        : `${contents.replace(/\n?$/, '\n')}APP_KEY=${key}\n`,
    )
    this.info('Application key set successfully.')
    return 0
  }
}

function flatten(value: unknown, key: string): [string, string][] {
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
    if (entries.length === 0) return [[key, Array.isArray(value) ? '[]' : '{}']]
    return entries.flatMap(([name, child]) => flatten(child, key === '' ? name : `${key}.${name}`))
  }
  const empty = value === null || value === undefined || value === ''
  // The last part that is a name, so `previousKeys.0` counts as `previousKeys`.
  const name = key
    .replace(/(\.\d+)+$/, '')
    .split('.')
    .at(-1)!
  if (!empty && SECRET.test(name)) return [[key, '(hidden)']]
  if (typeof value !== 'string') return [[key, String(value)]]
  // redis://user:password@host
  return [[key, `'${value.replace(/(:\/\/[^/@\s]*:)[^/@\s]+@/, '$1(hidden)@')}'`]]
}
