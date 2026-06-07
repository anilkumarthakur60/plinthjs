import { describe, expect, it } from 'vitest'

import { ArrayHandler, ConsoleHandler, JsonFormatter, LineFormatter, StackHandler } from './handler'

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

describe('ArrayHandler', () => {
  it('captures handled records in order', () => {
    const handler = new ArrayHandler()
    handler.handle(makeRecord({ message: 'one' }))
    handler.handle(makeRecord({ message: 'two' }))
    expect(handler.records.map((r) => r.message)).toEqual(['one', 'two'])
  })

  it('defaults its threshold to debug (handles everything)', () => {
    const handler = new ArrayHandler()
    expect(handler.level).toBe('debug')
    expect(handler.isHandling('debug')).toBe(true)
    expect(handler.isHandling('emergency')).toBe(true)
  })

  it('clear() empties the capture buffer', () => {
    const handler = new ArrayHandler()
    handler.handle(makeRecord())
    expect(handler.records).toHaveLength(1)
    handler.clear()
    expect(handler.records).toHaveLength(0)
  })
})

describe('handler level filtering', () => {
  it('ignores records below its threshold', () => {
    const handler = new ArrayHandler('warning')
    handler.handle(makeRecord({ level: 'debug' }))
    handler.handle(makeRecord({ level: 'info' }))
    handler.handle(makeRecord({ level: 'notice' }))
    expect(handler.records).toHaveLength(0)
  })

  it('handles records at or above its threshold', () => {
    const handler = new ArrayHandler('warning')
    handler.handle(makeRecord({ level: 'warning' }))
    handler.handle(makeRecord({ level: 'error' }))
    handler.handle(makeRecord({ level: 'emergency' }))
    expect(handler.records.map((r) => r.level)).toEqual(['warning', 'error', 'emergency'])
  })

  it('isHandling matches the handle() decision', () => {
    const handler = new ArrayHandler('error')
    expect(handler.isHandling('warning')).toBe(false)
    expect(handler.isHandling('error')).toBe(true)
    expect(handler.isHandling('critical')).toBe(true)
  })
})

describe('LineFormatter', () => {
  const formatter = new LineFormatter()

  it('renders [time] channel.LEVEL: message with no context', () => {
    const line = formatter.format(makeRecord({ level: 'info', channel: 'app', message: 'boot' }))
    expect(line).toBe('[1970-01-01T00:00:00.000Z] app.INFO: boot')
  })

  it('appends JSON context when present', () => {
    const line = formatter.format(
      makeRecord({ level: 'error', channel: 'app', message: 'fail', context: { code: 42 } }),
    )
    expect(line).toBe('[1970-01-01T00:00:00.000Z] app.ERROR: fail {"code":42}')
  })

  it('omits the context segment when context is empty', () => {
    const line = formatter.format(makeRecord({ context: {} }))
    expect(line.endsWith('hello')).toBe(true)
  })

  it('renders the timestamp from the record time deterministically', () => {
    const line = formatter.format(makeRecord({ time: 1_700_000_000_000 }))
    expect(line).toContain('2023-11-14T22:13:20.000Z')
  })
})

describe('ConsoleHandler', () => {
  it('writes a formatted line to the injected sink', () => {
    const lines: string[] = []
    const handler = new ConsoleHandler('debug', { sink: (line) => lines.push(line) })
    handler.handle(makeRecord({ level: 'info', channel: 'app', message: 'up', time: 0 }))
    expect(lines).toEqual(['[1970-01-01T00:00:00.000Z] app.INFO: up'])
  })

  it('respects its level threshold before writing', () => {
    const lines: string[] = []
    const handler = new ConsoleHandler('error', { sink: (line) => lines.push(line) })
    handler.handle(makeRecord({ level: 'info' }))
    expect(lines).toHaveLength(0)
    handler.handle(makeRecord({ level: 'error', message: 'boom' }))
    expect(lines).toHaveLength(1)
    expect(lines[0]!).toContain('boom')
  })

  it('uses a custom formatter when injected', () => {
    const lines: string[] = []
    const handler = new ConsoleHandler('debug', {
      sink: (line) => lines.push(line),
      formatter: { format: (record) => `${record.level}|${record.message}` },
    })
    handler.handle(makeRecord({ level: 'warning', message: 'careful' }))
    expect(lines).toEqual(['warning|careful'])
  })
})

