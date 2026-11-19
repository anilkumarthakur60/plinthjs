import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { handlersFromConfig, loggerFromConfig } from './config'
import { ConsoleHandler, DailyFileHandler, SingleFileHandler, StackHandler } from './handler'

const channels = {
  stack: { driver: 'stack', channels: ['single', 'stderr'] },
  single: { driver: 'single', path: 'logs/app.log', level: 'info' },
  daily: { driver: 'daily', path: 'logs/app.log', days: 7 },
  stderr: { driver: 'stderr', level: 'error' },
  odd: { driver: 'syslog' },
}

const resolvePath = (p: string): string => `/root/${p}`

describe('handlersFromConfig', () => {
  it('maps each driver to its handler', () => {
    const [single] = handlersFromConfig({ channels }, 'single', { resolvePath })
    expect(single).toBeInstanceOf(SingleFileHandler)
    expect((single as SingleFileHandler).path).toBe('/root/logs/app.log')
    expect(single?.level).toBe('info')

    const [daily] = handlersFromConfig({ channels }, 'daily', { resolvePath })
    expect(daily).toBeInstanceOf(DailyFileHandler)
    expect((daily as DailyFileHandler).directory).toBe('/root/logs')
    expect((daily as DailyFileHandler).basename).toBe('app')

    const [stderr] = handlersFromConfig({ channels }, 'stderr')
    expect(stderr).toBeInstanceOf(ConsoleHandler)

    const [stack] = handlersFromConfig({ channels }, 'stack', { resolvePath })
    expect(stack).toBeInstanceOf(StackHandler)
    expect((stack as StackHandler).getHandlers()).toHaveLength(2)
  })

  it('throws for undefined channels and unsupported drivers', () => {
    expect(() => handlersFromConfig({ channels }, 'nope')).toThrow('not defined')
    expect(() => handlersFromConfig({ channels }, 'odd')).toThrow('unsupported driver')
  })

  it('LOG_CHANNEL=daily writes a dated file instead of the single file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plinth-log-'))
    const cfg = {
      default: 'daily',
      channels: { daily: { driver: 'daily', path: path.join(dir, 'app.log') } },
    }
    const logger = loggerFromConfig(cfg, { now: () => Date.UTC(2026, 0, 2) })
    logger.info('hello')
    const files = readdirSync(dir)
    expect(files).toEqual(['app-2026-01-02.log'])
    expect(readFileSync(path.join(dir, files[0]!), 'utf8')).toContain('hello')
  })

  it('writes stderr channel lines to the injected writer', () => {
    const lines: string[] = []
    const logger = loggerFromConfig(
      { default: 'stderr', channels },
      { stderr: (l) => lines.push(l) },
    )
    logger.error('boom')
    logger.info('quiet')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('boom')
  })
})
