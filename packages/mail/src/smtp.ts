/**
 * `SmtpTransport` - delivers a message over SMTP using only `node:net` and `node:tls` (no
 * dependency). One connection per message: connect, `EHLO`, optional `STARTTLS`, `AUTH`, then
 * `MAIL FROM` / `RCPT TO` / `DATA` and `QUIT`.
 *
 * Security defaults: `tls` mode *requires* STARTTLS (it never falls back to plain text), certificates
 * are verified, and credentials are refused over an unencrypted connection to anything but loopback
 * unless `allowInsecureAuth` is set. Header and address values are checked for injection by the MIME
 * builder before anything is written to the socket.
 */

import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import tls from 'node:tls'

import { assertEmail, buildMime, dotStuff } from './mime'

import type { EmailMessage } from './mailable'
import type { MimeEnvironment } from './mime'
import type { SentMessage, Transport } from './transport'

/** How the connection is secured. */
export type SmtpEncryption = 'tls' | 'ssl' | 'none'

/** Options for {@link SmtpTransport}. */
export interface SmtpOptions {
  /** The SMTP server host, e.g. `smtp.gmail.com`. */
  host: string
  /** The port. Defaults to `465` for `ssl` and `587` otherwise. */
  port?: number
  /**
   * `tls` (default): connect in plain text, then upgrade with STARTTLS (port 587); fails if the
   * server does not offer it. `ssl`: implicit TLS from the first byte (port 465). `none`: no
   * encryption - for a local mail catcher only.
   */
  encryption?: SmtpEncryption
  /** The login. Leave unset for servers that need none (a local catcher). */
  username?: string
  /** The password (for Gmail, an app password). */
  password?: string
  /**
   * Sign in with an OAuth access token instead of a password: the token, or a function that gets a
   * valid one, such as {@link oauthToken}. Needs `username`, the address of the mailbox.
   */
  accessToken?: string | (() => string | Promise<string>)
  /** The name announced in `EHLO`. Defaults to the machine's host name. */
  hostname?: string
  /** Milliseconds allowed for connecting, and for the server to answer each command. Default 20000. */
  timeout?: number
  /** Send credentials even over an unencrypted, non-loopback connection. Off by default. */
  allowInsecureAuth?: boolean
  /** Extra `tls.connect` options (e.g. a private CA, or `rejectUnauthorized: false` for a dev server). */
  tls?: tls.ConnectionOptions
  /** Inject the clock, random ids and file reads (defaults to the real ones). For tests. */
  environment?: Partial<MimeEnvironment>
}

/** An SMTP failure: the server's reply code and text, when there was one. */
export class SmtpError extends Error {
  /** The reply code (e.g. `550`), or `null` for a connection / protocol failure. */
  readonly code: number | null
  /** `true` for a 4xx reply (try again later) or a dropped connection; `false` for a permanent failure. */
  readonly transient: boolean

  constructor(message: string, code: number | null = null) {
    super(message)
    this.name = 'SmtpError'
    this.code = code
    this.transient = code === null || (code >= 400 && code < 500)
  }
}

interface Reply {
  code: number
  lines: string[]
}

const CRLF = '\r\n'

/** Whether `host` is the local machine (where sending a password in the clear leaves the box not). */
function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.')
}

/** One SMTP conversation over a socket that can be upgraded to TLS part-way through. */
class Session {
  private socket: net.Socket
  private buffer = ''
  private readonly replies: Reply[] = []
  private pending: Reply['lines'] = []
  private waiter: {
    resolve: (reply: Reply) => void
    reject: (error: Error) => void
    timer: NodeJS.Timeout
  } | null = null
  private failure: Error | null = null

  constructor(
    socket: net.Socket,
    private readonly timeout: number,
  ) {
    this.socket = socket
    this.attach(socket)
  }

