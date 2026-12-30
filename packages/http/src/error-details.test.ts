import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { describeError } from './error-details'
import { errorPrinter } from './error-printer'
import { ExceptionHandler, HttpException } from './exceptions'
import { Request } from './request'

let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'plinth-error-'))
  writeFileSync(
    path.join(root, 'posts.ts'),
    ['one', 'two', 'three', 'throw new Error("<b>")', 'five', 'six', 'seven'].join('\n'),
  )
  writeFileSync(path.join(root, 'secrets.txt'), 'top secret')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** An error whose stack holds `frames`. */
function errorAt(message: string, ...frames: string[]): Error {
  const error = new Error(message)
  error.stack = [`Error: ${message}`, ...frames.map((frame) => `    at ${frame}`)].join('\n')
  return error
}

const inPosts = (): string => `store (${root}/posts.ts:4:7)`

/** What the printer writes for `error`. */
function print(error: unknown, color = false): string {
  const printed: string[] = []
  errorPrinter({ root, color, write: (text) => printed.push(text) })(error)
  return printed.join('')
}

const post = (accept: string): Request =>
  new Request({
    method: 'POST',
    url: '/posts?draft=1',
    headers: { accept, cookie: 'id=1', 'content-type': 'application/json', 'x-trace': 'abc' },
    body: JSON.stringify({
      title: '<script>alert(1)</script>',
      password: 'hunter2',
      pin: '1234',
      owner: { apiToken: 'tok', name: 'Ada' },
    }),
  })

const page = (debug: boolean, error: unknown, accept = 'text/html'): string =>
  new ExceptionHandler(debug).render(post(accept), error).body ?? ''

describe('describeError', () => {
  it('finds the first line inside the application, and its code', () => {
    const details = describeError(
      errorAt(
        'broken',
        `query (${root}/node_modules/db/index.js:1:1)`,
        inPosts(),
        `file://${root}/server.ts:9:3`,
        'node:internal/process/task_queues:104:5',
      ),
      root,
    )
    expect(details.frames.map(({ line, inApp }) => [line, inApp])).toEqual([
      [1, false],
      [4, true],
      [9, true],
    ])
    expect(details.origin).toMatchObject({ name: 'store', line: 4, column: 7 })
    expect(details.source?.start).toBe(1)
    expect(details.source?.lines[3]).toBe('throw new Error("<b>")')
  })

  it('does not take a frame from the message', () => {
    const details = describeError(
      errorAt(`No user\n    at x (${root}/secrets.txt:1:1)`, inPosts()),
      root,
    )
    expect(details.frames).toHaveLength(1)
    expect(details.origin?.name).toBe('store')
  })

  it('reads only source files inside the application', () => {
    expect(describeError(errorAt('a', `x (${root}/secrets.txt:1:1)`), root).source).toBeUndefined()
    expect(describeError(errorAt('a', inPosts()), path.join(root, 'app')).source).toBeUndefined()
    expect(describeError(errorAt('a', `x (${root}/gone.ts:1:1)`), root).source).toBeUndefined()
  })

  it('follows the cause, and accepts anything that can be thrown', () => {
    const error = new Error('outer', { cause: { code: 7 } })
    expect(describeError(error, root).cause).toMatchObject({ message: '{ code: 7 }', frames: [] })
    expect(describeError('text', root).message).toBe('text')
    expect(describeError(undefined, root).message).toBe('undefined')
    const loop = new Error('loop')
    loop.cause = loop
    expect(describeError(loop, root).message).toBe('loop')
  })
})

describe('errorPrinter', () => {
  it('prints the message, the place and the code', () => {
    const text = print(errorAt('It broke', inPosts(), `run (${root}/server.ts:9:3)`))
    expect(text).toContain('  Error: It broke\n  posts.ts:4:7\n')
    expect(text).toContain('  > 4 | throw new Error("<b>")')
    expect(text).toContain('    3 | three')
    expect(text).toContain('    at run (server.ts:9:3)')
    expect(text).not.toContain('one')
    expect(print(errorAt('It broke', inPosts()), true)).toContain('\u001B[31mError\u001B[0m')
  })

  it('prints causes, and escapes control characters', () => {
    const text = print(new Error('outer', { cause: errorAt('inner \u001B[2J', inPosts()) }))
    expect(text).toContain('Caused by Error: inner %1B[2J')
  })
})

describe('the debug page', () => {
  it('shows the error and the request, escaped and without secrets', () => {
    const handler = new ExceptionHandler(true).dontFlash(['pin'])
    const { status, body } = handler.render(post('text/html'), new TypeError('No <title>'))
    expect(status).toBe(500)
    expect(body).toContain('<h1>No &lt;title&gt;</h1>')
    expect(body).toContain('error-details.test.ts')
    expect(body).toContain('aria-current="true"')
    expect(body).toContain('&lt;script&gt;alert(1)')
    expect(body).not.toContain('<script')
    expect(body).toContain('abc')
    expect(body).toContain('Ada')
    for (const secret of ['hunter2', '1234', 'tok&quot;', 'id=1']) {
      expect(body).not.toContain(secret)
    }
  })

  it('is only for unexpected errors while debugging', () => {
    expect(page(false, new Error('private detail'))).not.toContain('private detail')
    expect(page(true, new HttpException(404))).not.toContain('Your code')
    expect(page(true, new HttpException(503))).not.toContain('Your code')
    expect(page(true, new HttpException(500, 'No session'))).toContain('Your code')
    expect(page(true, new Error('x'), 'application/json')).toContain('"exception"')
  })
})
