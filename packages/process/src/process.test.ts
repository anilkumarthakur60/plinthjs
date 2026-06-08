/**
 * Real-process tests for `@mason/process`. Every spawned process uses the Node binary
 * (`process.execPath`) with a tiny inline `-e` script, so the tests are deterministic and
 * cross-platform — no reliance on shell builtins like `echo`/`cat`. All async work is awaited.
 */

import process from 'node:process'

import { describe, expect, it } from 'vitest'

import { Process } from './factory'
import { PendingProcess, ProcessFailedError, ProcessResult } from './process'

const node = process.execPath

describe('PendingProcess.run', () => {
  it('runs a command, capturing stdout and a zero exit code', async () => {
    const result = await Process.run([node, '-e', 'process.stdout.write("hello")'])

    expect(result).toBeInstanceOf(ProcessResult)
    expect(result.successful()).toBe(true)
    expect(result.failed()).toBe(false)
    expect(result.exitCode()).toBe(0)
    expect(result.output()).toBe('hello')
    expect(result.seeInOutput('ell')).toBe(true)
  })

  it('captures stderr separately from stdout', async () => {
    const result = await Process.run([node, '-e', 'process.stderr.write("oops")'])

    expect(result.errorOutput()).toBe('oops')
    expect(result.output()).toBe('')
    expect(result.seeInErrorOutput('oops')).toBe(true)
  })

  it('reflects a non-zero exit as a failure and throws via throw()', async () => {
    const result = await Process.run([node, '-e', 'process.exit(3)'])

    expect(result.successful()).toBe(false)
    expect(result.failed()).toBe(true)
    expect(result.exitCode()).toBe(3)
    expect(() => result.throw()).toThrow(ProcessFailedError)
  })

  it('throw() returns this on success and throwIf() honours its condition', async () => {
    const ok = await Process.run([node, '-e', 'process.exit(0)'])
    expect(ok.throw()).toBe(ok)
    expect(ok.throwIf(true)).toBe(ok)

    const bad = await Process.run([node, '-e', 'process.exit(1)'])
    expect(bad.throwIf(false)).toBe(bad)
    expect(() => bad.throwIf(true)).toThrow(ProcessFailedError)
  })

  it('carries the failed result on the thrown error', async () => {
    const result = await Process.run([node, '-e', 'process.stderr.write("boom");process.exit(2)'])

    let caught: unknown
    try {
      result.throw()
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(ProcessFailedError)
    expect((caught as ProcessFailedError).result.exitCode()).toBe(2)
    expect((caught as ProcessFailedError).result.errorOutput()).toContain('boom')
  })

  it('feeds stdin via input()', async () => {
    const script =
      'let d="";process.stdin.on("data",c=>d+=c);process.stdin.on("end",()=>process.stdout.write(d.toUpperCase()))'
    const result = await Process.input('abc').run([node, '-e', script])

    expect(result.successful()).toBe(true)
    expect(result.output()).toBe('ABC')
  })

  it('passes environment variables through env()', async () => {
    const result = await Process.env({ MASON_GREETING: 'hi-there' }).run([
      node,
      '-e',
      'process.stdout.write(process.env.MASON_GREETING ?? "missing")',
    ])

    expect(result.exitCode()).toBe(0)
    expect(result.output()).toBe('hi-there')
  })

  it('runs in the directory set by path()', async () => {
    const result = await Process.path(process.cwd()).run([
      node,
      '-e',
      'process.stdout.write(process.cwd())',
    ])

    expect(result.successful()).toBe(true)
    expect(result.output()).toBe(process.cwd())
  })

  it('kills a process that exceeds its timeout, surfacing a failure', async () => {
    const result = await new PendingProcess()
      .timeout(1)
      .run([node, '-e', 'setTimeout(() => {}, 10000)'])

    expect(result.successful()).toBe(false)
    expect(result.exitCode()).toBeNull()
    expect(result.seeInErrorOutput('timeout')).toBe(true)
  }, 10_000)

  it('runs a string command through a shell (shell features like quoting work)', async () => {
    // A string command is handled by the shell, so the executable path is quoted here; an array
    // command would instead be passed straight as argv with no shell. This proves the distinction.
    const result = await Process.run(`"${node}" -e "process.stdout.write(String(1+1))"`)

    expect(result.successful()).toBe(true)
    expect(result.output()).toBe('2')
  })
})

describe('PendingProcess.start / InvokedProcess', () => {
  it('starts a process and resolves a result via wait()', async () => {
    const invoked = Process.start([node, '-e', 'process.stdout.write("streamed")'])

    expect(typeof invoked.pid()).toBe('number')

    const result = await invoked.wait()
    expect(result.successful()).toBe(true)
    expect(result.output()).toBe('streamed')
    expect(invoked.running()).toBe(false)
  })

  it('streams output to the onOutput handler', async () => {
    const chunks: [string, string][] = []
    const invoked = Process.start([node, '-e', 'process.stdout.write("abc")'], (type, chunk) => {
      chunks.push([type, chunk])
    })
    await invoked.wait()

    expect(chunks.length).toBeGreaterThan(0)
    expect(chunks.map(([, c]) => c).join('')).toBe('abc')
    expect(chunks.every(([type]) => type === 'stdout')).toBe(true)
  })

  it('accumulates latestOutput while running and after completion', async () => {
    const invoked = Process.start([node, '-e', 'process.stdout.write("done")'])
    const result = await invoked.wait()

    expect(invoked.latestOutput()).toBe('done')
    expect(invoked.latestErrorOutput()).toBe('')
    expect(result.output()).toBe(invoked.latestOutput())
  })

  it('stop() terminates a long-running process and resolves a result', async () => {
    const invoked = new PendingProcess()
      .forever()
      .start([node, '-e', 'setInterval(() => {}, 1000)'])

    expect(invoked.running()).toBe(true)
    const result = await invoked.stop()

    expect(invoked.running()).toBe(false)
    expect(result).toBeInstanceOf(ProcessResult)
    expect(result.successful()).toBe(false)
  }, 10_000)
})

describe('Process.pool', () => {
  it('runs several processes concurrently and indexes their results', async () => {
    const results = await Process.pool((pool) => {
      pool.command([node, '-e', 'process.stdout.write("one")'])
      pool.command([node, '-e', 'process.stdout.write("two")'])
      pool.command([node, '-e', 'process.exit(5)'])
    })

    expect(results.length).toBe(3)
    expect(results.get(0)?.output()).toBe('one')
    expect(results.get(1)?.output()).toBe('two')
    expect(results.get(2)?.exitCode()).toBe(5)
  })

  it('reports successful() only when every pooled process succeeds', async () => {
    const allOk = await Process.pool((pool) => {
      pool.command([node, '-e', 'process.exit(0)'])
      pool.command([node, '-e', 'process.exit(0)'])
    })
    expect(allOk.successful()).toBe(true)
    expect(allOk.failed()).toBe(false)

    const oneBad = await Process.pool((pool) => {
      pool.command([node, '-e', 'process.exit(0)'])
      pool.command([node, '-e', 'process.exit(1)'])
    })
    expect(oneBad.successful()).toBe(false)
    expect(oneBad.failed()).toBe(true)
    expect([...oneBad].length).toBe(2)
  })
})

describe('PendingProcess.resolve', () => {
  it('throws when run without a command', () => {
    expect(() => new PendingProcess().resolve()).toThrow('No command')
  })
})