  private attach(socket: net.Socket): void {
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      this.buffer += chunk
      this.parse()
    })
    socket.on('error', (error: Error) => {
      this.fail(new SmtpError(`SMTP connection error: ${error.message}`))
    })
    socket.on('close', () => {
      this.fail(new SmtpError('SMTP connection closed unexpectedly.'))
    })
  }

  private fail(error: Error): void {
    this.failure ??= error
    if (this.waiter !== null) {
      const { reject, timer } = this.waiter
      clearTimeout(timer)
      this.waiter = null
      reject(this.failure)
    }
  }

  /** Split the buffer into complete reply lines; a `NNN-` line continues, `NNN ` ends a reply. */
  private parse(): void {
    let index: number
    while ((index = this.buffer.indexOf(CRLF)) !== -1) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + CRLF.length)
      const match = /^(\d{3})([ -])?(.*)$/.exec(line)
      if (match === null) {
        this.fail(new SmtpError(`Unexpected SMTP response: ${line.slice(0, 80)}`))
        continue
      }
      this.pending.push(match[3] ?? '')
      if (match[2] !== '-') {
        this.deliver({ code: Number(match[1]), lines: this.pending })
        this.pending = []
      }
    }
  }

  private deliver(reply: Reply): void {
    if (this.waiter === null) {
      this.replies.push(reply)
      return
    }
    const { resolve, timer } = this.waiter
    clearTimeout(timer)
    this.waiter = null
    resolve(reply)
  }

  /** The next complete reply from the server. */
  read(): Promise<Reply> {
    const queued = this.replies.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    if (this.failure !== null) return Promise.reject(this.failure)
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new SmtpError(`SMTP server did not answer within ${String(this.timeout)}ms.`))
        this.socket.destroy()
      }, this.timeout)
      this.waiter = { resolve, reject, timer }
    })
  }

  write(data: string): void {
    this.socket.write(data)
  }

  /** Send `command`, read the reply, and require one of `expected` codes. */
  async command(command: string, expected: readonly number[], redact = false): Promise<Reply> {
    this.write(`${command}${CRLF}`)
    return this.expect(await this.read(), expected, redact ? '[credentials]' : command)
  }

  expect(reply: Reply, expected: readonly number[], context: string): Reply {
    if (expected.includes(reply.code)) return reply
    throw new SmtpError(
      `SMTP ${context.split(' ')[0] ?? ''} failed: ${String(reply.code)} ${reply.lines.join(' ')}`,
      reply.code,
    )
  }

  /** Replace the socket with its TLS-wrapped version (after a `220` to `STARTTLS`). */
  upgrade(host: string, options: tls.ConnectionOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.removeAllListeners('data')
      this.socket.removeAllListeners('close')
      this.socket.removeAllListeners('error')
      const secure = tls.connect({
        ...options,
        socket: this.socket,
        servername: net.isIP(host) === 0 ? host : '',
      })
      this.attach(secure)
      secure.once('secureConnect', () => {
        this.socket = secure
        resolve()
      })
      secure.once('error', (error: Error) => {
        reject(new SmtpError(`TLS handshake failed: ${error.message}`))
      })
    })
  }

  close(): void {
    this.socket.destroy()
  }
}

/** Swallow a best-effort failure (the QUIT after the message was already accepted). */
function ignore(): void {
  // nothing to do
}

/** The real clock, ids and file reads. */
function defaultEnvironment(): MimeEnvironment {
  return {
    now: new Date(),
    messageId: `${Date.now().toString(36)}.${randomBytes(12).toString('hex')}`,
    boundary: () => `plinth-${randomBytes(12).toString('hex')}`,
    readFile: (path) => readFile(path),
  }
}

/** The SMTP transport. Construct once; each `send` opens its own connection. */
export class SmtpTransport implements Transport {
  private readonly options: SmtpOptions

  constructor(options: SmtpOptions) {
    if (options.host === '') throw new Error('SmtpTransport needs a host.')
    this.options = options
  }

