/* eslint-disable unicorn/no-await-expression-member */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { SendmailError, SendmailTransport } from './sendmail'

import type { EmailMessage } from './mailable'

const msg: EmailMessage = {
  from: { email: 'from@example.com', name: 'Me' },
  to: [{ email: 'to@example.com' }],
  cc: [],
  bcc: [{ email: 'secret@example.com' }],
  replyTo: [],
  subject: 'Hi',
  text: 'Body line\n.\nafter dot',
  html: null,
  attachments: [],
}

let dir: string
let program: string
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'plinth-sendmail-'))
  program = path.join(dir, 'fake-sendmail')
  // Records its arguments and standard input, like a real MTA would receive them.
  await writeFile(
    program,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\ncat > "${dir}/stdin"\n[ -f "${dir}/fail" ] && { echo "mailbox unavailable" >&2; exit 75; }\nexit 0\n`,
  )
  await chmod(program, 0o755)
})
afterAll(() => rm(dir, { recursive: true, force: true }))

describe('SendmailTransport', () => {
  it('passes recipients as arguments (bcc included) and the message on stdin without bcc in it', async () => {
    const sent = await new SendmailTransport({ path: program }).send(msg)
    expect(sent.id).toMatch(/@example\.com>$/)
    expect((await readFile(`${dir}/args`, 'utf8')).trim().split('\n')).toEqual([
      '-i',
      '-f',
      'from@example.com',
      '--',
      'to@example.com',
      'secret@example.com',
    ])
    const stdin = await readFile(`${dir}/stdin`, 'utf8')
    expect(stdin).toContain('Subject: Hi')
    expect(stdin).toContain('To: to@example.com')
    expect(stdin).not.toContain('secret@example.com')
    expect(stdin).not.toContain('\r')
  })

  it('reports a non-zero exit with its code and stderr', async () => {
    await writeFile(`${dir}/fail`, '')
    const error = await new SendmailTransport({ path: program })
      .send(msg)
      .catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(SendmailError)
    expect(error).toMatchObject({ code: 75 })
    expect((error as Error).message).toContain('mailbox unavailable')
    await rm(`${dir}/fail`)
  })

  it('reports a missing program and refuses an invalid address before running anything', async () => {
    await expect(
      new SendmailTransport({ path: '/nonexistent/sendmail' }).send(msg),
    ).rejects.toMatchObject({ code: null })
    await expect(
      new SendmailTransport({ path: program }).send({
        ...msg,
        to: [{ email: 'a@b.c\nBcc: x@y.z' }],
      }),
    ).rejects.toThrow()
  })

  it('cannot be made to run a command through a recipient', async () => {
    await new SendmailTransport({ path: program }).send({
      ...msg,
      to: [{ email: '-oQ/tmp/x@example.com' }],
    })
    const args = (await readFile(`${dir}/args`, 'utf8')).trim().split('\n')
    expect(args.indexOf('-oQ/tmp/x@example.com')).toBeGreaterThan(args.indexOf('--')) // after `--`, so it is an address, never an option
    expect(args.indexOf('--')).toBeGreaterThan(-1)
  })
})
