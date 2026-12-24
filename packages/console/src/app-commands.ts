/** Commands about the application itself: its key and its configuration. */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { Command } from './command'

import type { CommandClass } from './command'

/** The part of the application's configuration these commands read. */
export interface ReadableConfig {
  all(): Record<string, unknown>
  get(key: string): unknown
}

/** Values under a key like one of these are never printed. */
const SECRET = /pass(word|phrase)?$|secret|token$|(^|_|api|previous)keys?$|credential|private/i

/** `key:generate` and `config:show`. `config` is read when `config:show` runs. */
export function appCommands(config: () => ReadableConfig): CommandClass[] {
  return [
    KeyGenerateCommand,
    class extends Command {
      static override signature =
        'config:show {key? : A file or value, such as database or mail.default}'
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

/** `key:generate` - set a fresh random APP_KEY in the .env file. */
export class KeyGenerateCommand extends Command {
  static override signature =
    'key:generate {--show : Print a key instead of saving it} {--force : Replace the key in production}'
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
  const name =
    key
      .split('.')
      .filter((part) => !/^\d+$/.test(part))
      .at(-1) ?? key
  if (!empty && SECRET.test(name)) return [[key, '(hidden)']]
  if (typeof value !== 'string') return [[key, String(value)]]
  // redis://user:password@host
  return [[key, `'${value.replace(/(:\/\/[^/@\s]*:)[^/@\s]+@/, '$1(hidden)@')}'`]]
}
