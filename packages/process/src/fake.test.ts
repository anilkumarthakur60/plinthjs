/**
 * Tests for the `@plinthjs/process` fake. Once `Process.fake()` is installed, no OS process is spawned —
 * `run`/`start` return stubbed results — so these tests are fast and deterministic. Each test clears
 * the fake afterwards so the real runner is restored for other suites.
 */

import { afterEach, describe, expect, it } from 'vitest'

import { Process } from './factory'
import { clearFake, ProcessFake } from './fake'

afterEach(() => {
  clearFake()
})

describe('Process.fake stubbing', () => {
  it('returns a stubbed result for an exactly-matching command without spawning', async () => {
    Process.fake({ 'git status': { output: 'nothing to commit', exitCode: 0 } })

    const result = await Process.run('git status')

    expect(result.output()).toBe('nothing to commit')
    expect(result.exitCode()).toBe(0)
    expect(result.successful()).toBe(true)
  })

  it('matches a command against a * wildcard pattern', async () => {
    Process.fake({ 'git *': { output: 'matched', exitCode: 0 } })

    const result = await Process.run('git push origin main')

    expect(result.output()).toBe('matched')
    expect(result.successful()).toBe(true)
  })

  it('returns an empty successful result when nothing matches', async () => {
    Process.fake({ 'npm install': { output: 'installed' } })

    const result = await Process.run('ls -la')

    expect(result.output()).toBe('')
    expect(result.exitCode()).toBe(0)
    expect(result.successful()).toBe(true)
  })

  it('supports a stubbed non-zero exit and error output', async () => {
    Process.fake({ 'deploy *': { errorOutput: 'permission denied', exitCode: 13 } })

    const result = await Process.run('deploy production')

    expect(result.failed()).toBe(true)
    expect(result.exitCode()).toBe(13)
    expect(result.errorOutput()).toBe('permission denied')
  })

  it('accepts a factory that builds a result from the command line', async () => {
    Process.fake({ '*': (command) => Process.fakeResult({ output: `ran: ${command}` }) })

    const result = await Process.run('whoami')

    expect(result.output()).toBe('ran: whoami')
  })

  it('matches an argv-array command by its joined command line', async () => {
    Process.fake({ 'node -v': { output: 'v20.0.0' } })

    const result = await Process.run(['node', '-v'])

    expect(result.output()).toBe('v20.0.0')
  })

  it('streams stubbed output to start() + wait()', async () => {
    Process.fake({ 'long-task': { output: 'progress' } })

    const chunks: string[] = []
    const invoked = Process.start('long-task', (_type, chunk) => {
      chunks.push(chunk)
    })
    const result = await invoked.wait()

    expect(result.output()).toBe('progress')
    expect(chunks.join('')).toBe('progress')
    expect(invoked.running()).toBe(false)
  })
})

describe('Process.fake assertions', () => {
  it('assertRan passes for a matched command and throws otherwise', async () => {
    const fake = Process.fake()
    await Process.run('git status')

    expect(() => {
      fake.assertRan('git status')
    }).not.toThrow()
    expect(() => {
      fake.assertRan('git *')
    }).not.toThrow()
    expect(() => {
      fake.assertRan('npm install')
    }).toThrow(/to have been run/)
  })

  it('assertRan accepts a predicate', async () => {
    const fake = Process.fake()
    await Process.run('docker build .')

    expect(() => {
      fake.assertRan((command) => command.startsWith('docker'))
    }).not.toThrow()
    expect(() => {
      fake.assertRan((command) => command.includes('kubectl'))
    }).toThrow(/predicate/)
  })

  it('assertRanTimes checks the exact run count', async () => {
    const fake = Process.fake()
    await Process.run('echo a')
    await Process.run('echo b')

    expect(() => {
      fake.assertRanTimes('echo *', 2)
    }).not.toThrow()
    expect(() => {
      fake.assertRanTimes('echo *', 1)
    }).toThrow(/2 time\(s\)/)
  })

  it('assertNotRan passes when absent and throws when present', async () => {
    const fake = Process.fake()
    await Process.run('git status')

    expect(() => {
      fake.assertNotRan('rm -rf /')
    }).not.toThrow()
    expect(() => {
      fake.assertNotRan('git status')
    }).toThrow(/not to have been run/)
  })

  it('assertNothingRan passes on a clean fake and throws after a run', async () => {
    const fake = Process.fake()

    expect(() => {
      fake.assertNothingRan()
    }).not.toThrow()

    await Process.run('git status')
    expect(() => {
      fake.assertNothingRan()
    }).toThrow(/Expected no processes/)
  })

  it('records every invocation in order', async () => {
    const fake = Process.fake()
    await Process.run('first')
    await Process.run(['second', 'arg'])

    expect(fake.recorded.length).toBe(2)
    expect(fake.recorded[0]?.command).toBe('first')
    expect(fake.recorded[1]?.command).toBe('second arg')
  })
})

describe('Process.fakeResult', () => {
  it('fills defaults for omitted fields', () => {
    const empty = Process.fakeResult()
    expect(empty.output).toBe('')
    expect(empty.errorOutput).toBe('')
    expect(empty.exitCode).toBe(0)
  })

  it('preserves provided fields', () => {
    const built = Process.fakeResult({ output: 'x', exitCode: 7 })
    expect(built.output).toBe('x')
    expect(built.exitCode).toBe(7)
    expect(built.errorOutput).toBe('')
  })

  it('exposes the installed fake as a ProcessFake', () => {
    const fake = Process.fake()
    expect(fake).toBeInstanceOf(ProcessFake)
  })
})

describe('Process.fake preventStrayProcesses', () => {
  it('throws for a command matching no stub instead of returning an empty success', () => {
    const fake = Process.fake({ 'git *': { output: 'ok' } }).preventStrayProcesses()

    expect(() => Process.start('rm -rf /tmp/anything')).toThrow(/without a matching fake/)
    fake.assertNotRan('rm *')
  })

  it('still serves stubbed commands normally', async () => {
    const fake = Process.fake({ 'git status': { output: 'clean' } }).preventStrayProcesses()

    const result = await Process.run('git status')
    expect(result.output()).toBe('clean')
    fake.assertRan('git status')
  })

  it('does not record the stray attempt', () => {
    const fake = Process.fake().preventStrayProcesses()

    expect(() => Process.start('ls -la')).toThrow(/without a matching fake/)
    fake.assertNothingRan()
  })

  it('without prevention, an unmatched command still gets the empty-success fallback', async () => {
    Process.fake({ 'npm *': { output: 'n' } })

    const result = await Process.run('ls -la')
    expect(result.successful()).toBe(true)
    expect(result.output()).toBe('')
  })
})