describe('JsonFormatter', () => {
  const formatter = new JsonFormatter()

  it('serialises a record to a single-line JSON object', () => {
    const line = formatter.format(
      makeRecord({
        level: 'error',
        channel: 'app',
        message: 'boom',
        context: { code: 42 },
        time: 0,
      }),
    )
    expect(line).not.toContain('\n')
    expect(JSON.parse(line)).toEqual({
      level: 'error',
      message: 'boom',
      context: { code: 42 },
      channel: 'app',
      datetime: '1970-01-01T00:00:00.000Z',
    })
  })

  it('includes an empty context object when there is none', () => {
    const parsed = JSON.parse(formatter.format(makeRecord({ context: {} }))) as {
      context: Record<string, unknown>
    }
    expect(parsed.context).toEqual({})
  })

  it('renders the datetime from the record time deterministically', () => {
    const parsed = JSON.parse(formatter.format(makeRecord({ time: 1_700_000_000_000 }))) as {
      datetime: string
    }
    expect(parsed.datetime).toBe('2023-11-14T22:13:20.000Z')
  })
})

describe('StackHandler', () => {
  it('fans each record out to every underlying handler in order', () => {
    const a = new ArrayHandler()
    const b = new ArrayHandler()
    const stack = new StackHandler([a, b])
    stack.handle(makeRecord({ message: 'one' }))
    stack.handle(makeRecord({ message: 'two' }))
    expect(a.records.map((r) => r.message)).toEqual(['one', 'two'])
    expect(b.records.map((r) => r.message)).toEqual(['one', 'two'])
  })

  it('lets each child apply its own threshold', () => {
    const everything = new ArrayHandler('debug')
    const errorsOnly = new ArrayHandler('error')
    const stack = new StackHandler([everything, errorsOnly])
    stack.handle(makeRecord({ level: 'info', message: 'quiet' }))
    stack.handle(makeRecord({ level: 'error', message: 'loud' }))
    expect(everything.records.map((r) => r.message)).toEqual(['quiet', 'loud'])
    expect(errorsOnly.records.map((r) => r.message)).toEqual(['loud'])
  })

  it('handles everything itself (threshold defaults to debug)', () => {
    const stack = new StackHandler([])
    expect(stack.level).toBe('debug')
    expect(stack.isHandling('debug')).toBe(true)
    expect(stack.isHandling('emergency')).toBe(true)
  })

  it('pushHandler adds a child that sees later records', () => {
    const first = new ArrayHandler()
    const stack = new StackHandler([first])
    stack.handle(makeRecord({ message: 'before' }))
    const second = new ArrayHandler()
    stack.pushHandler(second)
    stack.handle(makeRecord({ message: 'after' }))
    expect(first.records.map((r) => r.message)).toEqual(['before', 'after'])
    expect(second.records.map((r) => r.message)).toEqual(['after'])
  })

  it('copies the handler list so later mutation of the source does not leak in', () => {
    const source = [new ArrayHandler()]
    const stack = new StackHandler(source)
    source.push(new ArrayHandler())
    expect(stack.getHandlers()).toHaveLength(1)
  })

  it('getHandlers returns a snapshot copy', () => {
    const child = new ArrayHandler()
    const stack = new StackHandler([child])
    const snapshot = stack.getHandlers()
    expect(snapshot).toEqual([child])
    snapshot.push(new ArrayHandler())
    expect(stack.getHandlers()).toHaveLength(1)
  })
})