  /** {@inheritDoc Transport.send} */
  async send(message: EmailMessage): Promise<SentMessage> {
    const { host } = this.options
    const encryption = this.options.encryption ?? 'tls'
    const timeout = this.options.timeout ?? 20_000
    const port = this.options.port ?? (encryption === 'ssl' ? 465 : 587)
    const hasLogin = this.options.username !== undefined && this.options.username !== ''
    if (
      hasLogin &&
      encryption === 'none' &&
      !isLoopback(host) &&
      this.options.allowInsecureAuth !== true
    ) {
      throw new SmtpError(
        'Refusing to send SMTP credentials over an unencrypted connection. Use encryption "tls" or "ssl".',
      )
    }

    const env = { ...defaultEnvironment(), ...this.options.environment }
    const { raw, messageId } = await buildMime(message, env)
    const sender = message.from!.email
    const recipients = [
      ...new Set([...message.to, ...message.cc, ...message.bcc].map((a) => a.email)),
    ]
    for (const email of recipients) assertEmail(email)

    const hostname =
      (this.options.hostname ?? os.hostname()).replaceAll(/[^\w.-]/g, '') || 'localhost'
    const session = new Session(await this.connect(host, port, encryption, timeout), timeout)
    try {
      session.expect(await session.read(), [220], 'greeting')
      let hello = await session.command(`EHLO ${hostname}`, [250])
      let capabilities = hello.lines
      if (encryption === 'tls') {
        if (!capabilities.some((line) => /^STARTTLS$/i.test(line))) {
          throw new SmtpError(
            'The server does not offer STARTTLS; refusing to continue unencrypted.',
          )
        }
        await session.command('STARTTLS', [220])
        await session.upgrade(host, { rejectUnauthorized: true, ...this.options.tls })
        hello = await session.command(`EHLO ${hostname}`, [250])
        capabilities = hello.lines
      }
      if (hasLogin) await this.authenticate(session, capabilities)

      await session.command(`MAIL FROM:<${sender}>`, [250])
      const rejected: string[] = []
      for (const email of recipients) {
        session.write(`RCPT TO:<${email}>${CRLF}`)
        const reply = await session.read()
        if (reply.code !== 250 && reply.code !== 251)
          rejected.push(`${email} (${String(reply.code)} ${reply.lines.join(' ')})`)
      }
      if (rejected.length > 0) {
        throw new SmtpError(`The server rejected recipient(s): ${rejected.join('; ')}`, 550)
      }
      await session.command('DATA', [354])
      session.write(`${dotStuff(raw)}.${CRLF}`)
      session.expect(await session.read(), [250], 'message')
      await session.command('QUIT', [221]).catch(ignore)
      return { id: messageId, message }
    } finally {
      session.close()
    }
  }

  private connect(
    host: string,
    port: number,
    encryption: SmtpEncryption,
    timeout: number,
  ): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const socket =
        encryption === 'ssl'
          ? tls.connect({
              host,
              port,
              servername: net.isIP(host) === 0 ? host : '',
              rejectUnauthorized: true,
              ...this.options.tls,
            })
          : net.connect({ host, port })
      const event = encryption === 'ssl' ? 'secureConnect' : 'connect'
      const timer = setTimeout(() => {
        socket.destroy()
        reject(
          new SmtpError(
            `Could not connect to ${host}:${String(port)} within ${String(timeout)}ms.`,
          ),
        )
      }, timeout)
      socket.once(event, () => {
        clearTimeout(timer)
        resolve(socket)
      })
      socket.once('error', (error: Error) => {
        clearTimeout(timer)
        reject(new SmtpError(`Could not connect to ${host}:${String(port)}: ${error.message}`))
      })
    })
  }

  private async authenticate(session: Session, capabilities: readonly string[]): Promise<void> {
    const username = this.options.username ?? ''
    const { accessToken } = this.options
    const password = this.options.password ?? ''
    const advertised =
      capabilities
        .find((line) => /^AUTH[ =]/i.test(line))
        ?.slice(5)
        .toUpperCase()
        .split(/\s+/) ?? []
    if (advertised.length === 0) throw new SmtpError('The server does not offer authentication.')
    if (accessToken !== undefined) {
      if (!advertised.includes('XOAUTH2')) {
        throw new SmtpError('The server does not offer OAuth sign-in (XOAUTH2).')
      }
      const token = typeof accessToken === 'function' ? await accessToken() : accessToken
      const login = `user=${username}\u0001auth=Bearer ${token}\u0001\u0001`
      const encoded = Buffer.from(login, 'utf8').toString('base64')
      const reply = await session.command(`AUTH XOAUTH2 ${encoded}`, [235, 334], true)
      // A refusal comes as a question; the empty answer makes the server say what is wrong.
      if (reply.code === 334) await session.command('', [235], true)
    } else if (advertised.includes('PLAIN')) {
      const token = Buffer.from(`\0${username}\0${password}`, 'utf8').toString('base64')
      await session.command(`AUTH PLAIN ${token}`, [235], true)
    } else if (advertised.includes('LOGIN')) {
      await session.command('AUTH LOGIN', [334], true)
      await session.command(Buffer.from(username, 'utf8').toString('base64'), [334], true)
      await session.command(Buffer.from(password, 'utf8').toString('base64'), [235], true)
    } else {
      throw new SmtpError(
        `The server offers no supported login method (${advertised.join(', ')}); PLAIN or LOGIN is needed.`,
      )
    }
  }
}
