import nodePath from 'node:path'

import { ConsoleHandler, DailyFileHandler, SingleFileHandler, StackHandler } from './handler'
import { isLogLevel } from './level'
import { Logger } from './logger'

import type { Handler } from './handler'
import type { LogLevel } from './level'
import type { LoggerOptions } from './logger'

/** The shape of a `config/logging` file: a default channel name plus channel definitions. */
export interface LoggingConfig {
  /** The channel used when none is named (usually `env('LOG_CHANNEL')`). */
  default?: string
  /** Channel definitions keyed by name; each carries a `driver`. */
  channels?: Record<string, Record<string, unknown>>
}

/** Options for {@link loggerFromConfig} and {@link handlersFromConfig}. */
export interface FromConfigOptions {
  /** Resolves a relative `path` from config to an absolute one. Defaults to `path.resolve`. */
  resolvePath?: (path: string) => string
  /** Write stderr-channel lines here. Defaults to `process.stderr.write`. */
  stderr?: (line: string) => void
}

function levelOf(channel: Record<string, unknown>): LogLevel {
  const level = channel['level']
  return isLogLevel(level) ? level : 'debug'
}

/**
 * Build the handlers for one configured channel. Supports the `single`, `daily`, `stderr` and
 * `stack` drivers; an unknown driver or undefined channel throws so a typo in `LOG_CHANNEL` fails
 * loudly instead of logging nowhere.
 */
export function handlersFromConfig(
  config: LoggingConfig,
  name: string,
  options: FromConfigOptions = {},
  seen: readonly string[] = [],
): Handler[] {
  const channel = config.channels?.[name]
  if (channel === undefined) {
    throw new Error(`Log channel [${name}] is not defined.`)
  }
  if (seen.includes(name)) {
    throw new Error(`Log channel [${name}] includes itself through a stack.`)
  }
  const resolvePath = options.resolvePath ?? ((p: string): string => nodePath.resolve(p))
  const level = levelOf(channel)
  const driver = typeof channel['driver'] === 'string' ? channel['driver'] : name

  switch (driver) {
    case 'single': {
      const path = resolvePath(
        typeof channel['path'] === 'string' ? channel['path'] : 'storage/logs/plinth.log',
      )
      return [new SingleFileHandler(path, level)]
    }
    case 'daily': {
      const path = resolvePath(
        typeof channel['path'] === 'string' ? channel['path'] : 'storage/logs/plinth.log',
      )
      const extension = nodePath.extname(path)
      const days = typeof channel['days'] === 'number' ? channel['days'] : 0
      return [
        new DailyFileHandler(
          nodePath.dirname(path),
          nodePath.basename(path, extension),
          level,
          extension === '' ? { days } : { days, extension },
        ),
      ]
    }
    case 'stderr': {
      const write =
        options.stderr ??
        ((line: string): void => {
          process.stderr.write(`${line}\n`)
        })
      return [new ConsoleHandler(level, { sink: write })]
    }
    case 'stack': {
      const names = Array.isArray(channel['channels'])
        ? channel['channels'].map((entry) => String(entry).trim()).filter((entry) => entry !== '')
        : []
      const children = names.flatMap((child) =>
        handlersFromConfig(config, child, options, [...seen, name]),
      )
      return [new StackHandler(children)]
    }
    default: {
      throw new Error(`Log channel [${name}] uses unsupported driver [${driver}].`)
    }
  }
}

/**
 * Build a {@link Logger} for the channel named by `config.default` (or `channel`), so
 * `LOG_CHANNEL=daily` actually switches the driver.
 */
export function loggerFromConfig(
  config: LoggingConfig,
  options: FromConfigOptions & LoggerOptions & { channel?: string; name?: string } = {},
): Logger {
  const channel = options.channel ?? config.default ?? 'single'
  const handlers = handlersFromConfig(config, channel, options)
  const loggerOptions: LoggerOptions = {
    ...(options.now === undefined ? {} : { now: options.now }),
  }
  return new Logger(options.name ?? 'app', handlers, loggerOptions)
}
