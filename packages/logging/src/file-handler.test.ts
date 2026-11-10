import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DailyFileHandler, JsonFormatter, SingleFileHandler } from './handler'
import { Logger } from './logger'

import type { LogRecord } from './handler'

/** Build a record with sane defaults; override only what a test cares about. */
function makeRecord(overrides: Partial<LogRecord> = {}): LogRecord {
  return {
    level: 'info',
    message: 'hello',
    context: {},
    channel: 'test',
    time: 0,
    ...overrides,
  }
}

/** Epoch ms for a UTC `YYYY-MM-DD` midnight — keeps daily file names readable in tests. */
function day(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`)
}

let root: string

beforeEach(() => {
  // A unique temp directory per test under the OS temp dir — local only, never the network.
  root = mkdtempSync(nodePath.join(tmpdir(), 'plinth-logging-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('SingleFileHandler', () => {
  it('appends each formatted record as its own line', () => {
    const path = nodePath.join(root, 'app.log')
    const handler = new SingleFileHandler(path)
    handler.handle(makeRecord({ message: 'one', time: 0 }))
    handler.handle(makeRecord({ message: 'two', time: 0 }))
    const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean)
    expect(lines).toEqual([
      '[1970-01-01T00:00:00.000Z] test.INFO: one',
      '[1970-01-01T00:00:00.000Z] test.INFO: two',
    ])
  })

  it('creates missing parent directories lazily', () => {
    const path = nodePath.join(root, 'deep', 'nested', 'app.log')
    const handler = new SingleFileHandler(path)
    handler.handle(makeRecord({ message: 'made dirs' }))
    expect(readFileSync(path, 'utf8')).toContain('made dirs')
  })

  it('respects its level threshold before writing', () => {
    const path = nodePath.join(root, 'errors.log')
    const handler = new SingleFileHandler(path, 'error')
    handler.handle(makeRecord({ level: 'info', message: 'quiet' }))
    handler.handle(makeRecord({ level: 'error', message: 'loud' }))
    const contents = readFileSync(path, 'utf8')
    expect(contents).not.toContain('quiet')
    expect(contents).toContain('loud')
  })

  it('does not create the file for an entirely-filtered record', () => {
    const path = nodePath.join(root, 'never.log')
    const handler = new SingleFileHandler(path, 'error')
    handler.handle(makeRecord({ level: 'info', message: 'skipped' }))
    expect(readdirSync(root)).toEqual([])
  })

  it('uses a custom formatter when injected', () => {
    const path = nodePath.join(root, 'json.log')
    const handler = new SingleFileHandler(path, 'debug', { formatter: new JsonFormatter() })
    handler.handle(makeRecord({ level: 'warning', message: 'careful', context: { a: 1 } }))
    const line = readFileSync(path, 'utf8').trim()
    expect(JSON.parse(line)).toMatchObject({
      level: 'warning',
      message: 'careful',
      context: { a: 1 },
    })
  })

  it('exposes the configured path', () => {
    const path = nodePath.join(root, 'app.log')
    expect(new SingleFileHandler(path).path).toBe(path)
  })
})

describe('DailyFileHandler', () => {
  it('writes to a date-suffixed file derived from the record time', () => {
    const handler = new DailyFileHandler(root, 'app')
    handler.handle(makeRecord({ message: 'today', time: day('2026-06-08') }))
    const expected = nodePath.join(root, 'app-2026-06-08.log')
    expect(readFileSync(expected, 'utf8')).toContain('today')
  })

  it('fileFor derives the dated path without writing', () => {
    const handler = new DailyFileHandler(root, 'app')
    expect(handler.fileFor(day('2026-06-08'))).toBe(nodePath.join(root, 'app-2026-06-08.log'))
    expect(readdirSync(root)).toEqual([])
  })

  it('routes records to separate files per day', () => {
    const handler = new DailyFileHandler(root, 'app')
    handler.handle(makeRecord({ message: 'mon', time: day('2026-06-08') }))
    handler.handle(makeRecord({ message: 'tue', time: day('2026-06-09') }))
    expect(readFileSync(nodePath.join(root, 'app-2026-06-08.log'), 'utf8')).toContain('mon')
    expect(readFileSync(nodePath.join(root, 'app-2026-06-09.log'), 'utf8')).toContain('tue')
  })

  it('honours a custom extension', () => {
    const handler = new DailyFileHandler(root, 'app', 'debug', { extension: '.txt' })
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    expect(readdirSync(root)).toEqual(['app-2026-06-08.txt'])
  })

  it('respects its level threshold before writing', () => {
    const handler = new DailyFileHandler(root, 'app', 'error')
    handler.handle(makeRecord({ level: 'info', message: 'quiet', time: day('2026-06-08') }))
    expect(readdirSync(root)).toEqual([])
    handler.handle(makeRecord({ level: 'error', message: 'loud', time: day('2026-06-08') }))
    expect(readFileSync(nodePath.join(root, 'app-2026-06-08.log'), 'utf8')).toContain('loud')
  })

  it('prunes all but the newest maxFiles dated files', () => {
    const handler = new DailyFileHandler(root, 'app', 'debug', { maxFiles: 2 })
    handler.handle(makeRecord({ time: day('2026-06-06') }))
    handler.handle(makeRecord({ time: day('2026-06-07') }))
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; readdirSync returns a fresh array
    const remaining = readdirSync(root).sort()
    expect(remaining).toEqual(['app-2026-06-07.log', 'app-2026-06-08.log'])
  })

  it('does not prune when maxFiles is unset', () => {
    const handler = new DailyFileHandler(root, 'app')
    handler.handle(makeRecord({ time: day('2026-06-06') }))
    handler.handle(makeRecord({ time: day('2026-06-07') }))
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    expect(readdirSync(root)).toHaveLength(3)
  })

  it('leaves unrelated files in the directory untouched by pruning', () => {
    const handler = new DailyFileHandler(root, 'app', 'debug', { maxFiles: 1 })
    const other = new DailyFileHandler(root, 'queue')
    other.handle(makeRecord({ time: day('2026-06-01') }))
    handler.handle(makeRecord({ time: day('2026-06-07') }))
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; readdirSync returns a fresh array
    const files = readdirSync(root).sort()
    expect(files).toContain('queue-2026-06-01.log')
    expect(files).toContain('app-2026-06-08.log')
    expect(files).not.toContain('app-2026-06-07.log')
  })
})

describe('DailyFileHandler — days retention', () => {
  it('prunes files dated more than `days` days before the record being written', () => {
    const handler = new DailyFileHandler(root, 'app', 'debug', { days: 2 })
    handler.handle(makeRecord({ time: day('2026-06-04') }))
    handler.handle(makeRecord({ time: day('2026-06-05') }))
    handler.handle(makeRecord({ time: day('2026-06-06') }))
    // Writing on the 8th with days=2 keeps the 06th onward; the 4th and 5th are pruned.
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; readdirSync returns a fresh array
    expect(readdirSync(root).sort()).toEqual(['app-2026-06-06.log', 'app-2026-06-08.log'])
  })

  it('keeps files exactly at the cutoff boundary (strictly-older pruning)', () => {
    const handler = new DailyFileHandler(root, 'app', 'debug', { days: 1 })
    handler.handle(makeRecord({ time: day('2026-06-07') }))
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; readdirSync returns a fresh array
    expect(readdirSync(root).sort()).toEqual(['app-2026-06-07.log', 'app-2026-06-08.log'])
  })

  it('prunes under a Logger with an injected fake clock advancing across days', () => {
    let now = day('2026-06-01')
    const handler = new DailyFileHandler(root, 'app', 'debug', { days: 3 })
    const logger = new Logger('daily', [handler], { now: () => now })
    logger.info('day one')
    now = day('2026-06-03')
    logger.info('day three')
    now = day('2026-06-10')
    logger.info('day ten')
    // From the 10th, days=3 keeps the 7th onward: only the latest file survives.
    expect(readdirSync(root)).toEqual(['app-2026-06-10.log'])
    expect(readFileSync(nodePath.join(root, 'app-2026-06-10.log'), 'utf8')).toContain('day ten')
  })

  it('ignores prefixed files without a date stamp when pruning by days', () => {
    const handler = new DailyFileHandler(root, 'app', 'debug', { days: 1 })
    const single = new SingleFileHandler(nodePath.join(root, 'app-extra.log'))
    single.handle(makeRecord({ message: 'unrelated' }))
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    // eslint-disable-next-line unicorn/no-array-sort -- toSorted unavailable at ES2022 lib target; readdirSync returns a fresh array
    expect(readdirSync(root).sort()).toEqual(['app-2026-06-08.log', 'app-extra.log'])
  })

  it('combines with maxFiles, applying whichever window prunes more', () => {
    const handler = new DailyFileHandler(root, 'app', 'debug', { days: 30, maxFiles: 1 })
    handler.handle(makeRecord({ time: day('2026-06-07') }))
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    expect(readdirSync(root)).toEqual(['app-2026-06-08.log'])
  })

  it('does not prune when days is unset', () => {
    const handler = new DailyFileHandler(root, 'app')
    handler.handle(makeRecord({ time: day('2020-01-01') }))
    handler.handle(makeRecord({ time: day('2026-06-08') }))
    expect(readdirSync(root)).toHaveLength(2)
  })
})
