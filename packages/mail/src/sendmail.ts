/**
 * `SendmailTransport` - hands the message to a local `sendmail`-compatible program (Postfix,
 * Exim, msmtp, ...) over its standard input. Recipients are passed as arguments, not read from the
 * headers, so bcc recipients are delivered without appearing in the message.
 */

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { assertEmail, buildMime } from './mime'

import type { EmailMessage } from './mailable'
import type { SentMessage, Transport } from './transport'

/** Options for a {@link SendmailTransport}. */
export interface SendmailOptions {
  /** The program to run. Defaults to `/usr/sbin/sendmail`. */
  path?: string
  /** Extra arguments placed before the recipients. Defaults to `['-i']` (a lone `.` does not end the message). */
  args?: string[]
  /** Milliseconds to wait for the program to finish. Defaults to `30000`. */
  timeout?: number
}

/** The program failed or could not be started. */
export class SendmailError extends Error {
  /** The exit code, or `null` when it never ran or was killed. */
  readonly code: number | null
  constructor(message: string, code: number | null) {
    super(message)
    this.name = 'SendmailError'
    this.code = code
  }
}

/** Ignore a write error on stdin: the program exiting early is reported through its exit code. */
function ignore(): void {
  // nothing to do
}

export class SendmailTransport implements Transport {
  private readonly path: string
  private readonly args: string[]
  private readonly timeout: number

  constructor(options: SendmailOptions = {}) {
    this.path = options.path ?? '/usr/sbin/sendmail'
    this.args = options.args ?? ['-i']
    this.timeout = options.timeout ?? 30_000
  }

  async send(message: EmailMessage): Promise<SentMessage> {
    if (message.from === null) throw new Error('A message needs a "from" address to be sent.')
    const recipients = [...message.to, ...message.cc, ...message.bcc].map((a) => a.email)
    for (const email of [message.from.email, ...recipients]) assertEmail(email)
    const { raw, messageId } = await buildMime(message, {
      now: new Date(),
      messageId: randomUUID(),
      boundary: () => `plinth-${randomUUID()}`,
      readFile: (path) => readFile(path),
    })
    await new Promise<void>((resolve, reject) => {
      // Arguments, never a shell: nothing in the message can become a command.
      const child = spawn(
        this.path,
        [...this.args, '-f', message.from?.email ?? '', '--', ...recipients],
        {
          stdio: ['pipe', 'ignore', 'pipe'],
        },
      )
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill()
        reject(
          new SendmailError(`${this.path} did not finish within ${String(this.timeout)}ms.`, null),
        )
      }, this.timeout)
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-500)
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        reject(new SendmailError(`Could not run ${this.path}: ${error.message}`, null))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else
          reject(
            new SendmailError(
              `${this.path} exited with ${String(code)}${stderr === '' ? '' : `: ${stderr.trim()}`}`,
              code,
            ),
          )
      })
      child.stdin.on('error', ignore)
      child.stdin.end(raw.replaceAll('\r\n', '\n'))
    })
    return { id: messageId, message }
  }
}
